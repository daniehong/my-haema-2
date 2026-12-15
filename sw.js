const CACHE_NAME = "haema-pwa-v1";
const APP_BASE = new URL("./", self.location.href);

const APP_SHELL = [
  APP_BASE.href,
  new URL("index.html", APP_BASE).href,
  new URL("manifest.json", APP_BASE).href,
  new URL("icon-192.png", APP_BASE).href,
  new URL("icon-512.png", APP_BASE).href
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith("haema-pwa-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const requestUrl = new URL(request.url);

  // Do not intercept Google APIs, CDN assets, or other external services.
  if (requestUrl.origin !== self.location.origin ||
      !requestUrl.href.startsWith(APP_BASE.href)) {
    return;
  }

  // Keep the app document fresh, but provide the last cached copy offline.
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          await cache.put(request, response.clone());
        }
        return response;
      } catch (error) {
        return (await cache.match(request)) ||
          (await cache.match(APP_BASE.href)) ||
          (await cache.match(new URL("index.html", APP_BASE).href));
      }
    })());
    return;
  }

  // Cache same-origin files only; external APIs and POST requests remain untouched.
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;

    try {
      const response = await fetch(request);
      if (response && response.ok && response.type === "basic") {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    } catch (error) {
      return Response.error();
    }
  })());
});
