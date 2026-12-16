// Offline-first support for the Haema diary app on GitHub Pages.
// Google sign-in and Drive API requests are intentionally left network-only.

const CACHE_NAME = "haema-diary-v2";
const APP_BASE = new URL("./", self.registration.scope);
const ROOT_URL = APP_BASE.href;
const INDEX_URL = new URL("index.html", APP_BASE).href;
const MANIFEST_URL = new URL("manifest.json", APP_BASE).href;

const APP_SHELL = [
  ROOT_URL,
  INDEX_URL,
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
  if (
    (host === "gstatic.com" || host.endsWith(".gstatic.com")) &&
    url.pathname.includes("/_/gsi/")
  ) {
    return true;
  }

  return false;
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
    // Cache the app shell and its installed-app metadata before activation.
    await cache.addAll(APP_SHELL);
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

  // Navigation: always try the newest page first, then fall back to the
  // previously cached app shell when the device is offline.
  if (request.mode === "navigate" && inAppScope) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);

      try {
        const response = await fetch(request);
        if (response && response.ok) {
          await putIfCacheable(cache, request, response);
        }
        return response;
      } catch (error) {
        return (
          await cache.match(request, { ignoreSearch: true }) ||
          await cache.match(INDEX_URL) ||
          await cache.match(ROOT_URL) ||
          Response.error()
        );
      }
    })());
    return;
  }

  // Cache only static assets (scripts, styles, fonts and images).
  // Same-origin API/data fetches and all Google authentication/Drive calls
  // remain network-only and are never stored in Cache Storage.
  if (!STATIC_DESTINATIONS.has(request.destination)) return;
  if (!inAppScope && isGoogleAuthOrApi(requestUrl)) return;

  // External requests are eligible only when they are static resources.
  // This lets Tailwind and Google Fonts work offline after their first load,
  // while OAuth and Drive endpoints above stay untouched.
  const cachePromise = caches.open(CACHE_NAME);
  const refreshPromise = cachePromise
    .then((cache) => fetch(request).then(async (response) => {
      await putIfCacheable(cache, request, response);
      return response;
    }));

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

