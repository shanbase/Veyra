// Veyra service worker.
//
// Caching strategy matters here: Vite emits content-hashed filenames under
// /assets/, so those are safe to cache-first forever. HTML navigations are
// NOT — they must always come from the network first, or a stale index.html
// will reference chunk hashes from an old deploy and crash the app (mixed
// module graphs surface as React "invalid element type" errors). Runtime
// caching still gives repeat visits fast asset loads and basic offline support.
const PAGE_CACHE = 'veyra-pages-v2';
const ASSET_CACHE = 'veyra-assets-v2';
const KNOWN_CACHES = new Set([PAGE_CACHE, ASSET_CACHE]);

self.addEventListener('install', () => {
  // Take control immediately; there is nothing to precache.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.filter((name) => !KNOWN_CACHES.has(name)).map((name) => caches.delete(name)),
      ))
      .then(() => self.clients.claim()),
  );
});

function cachePut(cacheName, request, response) {
  if (!response || response.status !== 200 || response.type !== 'basic') return;
  const copy = response.clone();
  caches.open(cacheName).then((cache) => cache.put(request, copy));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) return;

  // Content-hashed build assets: cache-first is safe (filename changes with
  // content, and vercel.json already marks them immutable).
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          cachePut(ASSET_CACHE, request, response);
          return response;
        });
      }),
    );
    return;
  }

  // Navigations, index.html, manifest, icons and anything else: network-first
  // so a fresh deploy is always picked up; fall back to cache when offline.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (request.mode === 'navigate' || url.pathname === '/index.html' || url.pathname === '/manifest.json') {
          cachePut(PAGE_CACHE, request, response);
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match('/index.html'))),
  );
});
