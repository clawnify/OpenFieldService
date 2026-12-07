import test from "node:test";
import assert from "node:assert/strict";

function createMemoryCaches() {
  const stores = new Map();
  const ensureStore = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name);
    return {
      keys: async () => [...map.keys()].map((url) => new Request(url)),
      match: async (req) => map.get(typeof req === "string" ? req : req.url),
      put: async (req, res) => { map.set(typeof req === "string" ? req : req.url, res); },
      add: async (path) => {
        const res = await fetch(new URL(path, "https://field.example/").toString());
        map.set(path, res);
      },
    };
  };
  return {
    stores,
    cacheStorage: {
      keys: async () => [...stores.keys()],
      open: async (name) => ensureStore(name),
      delete: async (name) => stores.delete(name),
      match: async (req) => {
        const key = typeof req === "string" ? req : req.url;
        for (const map of stores.values()) {
          if (map.has(key)) return map.get(key);
        }
        return undefined;
      },
    },
  };
}

async function loadServiceWorker() {
  const listeners = new Map();
  globalThis.self = {
    location: new URL("https://field.example/"),
    addEventListener(type, listener) { listeners.set(type, listener); },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  await import(`../public/service-worker.js?test=${Date.now()}-${Math.random()}`);
  return listeners;
}

test("service worker leaves non-field API reads network-only and tags offline 503", async () => {
  const originalSelf = globalThis.self;
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;

  try {
    const listeners = await loadServiceWorker();
    const fetchListener = listeners.get("fetch");
    assert.equal(typeof fetchListener, "function");

    let response;
    fetchListener({
      request: new Request("https://field.example/api/customers", { method: "GET" }),
      respondWith(value) { response = value; },
    });
    assert.equal(response, undefined);

    fetchListener({
      request: new Request("https://field.example/api/invoices?page=1", { method: "GET" }),
      respondWith(value) { response = value; },
    });
    assert.equal(response, undefined);

    fetchListener({
      request: new Request("https://field.example/service-worker.js", { method: "GET" }),
      respondWith(value) { response = value; },
    });
    assert.equal(response, undefined);

    const { cacheStorage } = createMemoryCaches();
    globalThis.caches = cacheStorage;
    globalThis.fetch = async () => { throw new TypeError("offline"); };

    let schedulePromise;
    fetchListener({
      request: new Request("https://field.example/api/schedule?start=2026-12-07&end=2026-12-13", { method: "GET" }),
      respondWith(value) { schedulePromise = value; },
    });
    assert.ok(schedulePromise);
    const scheduleRes = await schedulePromise;
    assert.equal(scheduleRes.status, 503);
    assert.equal(scheduleRes.headers.get("X-OpenFieldService-Offline"), "true");
  } finally {
    if (originalSelf === undefined) Reflect.deleteProperty(globalThis, "self");
    else globalThis.self = originalSelf;
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) Reflect.deleteProperty(globalThis, "caches");
    else globalThis.caches = originalCaches;
  }
});

test("service worker caches same-origin static assets write-through for offline reloads", async () => {
  const originalSelf = globalThis.self;
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;

  try {
    const listeners = await loadServiceWorker();
    const fetchListener = listeners.get("fetch");
    const { stores, cacheStorage } = createMemoryCaches();
    globalThis.caches = cacheStorage;

    const assetUrl = "https://field.example/assets/index-new.js";
    globalThis.fetch = async () => new Response("console.log('v3');", { status: 200 });

    let onlinePromise;
    fetchListener({
      request: new Request(assetUrl, { method: "GET" }),
      respondWith(value) { onlinePromise = value; },
    });
    const onlineRes = await onlinePromise;
    assert.equal(onlineRes.status, 200);
    assert.equal(stores.get("openfieldservice-shell-v3")?.has(assetUrl), true);

    globalThis.fetch = async () => { throw new TypeError("offline"); };
    let offlinePromise;
    fetchListener({
      request: new Request(assetUrl, { method: "GET" }),
      respondWith(value) { offlinePromise = value; },
    });
    const offlineRes = await offlinePromise;
    assert.equal(offlineRes.status, 200);
    assert.equal(await offlineRes.text(), "console.log('v3');");
  } finally {
    if (originalSelf === undefined) Reflect.deleteProperty(globalThis, "self");
    else globalThis.self = originalSelf;
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) Reflect.deleteProperty(globalThis, "caches");
    else globalThis.caches = originalCaches;
  }
});

test("service worker clears saved field data cache on 401, 402, 403, or cross-origin login redirect", async () => {
  const originalSelf = globalThis.self;
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;

  try {
    const listeners = await loadServiceWorker();
    const fetchListener = listeners.get("fetch");

    for (const status of [401, 402, 403]) {
      const { stores, cacheStorage } = createMemoryCaches();
      globalThis.caches = cacheStorage;
      const dataCache = await cacheStorage.open("openfieldservice-data-v1");
      await dataCache.put("https://field.example/api/schedule?start=2026-12-07&end=2026-12-13", new Response('{"jobs":[]}'));
      assert.equal(stores.has("openfieldservice-data-v1"), true);

      globalThis.fetch = async () => new Response('{"error":"denied"}', { status });
      let pending;
      fetchListener({
        request: new Request("https://field.example/api/schedule?start=2026-12-07&end=2026-12-13", { method: "GET" }),
        respondWith(value) { pending = value; },
      });
      const res = await pending;
      assert.equal(res.status, status);
      assert.equal(stores.has("openfieldservice-data-v1"), false);
    }

    // Cross-origin redirect to dashboard /login on a navigate request also clears DATA_CACHE.
    const { stores, cacheStorage } = createMemoryCaches();
    globalThis.caches = cacheStorage;
    const dataCache = await cacheStorage.open("openfieldservice-data-v1");
    await dataCache.put("https://field.example/api/schedule?start=2026-12-07&end=2026-12-13", new Response('{"jobs":[]}'));

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      redirected: true,
      url: "https://app.clawnify.com/login",
      clone() { return this; },
    });
    let navPending;
    fetchListener({
      request: { method: "GET", url: "https://field.example/", mode: "navigate" },
      respondWith(value) { navPending = value; },
    });
    await navPending;
    assert.equal(stores.has("openfieldservice-data-v1"), false);
    assert.equal(stores.has("openfieldservice-shell-v3"), false);
  } finally {
    if (originalSelf === undefined) Reflect.deleteProperty(globalThis, "self");
    else globalThis.self = originalSelf;
    globalThis.fetch = originalFetch;
    if (originalCaches === undefined) Reflect.deleteProperty(globalThis, "caches");
    else globalThis.caches = originalCaches;
  }
});
