// Opens without signal: answer from the saved copy, refresh it in the background for next time.
const CACHE = 'ak-golf-6'
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'ar.js', 'core.js', 'shots.js', 'caddie.js', 'elev.js', 'icon-180.png', 'manifest.webmanifest', 'data/geo.json', 'data/cards.bin', 'data/g/long-reef-golf-club.txt', 'data/g/wakehurst-golf-club.txt',
  'vendor/maplibre-gl.css', 'vendor/maplibre-gl.mjs', 'vendor/maplibre-gl-shared.mjs', 'vendor/maplibre-gl-worker.mjs']
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))) })
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('ak-golf-') && x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin) return
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const old = await c.match(e.request, { ignoreSearch: true })
    const fresh = fetch(e.request, { cache: 'no-cache' }).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r })
    if (old) { e.waitUntil(fresh.catch(() => {})); return old }
    return fresh
  }))
})
