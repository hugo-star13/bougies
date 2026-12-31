// Garde l'app disponible hors ligne :
// - actifs immuables (pdf.js, polices, icônes) : cache d'abord ;
// - recettes chiffrées : réseau d'abord avec repli cache ;
// - coque de l'app : cache immédiat et mise à jour en arrière-plan (stale-while-revalidate).
const CACHE = 'bougies-v24';
const FICHIERS = [
  './', 'index.html', 'style.css', 'app.js', 'versions.js', 'facture.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/nunito.woff2', 'fonts/dm-serif-display.woff2',
];
const STATIQUES = /(?:^|\/)(?:lib\/pdfjs|fonts|icons)\//;
const RECETTES = /(?:^|\/)recettes\.chiffre\.json$/;

function mettreEnCache(req, rep) {
  if (!rep || !rep.ok) return Promise.resolve();
  const copie = rep.clone();
  return caches.open(CACHE).then(c => c.put(req, copie)).catch(() => {});
}

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', ev => {
  ev.waitUntil(
    caches.keys()
      .then(cles => Promise.all(cles.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', ev => {
  if (ev.request.method !== 'GET') return;
  const url = new URL(ev.request.url);
  if (url.origin !== self.location.origin) return;

  if (STATIQUES.test(url.pathname)) {
    ev.respondWith(
      caches.match(ev.request, { ignoreSearch: true }).then(enCache => {
        if (enCache) return enCache;
        return fetch(ev.request.url).then(rep => {
          if (rep.ok) {
            const ecriture = mettreEnCache(ev.request, rep);
            if (ev.waitUntil) ev.waitUntil(ecriture);
          }
          return rep;
        });
      })
    );
    return;
  }

  if (RECETTES.test(url.pathname)) {
    ev.respondWith(
      fetch(ev.request.url, { cache: 'no-cache' })
        .then(rep => {
          // Une page d'erreur (404, 503…) ne remplace jamais la bonne copie gardée pour le hors-ligne.
          if (!rep.ok) return caches.match(ev.request, { ignoreSearch: true }).then(c => c || rep);
          const ecriture = mettreEnCache(ev.request, rep);
          if (ev.waitUntil) ev.waitUntil(ecriture);
          return rep;
        })
        .catch(() => caches.match(ev.request, { ignoreSearch: true }))
    );
    return;
  }

  // no-cache en arrière-plan : on redemande toujours au serveur, sinon le navigateur
  // ressert une ancienne version gardée jusqu'à 10 minutes par GitHub Pages.
  ev.respondWith(
    caches.match(ev.request, { ignoreSearch: true }).then(enCache => {
      const maj = fetch(ev.request.url, { cache: 'no-cache' })
        .then(rep => {
          if (!rep.ok) return enCache || rep;
          return mettreEnCache(ev.request, rep).then(() => rep);
        })
        .catch(() => enCache);

      if (enCache) {
        if (ev.waitUntil) ev.waitUntil(maj);
        return enCache;
      }
      return maj;
    })
  );
});
