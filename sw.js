const CACHE_NAME = 'vialattea-gps-2026-v17';
const ASSETS = [
  './',
  './index.html',
  './relief3d.html',
  './style.css?v=16',
  './style.css?v=13',
  './style.css',
  './app.js?v=16',
  './relief3d.js?v=17',
  './data.js',
  './data_3d.js?v=15',
  './manifest.webmanifest',
  './vendor/leaflet.css',
  './vendor/leaflet.js',
  './assets/vialattea-map-2026.jpg',
  './assets/vialattea-relief-3d-base.jpg?v=9',
  './assets/icon-192.png',
  './assets/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  const isImage = url.pathname.endsWith('.jpg') || url.pathname.endsWith('.png');
  if (isImage) {
    // Cache-first for heavy map images (instant load + offline)
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request))
    );
    return;
  }
  // Network-first with HTTP cache revalidation so PWA updates appear immediately when online, with full offline fallback!
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
