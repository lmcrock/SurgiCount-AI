/**
 * SurgiCount AI — service worker.
 * Precaches every asset the app needs (HTML, CSS, JS modules, OpenCV.js with
 * its embedded WebAssembly binary, demo images, icons) with the Cache API so
 * the app can be reopened and used offline after the first successful load.
 */
const VERSION = 'v1.0.0';
const CACHE_NAME = `surgicount-ai-${VERSION}`;

// Paths are relative to the service worker's scope (the site root).
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './vision.js',
  './db.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  // OpenCV.js 4.10.0 — this build embeds the .wasm binary (base64) inside
  // opencv.js, so caching this one file caches the WebAssembly dependency too.
  './vendor/opencv.js',
  './demo/demo-a-5-objects.jpg',
  './demo/demo-b-8-objects.jpg',
  './demo/demo-c-12-objects.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS.map((p) => new Request(p, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('surgicount-ai-') && k !== CACHE_NAME).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // app uses no third-party requests

  // Navigations: network first (picks up deploys), cached shell when offline.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(CACHE_NAME);
        cache.put('./index.html', fresh.clone());
        return fresh;
      } catch (_) {
        return (await caches.match('./index.html')) || (await caches.match('./')) || Response.error();
      }
    })());
    return;
  }

  // Static assets: cache first, then network (and store what we fetched).
  event.respondWith((async () => {
    const cached = await caches.match(req, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') {
        const cache = await caches.open(CACHE_NAME);
        cache.put(req, res.clone());
      }
      return res;
    } catch (err) {
      return new Response('Offline and not cached: ' + url.pathname, { status: 503, statusText: 'Offline' });
    }
  })());
});

// The page asks for an honest readiness report: which precache entries are
// actually present in the Cache API right now.
self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'CACHE_STATUS') return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const missing = [];
    for (const p of PRECACHE_ASSETS) {
      if (!(await cache.match(p))) missing.push(p);
    }
    const reply = { type: 'CACHE_STATUS', version: VERSION, cacheName: CACHE_NAME, total: PRECACHE_ASSETS.length, cached: PRECACHE_ASSETS.length - missing.length, missing };
    if (event.ports && event.ports[0]) event.ports[0].postMessage(reply);
    else if (event.source) event.source.postMessage(reply);
  })());
});
