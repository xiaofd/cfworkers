const CACHE_NAME = 'mypage-standalone-1769253541706';
const PRECACHE = ['/', '/index.html', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate') {
    const { pathname } = new URL(event.request.url);
    if (pathname !== '/' && pathname !== '/index.html') {
      event.respondWith(fetch(event.request));
      return;
    }
    event.respondWith(
      caches.match('/').then((cached) => cached || fetch(event.request).catch(() => cached))
    );
    return;
  }
});
