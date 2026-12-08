import {
  announceLiveData,
  announceOfflineData,
  cacheOfflineResponse,
  getOfflineResponse,
  isOfflineDataRequest,
} from "./offline";

export class OfflineError extends Error {
  readonly kind: "read" | "write";

  constructor(message: string, kind: "read" | "write") {
    super(message);
    this.name = "OfflineError";
    this.kind = kind;
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const upperMethod = method.toUpperCase();
  const canUseSavedData = isOfflineDataRequest(upperMethod, path);
  if (upperMethod !== "GET" && !navigator.onLine) {
    throw new OfflineError("You're offline. Changes require a connection and were not saved.", "write");
  }

  const opts: RequestInit = { method, headers: {} };
  if (body) {
    (opts.headers as Record<string, string>)["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  let r: Response;
  let usedSavedData = false;
  try {
    r = await fetch(path, opts);
  } catch {
    if (!canUseSavedData) {
      if (upperMethod === "GET") {
        announceOfflineData();
        throw new OfflineError("Some data isn't available offline. Saved schedules and job packets still work.", "read");
      }
      throw new OfflineError("Unable to reach the server. Changes were not saved.", "write");
    }
    const cached = await getOfflineResponse(path);
    if (!cached) {
      announceOfflineData();
      throw new OfflineError(path.startsWith("/api/schedule")
        ? "This schedule has not been saved for offline use yet. Open it once while connected."
        : "This job is not available offline yet. Open it once while connected.", "read");
    }
    r = cached;
    usedSavedData = true;
  }

  if (
    r.headers.get("X-Clawnify-Offline") === "true" ||
    r.headers.get("X-OpenFieldService-Offline") === "true"
  ) {
    usedSavedData = true;
  }
  if (usedSavedData) announceOfflineData();
  const responseForCache = canUseSavedData && !usedSavedData ? r.clone() : null;
  const text = await r.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Server error: ${r.status} ${r.statusText}`);
  }
  if (!r.ok) {
    if (canUseSavedData && r.status === 503 && (usedSavedData || !navigator.onLine)) {
      throw new OfflineError((data as { error?: string }).error || "Request failed", "read");
    }
    throw new Error((data as { error?: string }).error || "Request failed");
  }
  if (!usedSavedData) announceLiveData();
  if (responseForCache) {
    void cacheOfflineResponse(path, responseForCache).catch(() => undefined);
  }
  return data as T;
}
