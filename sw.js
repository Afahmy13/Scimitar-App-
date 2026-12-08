/* Service worker – installable app. Network first; cached copy used only when offline.
   Cache is limited: app files + data/meta.json + the last 15 wells opened. */
const CACHE = 'scimitar-v5';
const SHELL = ['./', './index.html', './css/style.css', './js/config.js', './js/app.js',
  './js/vendor/chart.min.js', './manifest.json', './assets/logo.png', './assets/icon-192.png', './assets/icon-512.png'];
const MAX_WELLS = 15;

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));

async function trimWells(cache) {
  const keys = (await cache.keys()).filter(r => r.url.includes('/data/wells/'));
  for (let i = 0; i < keys.length - MAX_WELLS; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then(async c => {
        if (url.pathname.includes('/data/wells/')) await c.delete(e.request);   // re-insert → most recent
        await c.put(e.request, copy);
        if (url.pathname.includes('/data/wells/')) trimWells(c);
      });
    }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
