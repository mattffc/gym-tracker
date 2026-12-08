// Gym App 2 service worker: cache-first app shell so it works offline.
// Cache Storage is shared by every app on mattffc.github.io (including the original Gym Tracker),
// so this worker only ever creates or deletes caches whose name starts with 'gymapp2-'.
var PREFIX = 'gymapp2-';
var CACHE = PREFIX + 'v3';
var SHELL = ['./', 'index.html', 'app.js', 'calc.js', 'week.js', 'coach.js', 'sync.js', 'importer.js', 'programme.js', 'styles.css', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL.map(function (u) { return new Request(u, { cache: 'reload' }); })); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf(PREFIX) === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  // Only the app's own files: API calls (GitHub, Anthropic) go straight to the network, never to the offline page.
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // Another app on the same origin (e.g. /gym-tracker/) is never served from this cache.
  if (new URL(e.request.url).pathname.indexOf(new URL(self.registration.scope).pathname) !== 0) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true, cacheName: CACHE }).then(function (hit) {
    return hit || fetch(e.request).then(function (res) {
      if (res.ok && new URL(e.request.url).origin === location.origin) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      }
      return res;
    }).catch(function () { return caches.match('index.html', { cacheName: CACHE }); });
  }));
});
