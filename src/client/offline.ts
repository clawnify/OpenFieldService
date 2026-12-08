import {
  clearOfflineOutbox,
  discardOfflineMutation,
  enqueueOfflineMutation,
  flushOfflineOutbox,
  isOfflineOutboxSupported,
  listOfflineMutations,
  OFFLINE_OUTBOX_EVENT,
  retryOfflineMutation,
  subscribeOfflineOutbox,
  type EnqueueMutationInput,
  type FlushOutboxResult,
  type QueuedMutation,
} from "@clawnify/app/offline";
import type { Job, JobStatus, Material, TechnicianLookup } from "./types";

export {
  clearOfflineOutbox,
  discardOfflineMutation,
  enqueueOfflineMutation,
  flushOfflineOutbox,
  isOfflineOutboxSupported,
  listOfflineMutations,
  OFFLINE_OUTBOX_EVENT,
  retryOfflineMutation,
  subscribeOfflineOutbox,
  type EnqueueMutationInput,
  type FlushOutboxResult,
  type QueuedMutation,
};

export const OFFLINE_DATA_EVENT = "openfieldservice:offline-data";
export const LIVE_DATA_EVENT = "openfieldservice:live-data";
export const OFFLINE_STORAGE_CHANGE_EVENT = "openfieldservice:offline-storage-change";
export const OFFLINE_SYNC_COMPLETE_EVENT = "openfieldservice:offline-sync-complete";

export function announceOfflineSyncResult(result: FlushOutboxResult): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFLINE_SYNC_COMPLETE_EVENT, { detail: result }));
  }
}

const DATA_CACHE = "openfieldservice-data-v1";
const DISABLED_CACHE = "openfieldservice-data-disabled-v1";
let savedDataActive = false;

export function isOfflineDataRequest(method: string, path: string): boolean {
  if (method.toUpperCase() !== "GET") return false;
  const pathname = new URL(path, "https://openfieldservice.local").pathname;
  return (
    pathname === "/api/schedule" ||
    pathname === "/api/jobs" ||
    /^\/api\/jobs\/[^/]+$/.test(pathname) ||
    pathname === "/api/materials" ||
    pathname === "/api/technicians/all" ||
    pathname === "/api/stats"
  );
}

export function shouldRedirectToScheduleOffline(pathname: string, isOffline: boolean): boolean {
  if (!isOffline) return false;
  const clean = pathname.replace(/^\/+|\/+$/g, "");
  return clean === "" || clean === "dashboard";
}

export function isOfflineReadUnavailable(liveDataLoaded: boolean, isOfflineOrReadOnly: boolean): boolean {
  return !liveDataLoaded && isOfflineOrReadOnly;
}

export function selectSchedulePrefetchIds(
  jobs: ReadonlyArray<{ id: string; scheduled_date: string }>,
  today: string,
  maxCount = 20,
): string[] {
  if (maxCount <= 0) return [];
  const todayIds: string[] = [];
  const upcomingIds: string[] = [];
  const pastIds: string[] = [];
  const seen = new Set<string>();
  for (const job of jobs) {
    if (!job.id || seen.has(job.id)) continue;
    seen.add(job.id);
    if (job.scheduled_date === today) todayIds.push(job.id);
    else if (job.scheduled_date > today) upcomingIds.push(job.id);
    else pastIds.push(job.id);
  }
  return [...todayIds, ...upcomingIds, ...pastIds].slice(0, maxCount);
}

export function selectOfflinePrefetchIds(
  scheduleJobs: ReadonlyArray<{ id: string; scheduled_date: string }>,
  listJobs: ReadonlyArray<{ id: string; scheduled_date: string }>,
  today: string,
  maxCount = 30,
): string[] {
  if (maxCount <= 0) return [];
  const primary = selectSchedulePrefetchIds(scheduleJobs, today, maxCount);
  const seen = new Set<string>(primary);
  const combined = [...primary];
  for (const job of listJobs) {
    if (combined.length >= maxCount) break;
    if (!job.id || seen.has(job.id)) continue;
    seen.add(job.id);
    combined.push(job.id);
  }
  return combined;
}

/**
 * Apply queued IndexedDB offline mutations as an optimistic overlay on a job packet.
 * Because mutations are read from IndexedDB, edits remain visible even after closing
 * the job, force-quitting the app, or losing battery while still offline.
 */
