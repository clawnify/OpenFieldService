const SHELL_CACHE = "openfieldservice-shell-v3";
const DATA_CACHE = "openfieldservice-data-v1";
const DISABLED_CACHE = "openfieldservice-data-disabled-v1";
const CACHE_PREFIX = "openfieldservice-";

async function dataCacheEnabled() {
  return !(await caches.keys()).includes(DISABLED_CACHE);
}

function isFieldData(url) {
  return url.pathname === "/api/schedule" || /^\/api\/jobs\/[^/]+$/.test(url.pathname);
}

function isAuthRefusal(response) {
  if (response.status === 401 || response.status === 402 || response.status === 403) return true;
  if (response.redirected && response.url) {
    try {
      return new URL(response.url).origin !== self.location.origin;
    } catch {
      return true;
    }
  }
  return false;
}

async function clearSensitiveDataCache() {
  try {
    await caches.delete(DATA_CACHE);
  } catch {
    // Best-effort cleanup on auth refusal.
  }
}

function savedResponse(response) {
  const headers = new Headers(response.headers);
  headers.set("X-OpenFieldService-Offline", "true");
  headers.delete("Content-Encoding");
  headers.delete("Content-Length");
  return response.blob().then((body) => new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  }));
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.add("/")).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names
        .filter((name) => name.startsWith(CACHE_PREFIX) && name !== SHELL_CACHE && name !== DATA_CACHE && name !== DISABLED_CACHE)
        .map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type !== "CACHE_APP_SHELL" || !Array.isArray(event.data.urls)) return;
  event.waitUntil(caches.open(SHELL_CACHE).then(async (cache) => {
    for (const path of event.data.urls) {
      try { await cache.add(path); } catch { /* One optional asset must not block the shell. */ }
    }
  }));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isFieldData(url)) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (isAuthRefusal(response)) {
          await clearSensitiveDataCache();
          return response;
        }
        if (response.ok && await dataCacheEnabled()) {
          const cache = await caches.open(DATA_CACHE);
          await cache.put(request, response.clone());
          if (!(await dataCacheEnabled())) await caches.delete(DATA_CACHE);
        }
        return response;
      } catch {
        const cached = await dataCacheEnabled() ? await caches.match(request, { ignoreVary: true }) : undefined;
        if (cached) return savedResponse(cached);
        const message = url.pathname === "/api/schedule"
          ? "This schedule has not been saved for offline use yet. Open it once while connected."
          : "This job is not available offline yet. Open it once while connected.";
        return Response.json({ error: message }, { status: 503, headers: { "X-OpenFieldService-Offline": "true" } });
      }
    })());
    return;
  }

  // Only the explicit field-data allowlist may persist API responses. Other
  // records can contain customer or billing data and must remain network-only.
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (isAuthRefusal(response)) {
          await clearSensitiveDataCache();
          return response;
        }
        if (response.ok) {
          const cache = await caches.open(SHELL_CACHE);
          await cache.put("/", response.clone());
        }
        return response;
      } catch {
        return (await caches.match(request, { ignoreVary: true })) || (await caches.match("/", { ignoreVary: true })) || Response.error();
      }
    })());
    return;
  }

  // Keep the service worker script itself out of SHELL_CACHE so updates always
  // check the network. Other same-origin static assets (hashed JS/CSS/icons)
  // write through to SHELL_CACHE so a new SW activation never drops the active
  // deploy's bundles before offline use.
  if (url.pathname === "/service-worker.js") return;

  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok && !isAuthRefusal(response)) {
        const cache = await caches.open(SHELL_CACHE);
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      return (await caches.match(request, { ignoreVary: true })) || Response.error();
    }
  })());
});
