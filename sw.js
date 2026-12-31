// Garde l'app disponible hors ligne. Réseau d'abord pour recevoir les mises à jour,
// copie locale si l'iPad n'a pas internet.
const CACHE_PREFIX = 'bougies-';
const CACHE = `${CACHE_PREFIX}v23`;
const FICHIERS = [
  './', 'index.html', 'style.css', 'app.js', 'versions.js', 'facture.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/nunito.woff2', 'fonts/dm-serif-display.woff2',
];

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', ev => {
  ev.waitUntil(
    caches.keys()
      .then(cles => Promise.all(
        cles.filter(k => k.startsWith(CACHE_PREFIX) && k !== CACHE).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', ev => {
  if (ev.request.method !== 'GET') return;
  const url = new URL(ev.request.url);
  const basePath = new URL('./', self.registration?.scope || self.location.href).pathname;
  if (url.origin !== self.location.origin || !url.pathname.startsWith(basePath)) return;
  // no-cache : on redemande toujours au serveur, sinon le navigateur ressert
  // une ancienne version gardée jusqu'à 10 minutes par GitHub Pages.
  ev.respondWith(
    fetch(ev.request, { cache: 'no-cache' })
      .then(rep => {
        // Une page d'erreur (404, 503…) ne remplace jamais la bonne copie gardée pour le hors-ligne.
        if (!rep.ok) return caches.match(ev.request, { ignoreSearch: true }).then(c => c || rep);
        if (rep.type === 'basic') {
          const copie = rep.clone();
          caches.open(CACHE).then(c => c.put(ev.request, copie)).catch(() => {});
        }
        return rep;
      })
      .catch(() => caches.match(ev.request, { ignoreSearch: true }))
  );
});