export function applyOutboxToJob(
  job: Job,
  mutations: ReadonlyArray<QueuedMutation>,
  lookups?: { technicians?: ReadonlyArray<TechnicianLookup>; materials?: ReadonlyArray<Material> },
): Job {
  const relevant = mutations.filter((m) => m.entityKey === `job:${job.id}`);
  if (relevant.length === 0) return job;

  let next: Job = {
    ...job,
    checklist: job.checklist ? job.checklist.map((item) => ({ ...item })) : [],
    job_notes: job.job_notes ? job.job_notes.map((n) => ({ ...n })) : [],
    job_materials: job.job_materials ? job.job_materials.map((jm) => ({ ...jm })) : [],
  };

  for (const m of relevant) {
    // Stop overlaying once a mutation for this job failed so rejected changes don't look applied.
    if (m.status === "failed") break;
    const body = (m.body && typeof m.body === "object" ? m.body : {}) as Record<string, unknown>;
    if (m.method === "PUT" && m.url === `/api/jobs/${job.id}`) {
      if (typeof body.status === "string") {
        next.status = body.status as JobStatus;
      }
      if ("technician_id" in body) {
        const techId = typeof body.technician_id === "string" && body.technician_id ? body.technician_id : null;
        next.technician_id = techId;
        if (!techId) {
          next.technician_name = null;
          next.technician_color = null;
        } else {
          const found = lookups?.technicians?.find((t) => t.id === techId);
          if (found) {
            next.technician_name = found.name;
            next.technician_color = found.color;
          }
        }
      }
    } else if (m.method === "PUT" && m.url.startsWith("/api/checklist/")) {
      const itemId = m.url.slice("/api/checklist/".length);
      next.checklist = (next.checklist || []).map((item) => {
        if (item.id !== itemId) return item;
        const checked =
          body.checked !== undefined ? (body.checked ? 1 : 0) : item.checked ? 0 : 1;
        return { ...item, checked };
      });
    } else if (m.method === "POST" && m.url === `/api/jobs/${job.id}/checklist`) {
      const label = typeof body.label === "string" ? body.label : "";
      if (label) {
        const list = next.checklist || [];
        const maxOrder = list.reduce((max, it) => Math.max(max, it.sort_order || 0), 0);
        next.checklist = [
          ...list,
          {
            id: `offline-check-${m.id}`,
            job_id: job.id,
            label,
            checked: 0,
            sort_order: maxOrder + 1,
          },
        ];
      }
    } else if (m.method === "POST" && m.url === `/api/jobs/${job.id}/notes`) {
      const content = typeof body.content === "string" ? body.content : "";
      if (content) {
        next.job_notes = [
          {
            id: `offline-note-${m.id}`,
            job_id: job.id,
            content,
            created_at: new Date(m.createdAt).toISOString(),
          },
          ...(next.job_notes || []),
        ];
      }
    } else if (m.method === "POST" && m.url === `/api/jobs/${job.id}/materials`) {
      const matId = typeof body.material_id === "string" ? body.material_id : "";
      const qty = typeof body.quantity === "number" ? body.quantity : Number(body.quantity) || 1;
      if (matId) {
        const mat = lookups?.materials?.find((x) => x.id === matId);
        next.job_materials = [
          ...(next.job_materials || []),
          {
            id: `offline-mat-${m.id}`,
            job_id: job.id,
            material_id: matId,
            material_name: mat?.name ?? "Material (pending sync)",
            material_unit: mat?.unit ?? "ea",
            quantity: qty,
            unit_cost: mat?.unit_cost ?? 0,
          },
        ];
      }
    }
  }

  return next;
}

/** Apply queued job-level mutations (status / technician) onto job lists and schedule views. */
export function applyOutboxToJobs(
  jobs: ReadonlyArray<Job>,
  mutations: ReadonlyArray<QueuedMutation>,
  technicians?: ReadonlyArray<TechnicianLookup>,
): Job[] {
  if (mutations.length === 0 || jobs.length === 0) return jobs as Job[];
  const jobUpdates = mutations.filter((m) => m.method === "PUT" && /^\/api\/jobs\/[^/]+$/.test(m.url));
  if (jobUpdates.length === 0) return jobs as Job[];
  return jobs.map((job) => applyOutboxToJob(job, jobUpdates, { technicians }));
}

function requestFor(path: string): Request {
  return new Request(new URL(path, window.location.origin).toString(), { method: "GET" });
}

