// Service worker: cache the app shell so High Jib works offline once installed.
const VERSION = 'highjib-v1.3.1';
const ASSETS = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/main.js', 'js/vendor/three.min.js',
  'js/core/util.js', 'js/core/rng.js', 'js/core/geom.js', 'js/core/textures.js', 'js/core/input.js', 'js/core/audio.js',
  'js/world/collision.js', 'js/world/env.js', 'js/world/weather.js', 'js/world/city.js', 'js/world/site.js', 'js/world/building.js', 'js/world/vehicles.js', 'js/world/workers.js', 'js/world/birds.js', 'js/world/plant.js',
  'js/crane/models.js', 'js/crane/crane.js', 'js/crane/cab.js', 'js/crane/hook.js', 'js/crane/height.js',
  'js/game/loads.js', 'js/game/jobs.js', 'js/game/radio.js', 'js/game/career.js', 'js/game/game.js', 'js/game/autopilot.js',
  'js/ui/hud.js', 'js/ui/menus.js', 'js/ui/map.js', 'js/ui/heightview.js', 'js/ui/cheats.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  // bypass the browser's HTTP cache so a new version never precaches stale files
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// network-first for the page (so updates arrive), stale-while-revalidate for everything else:
// instant start from cache, refreshed in the background for the next launch.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const isDoc = req.mode === 'navigate' || req.destination === 'document';
  if (isDoc) {
    e.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); return res; }).catch(() => caches.match(req).then((r) => r || caches.match('index.html'))));
    return;
  }
  e.respondWith(caches.open(VERSION).then((cache) => cache.match(req).then((hit) => {
    const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit);
    if (hit) { e.waitUntil(net); return hit; }
    return net;
  })));
});
