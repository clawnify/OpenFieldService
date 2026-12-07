export const OFFLINE_DATA_EVENT = "openfieldservice:offline-data";
export const LIVE_DATA_EVENT = "openfieldservice:live-data";
export const OFFLINE_STORAGE_CHANGE_EVENT = "openfieldservice:offline-storage-change";

const DATA_CACHE = "openfieldservice-data-v1";
const DISABLED_CACHE = "openfieldservice-data-disabled-v1";
let savedDataActive = false;

export function isOfflineDataRequest(method: string, path: string): boolean {
  if (method.toUpperCase() !== "GET") return false;
  const pathname = new URL(path, "https://openfieldservice.local").pathname;
  return pathname === "/api/schedule" || /^\/api\/jobs\/[^/]+$/.test(pathname);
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
  return cache.match(requestFor(path), { ignoreVary: true });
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
  if (!(await caches.keys()).includes(DATA_CACHE)) return false;
  const cache = await caches.open(DATA_CACHE);
  return (await cache.keys()).length > 0;
}

export async function isOfflineStorageEnabled(): Promise<boolean> {
  if (!("caches" in window)) return false;
  return !(await caches.keys()).includes(DISABLED_CACHE);
}

export async function clearSavedFieldData(): Promise<void> {
  if ("caches" in window) {
    await caches.open(DISABLED_CACHE);
    await caches.delete(DATA_CACHE);
  }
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
    // When a newly deployed SW activates mid-session and replaces an older
    // shell cache, re-populate the new controller's SHELL_CACHE immediately
    // with the active page's hashed JS/CSS assets.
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