export async function cacheOfflineResponse(path: string, response: Response): Promise<void> {
  if (!("caches" in window) || !(await isOfflineStorageEnabled())) return;
  const cache = await caches.open(DATA_CACHE);
  if (!(await isOfflineStorageEnabled())) return;
  await cache.put(requestFor(path), response);
  if (!(await isOfflineStorageEnabled())) {
    await caches.delete(DATA_CACHE);
    return;
  }
  window.dispatchEvent(new Event(OFFLINE_STORAGE_CHANGE_EVENT));
}

export async function getOfflineResponse(path: string): Promise<Response | undefined> {
  if (!("caches" in window) || !(await isOfflineStorageEnabled())) return undefined;
  const cache = await caches.open(DATA_CACHE);
  const direct = await cache.match(requestFor(path), { ignoreVary: true });
  if (direct) return direct;
  // Also check @clawnify/app's SW data cache so cold-start offline reads find SW-cached entries.
  const names = (await caches.keys()).filter((n) => n.startsWith("clawnify-offline-data-"));
  for (const name of names) {
    const swCache = await caches.open(name);
    const hit = await swCache.match(requestFor(path), { ignoreVary: true });
    if (hit) return hit;
  }
  return undefined;
}

export function announceOfflineData(): void {
  savedDataActive = true;
  window.dispatchEvent(new Event(OFFLINE_DATA_EVENT));
}

export function announceLiveData(): void {
  savedDataActive = false;
  window.dispatchEvent(new Event(LIVE_DATA_EVENT));
}

export function isUsingSavedData(): boolean {
  return savedDataActive;
}

export async function hasSavedFieldData(): Promise<boolean> {
  if (!("caches" in window)) return false;
  const names = await caches.keys();
  const candidates = names.filter((n) => n === DATA_CACHE || n.startsWith("clawnify-offline-data-"));
  for (const name of candidates) {
    const cache = await caches.open(name);
    if ((await cache.keys()).length > 0) return true;
  }
  return false;
}

export async function isOfflineStorageEnabled(): Promise<boolean> {
  if (!("caches" in window)) return false;
  return !(await caches.keys()).includes(DISABLED_CACHE);
}

export async function clearSavedFieldData(): Promise<void> {
  if ("caches" in window) {
    await caches.open(DISABLED_CACHE);
    await caches.delete(DATA_CACHE);
    const swCaches = (await caches.keys()).filter(
      (n) => n.startsWith("clawnify-offline-data-") || n === "clawnify-offline-owner-v1",
    );
    await Promise.allSettled(swCaches.map((n) => caches.delete(n)));
  }
  if (typeof navigator !== "undefined" && navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type: "CLEAR_OFFLINE_DATA" });
  }
  await clearOfflineOutbox().catch(() => undefined);
  window.dispatchEvent(new Event(OFFLINE_STORAGE_CHANGE_EVENT));
}

export async function enableOfflineStorage(): Promise<void> {
  if ("caches" in window) await caches.delete(DISABLED_CACHE);
  window.dispatchEvent(new Event(OFFLINE_STORAGE_CHANGE_EVENT));
}

let controllerListenerBound = false;

function collectShellAssetUrls(): string[] {
  const urls = new Set<string>(["/"]);
  for (const entry of performance.getEntriesByType("resource")) {
    const url = new URL(entry.name);
    if (
      url.origin === window.location.origin &&
      !url.pathname.startsWith("/api/") &&
      url.pathname !== "/service-worker.js"
    ) {
      urls.add(url.pathname + url.search);
    }
  }
  return [...urls];
}

function sendShellAssets(worker: ServiceWorker | null | undefined): void {
  if (!worker) return;
  worker.postMessage({ type: "CACHE_APP_SHELL", urls: collectShellAssetUrls() });
}

export async function prepareOfflineSupport(): Promise<void> {
  if (!("serviceWorker" in navigator) || !("caches" in window)) return;
  const localHost = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  if (window.location.protocol !== "https:" && !localHost) return;

  if (!controllerListenerBound) {
    controllerListenerBound = true;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      sendShellAssets(navigator.serviceWorker.controller);
    });
  }

  try {
    const registration = await navigator.serviceWorker.register("/service-worker.js");
    const ready = await navigator.serviceWorker.ready;
    sendShellAssets(navigator.serviceWorker.controller || ready.active || registration.active);
  } catch {
    // Offline support is progressive enhancement; the online app still works.
  }
}
