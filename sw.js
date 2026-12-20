// Service worker : l'app fonctionne hors ligne. Il ne met en cache que les
// fichiers de l'application, jamais les données du coffre (qui restent dans IndexedDB).

const CACHE = 'coffre-v21';
const ASSETS = [
  './',
  'index.html',
  'css/styles.css',
  'js/app.js',
  'js/crypto.js',
  'js/store.js',
  'js/dates.js',
  'js/modules.js',
  'js/scan.js',
  'js/scan-worker.js',
  'js/scanner.js',
  'js/recognize.js',
  'js/ocr.js',
  'js/pdfread.js',
  'js/dupes.js',
  'js/home.js',
  'js/vehicles.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon-v2.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Fichiers de l'app (pages, code, styles) : on demande d'abord la dernière version en ligne,
// pour que chaque mise à jour apparaisse dès l'ouverture ; sans réseau (ou s'il traîne plus
// de 4 s), on sert la copie gardée sur l'appareil.
// Bibliothèques lourdes de vendor/ (versions figées) : copie locale d'abord, réseau sinon.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const vendor = url.pathname.includes('/vendor/');
  event.respondWith(vendor ? cacheFirst(req) : networkFirst(req, event));
});

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(req, { ignoreSearch: true });
  if (cached) return cached;
  const res = await fetch(req).catch(() => null);
  if (res?.ok) cache.put(req, res.clone());
  return res ?? Response.error();
}

async function networkFirst(req, event) {
  const cache = await caches.open(CACHE);
  const network = fetch(req, { cache: 'no-cache' })
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => null);
  event.waitUntil(network);
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 4000));
  const res = await Promise.race([network, timeout]);
  if (res) return res;
  const cached = await cache.match(req, { ignoreSearch: true });
  if (cached) return cached;
  const late = await network;
  if (late) return late;
  if (req.mode === 'navigate') return (await cache.match('index.html')) ?? Response.error();
  return Response.error();
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow('./'))),
  );
});
