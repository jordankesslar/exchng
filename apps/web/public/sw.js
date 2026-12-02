/*
 * Deliberately conservative service worker.
 *
 * It precaches only the shell and the icons, and serves navigations
 * network-first with a cached fallback. Build output under /_next/ is never
 * cached, so a stale chunk can never be served and dev hot-reload keeps
 * working. API and image hosts are cross-origin and pass straight through.
 *
 * To remove it: DevTools > Application > Service Workers > Unregister, or
 * navigator.serviceWorker.getRegistrations().then(r => r.forEach(x => x.unregister()))
 */

const VERSION = 'v2';
const CACHE = `exchange-shell-${VERSION}`;
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // API, CDN: untouched
  if (url.pathname.startsWith('/_next/')) return; // never cache build output

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put('/', copy)).catch(() => undefined);
          return response;
        })
        .catch(() => caches.match('/').then((hit) => hit ?? Response.error())),
    );
    return;
  }

  if (SHELL.includes(url.pathname)) {
    event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request)));
  }
});
