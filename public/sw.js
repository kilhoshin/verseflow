/**
 * VerseFlow service worker.
 *
 * Scripture text never changes, so `data/**` is cache-first forever. The app
 * shell is stale-while-revalidate: instant offline start, quiet update on the
 * next visit.
 */

const VERSION = 'v1';
const SHELL_CACHE = `vf-shell-${VERSION}`;
const DATA_CACHE = `vf-data-${VERSION}`;

const SHELL = [
  './',
  './index.html',
  './assets/styles.css',
  './assets/js/app.js',
  './assets/js/data.js',
  './assets/js/state.js',
  './assets/js/refs.js',
  './assets/js/search.js',
  './assets/js/store.js',
  './assets/js/copy.js',
  './manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== SHELL_CACHE && k !== DATA_CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Scripture data: cache-first, it is immutable.
  if (url.pathname.includes('/data/') && url.pathname.endsWith('.json')) {
    event.respondWith(
      caches.open(DATA_CACHE).then(async (cache) => {
        const hit = await cache.match(request, { ignoreSearch: true });
        if (hit) return hit;
        const res = await fetch(request);
        if (res.ok) cache.put(request, res.clone());
        return res;
      })
    );
    return;
  }

  // Navigations always resolve to the single-page shell so `?book=…` works.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('./index.html', { ignoreSearch: true }))
    );
    return;
  }

  // App shell: serve the cached copy, refresh it in the background.
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const hit = await cache.match(request, { ignoreSearch: true });
      const network = fetch(request)
        .then((res) => {
          if (res.ok) cache.put(request, res.clone());
          return res;
        })
        .catch(() => hit);
      return hit || network;
    })
  );
});
