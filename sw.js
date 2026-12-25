// Offline-first support for the Haema diary app on GitHub Pages.
// Google sign-in and Drive/API requests are intentionally network-only.

const CACHE_NAME = "haema-diary-v4";
const APP_BASE = new URL("./", self.registration.scope);
const ROOT_URL = APP_BASE.href;
const INDEX_URL = new URL("index.html", APP_BASE).href;
const MANIFEST_URL = new URL("manifest.json", APP_BASE).href;

const OPTIONAL_APP_SHELL = [
  ROOT_URL,
  MANIFEST_URL,
  new URL("icon-192.png", APP_BASE).href,
  new URL("icon-512.png", APP_BASE).href
];

const STATIC_DESTINATIONS = new Set(["script", "style", "font", "image"]);

function isGoogleAuthOrApi(url) {
  const host = url.hostname.toLowerCase();

  if (
    host === "accounts.google.com" ||
    host === "apis.google.com" ||
    host === "drive.google.com" ||
    host === "oauth2.googleapis.com" ||
    host === "www.googleapis.com" ||
    (host.endsWith(".googleapis.com") && host !== "fonts.googleapis.com")
  ) {
    return true;
  }

  // Do not cache Google Identity Services endpoints hosted on gstatic.
  return (
    (host === "gstatic.com" || host.endsWith(".gstatic.com")) &&
    url.pathname.includes("/_/gsi/")
  );
}

function isWithinAppScope(url) {
  return (
    url.origin === APP_BASE.origin &&
    url.pathname.startsWith(APP_BASE.pathname)
  );
}

async function putIfCacheable(cache, request, response) {
  if (!response || (!response.ok && response.type !== "opaque")) return;

  try {
    await cache.put(request, response.clone());
  } catch (error) {
    // A cache failure must never prevent the live response from being used.
    console.warn("Static resource cache skipped:", request.url, error);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // The HTML document is essential. Optional metadata/icons must not
    // prevent the new service worker from installing.
    await cache.add(INDEX_URL);

    await Promise.allSettled(
      OPTIONAL_APP_SHELL.map(async (url) => {
        try {
          const response = await fetch(url, { cache: "reload" });
          if (response.ok) {
            await putIfCacheable(cache, url, response);
          }
        } catch (error) {
          console.warn("Optional app-shell resource unavailable:", url, error);
        }
      })
    );

    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();

    await Promise.all(
      keys
        .filter((key) =>
          (key.startsWith("haema-pwa-") || key.startsWith("haema-diary-")) &&
          key !== CACHE_NAME
        )
        .map((key) => caches.delete(key))
    );

    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const requestUrl = new URL(request.url);
  const inAppScope = isWithinAppScope(requestUrl);

  // Never intercept Google authentication or API requests.
  if (isGoogleAuthOrApi(requestUrl)) return;

  // Navigation is network-first, with the cached app shell as offline fallback.
  if (request.mode === "navigate" && inAppScope) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);

      try {
        const response = await fetch(request);
        if (response && response.ok) {
          await putIfCacheable(cache, request, response);
          return response;
        }
      } catch (error) {
        // Continue to the cached app shell below.
      }

      return (
        await cache.match(request, { ignoreSearch: true }) ||
        await cache.match(INDEX_URL) ||
        await cache.match(ROOT_URL) ||
        Response.error()
      );
    })());
    return;
  }

  // Cache only static resources. Same-origin API/data requests have an empty
  // destination and therefore remain network-only.
  if (!STATIC_DESTINATIONS.has(request.destination)) return;

  // Stale-while-revalidate: show a cached static resource immediately while
  // refreshing it in the background. First visits still fetch from network.
  const cachePromise = caches.open(CACHE_NAME);
  const refreshPromise = cachePromise.then(async (cache) => {
    const response = await fetch(request);
    await putIfCacheable(cache, request, response);
    return response;
  });

  event.waitUntil(refreshPromise.then(() => undefined).catch(() => undefined));

  event.respondWith(cachePromise.then(async (cache) => {
    const cached = await cache.match(request);
    if (cached) return cached;

    try {
      return (await refreshPromise) || Response.error();
    } catch (error) {
      return Response.error();
    }
  }));
});
