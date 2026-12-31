// Tests d'isolation du service worker (caches et requêtes fetch). Lancer : node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { RACINE } = require('./outils');

function chargerSW({
  scriptUrl = 'https://hugo-star13.github.io/bougies/sw.js',
  scope = 'https://hugo-star13.github.io/bougies/',
  initialCaches = [],
  fetchImpl,
  matchImpl,
} = {}) {
  const ecouteurs = {};
  const cacheStore = new Map(initialCaches.map(name => [name, new Map()]));
  const putEvents = [];
  const fetchCalls = [];
  let claimed = false;

  const caches = {
    async keys() {
      return [...cacheStore.keys()];
    },
    async delete(name) {
      return cacheStore.delete(name);
    },
    async open(name) {
      if (!cacheStore.has(name)) cacheStore.set(name, new Map());
      const entries = cacheStore.get(name);
      return {
        async addAll(urls) {
          for (const u of urls) entries.set(u, { ok: true, status: 200, type: 'basic' });
        },
        async put(req, rep) {
          const url = typeof req === 'string' ? req : req.url;
          entries.set(url, rep);
          putEvents.push({ cache: name, url, rep });
        },
      };
    },
    async match(req, opts) {
      if (matchImpl) return matchImpl(req, opts);
      const url = typeof req === 'string' ? req : req.url;
      for (const entries of cacheStore.values()) {
        if (entries.has(url)) return entries.get(url);
      }
      return undefined;
    },
  };

  const self = {
    location: new URL(scriptUrl),
    registration: { scope },
    clients: { async claim() { claimed = true; } },
    async skipWaiting() {},
    addEventListener(name, fn) {
      ecouteurs[name] = fn;
    },
  };

  const ctx = {
    URL,
    self,
    caches,
    async fetch(req, opts) {
      fetchCalls.push({ req, opts });
      if (fetchImpl) return fetchImpl(req, opts);
      return { ok: true, status: 200, type: 'basic', clone() { return this; } };
    },
  };

  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(RACINE, 'sw.js'), 'utf8'), ctx, { filename: 'sw.js' });

  return {
    ecouteurs,
    cacheStore,
    putEvents,
    fetchCalls,
    get claimed() { return claimed; },
  };
}

test('sw activate : supprime uniquement les anciens caches bougies-* et préserve les apps voisines', async () => {
  const siblingCaches = ['suivi-poids-v4', 'gym-ready-app-0.1.9', 'gym-ready-images-13149f7a'];
  const sw = chargerSW({
    initialCaches: ['bougies-v22', 'bougies-v1', 'bougies-v23', ...siblingCaches],
  });

  let waitPromise;
  sw.ecouteurs.activate({ waitUntil: p => { waitPromise = p; } });
  await waitPromise;

  const wipedSiblings = siblingCaches.filter(name => !sw.cacheStore.has(name));
  assert.deepEqual(wipedSiblings, []);
  assert.equal(sw.cacheStore.has('bougies-v23'), true);
  assert.equal(sw.cacheStore.has('bougies-v22'), false);
  assert.equal(sw.cacheStore.has('bougies-v1'), false);
  assert.equal(sw.claimed, true);
});

test('sw fetch : ignore les requêtes cross-origin (api.frankfurter) sans rien mettre en cache', async () => {
  const crossOriginUrls = [
    'https://api.frankfurter.app/2026-01-01?from=USD&to=EUR',
    'https://api.frankfurter.dev/v1/2026-01-01?base=USD&symbols=EUR',
  ];
  const sw = chargerSW({
    fetchImpl: async () => ({ ok: true, status: 200, type: 'cors', clone() { return this; } }),
  });

  for (const crossOriginUrl of crossOriginUrls) {
    let responded = false;
    sw.ecouteurs.fetch({
      request: { method: 'GET', url: crossOriginUrl },
      respondWith: () => { responded = true; },
    });
    assert.equal(responded, false);
    const crossOriginCached = sw.putEvents.filter(e => e.url === crossOriginUrl);
    assert.equal(crossOriginCached.length, 0);
  }
  assert.equal(sw.fetchCalls.length, 0);
});

test('sw fetch : ignore les requêtes hors périmètre (autre app même origine) et non-GET', () => {
  const sw = chargerSW();
  const bypassed = [
    { method: 'GET', url: 'https://hugo-star13.github.io/gym-ready/index.html' },
    { method: 'GET', url: 'https://hugo-star13.github.io/bougies-other/app.js' },
    { method: 'POST', url: 'https://hugo-star13.github.io/bougies/app.js' },
  ];

  for (const request of bypassed) {
    let responded = false;
    sw.ecouteurs.fetch({
      request,
      respondWith: () => { responded = true; },
    });
    assert.equal(responded, false, `attendu ignoré : ${request.method} ${request.url}`);
  }
  assert.equal(sw.fetchCalls.length, 0);
  assert.equal(sw.putEvents.length, 0);
});

test('sw fetch : intercepte les ressources même origine dans le périmètre et ne cache que les réponses basic', async () => {
  const assetUrl = 'https://hugo-star13.github.io/bougies/recettes.chiffre.json';
  const sw = chargerSW({
    fetchImpl: async () => ({ ok: true, status: 200, type: 'basic', clone() { return this; } }),
  });

  const request = { method: 'GET', url: assetUrl };
  let reponse;
  sw.ecouteurs.fetch({ request, respondWith: p => { reponse = p; } });
  const rep = await reponse;
  // Attendre la promesse interne caches.open(...).then(c => c.put(...)).
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(rep.status, 200);
  assert.equal(sw.fetchCalls.length, 1);
  assert.equal(sw.fetchCalls[0].req, request);
  assert.deepEqual({ ...sw.fetchCalls[0].opts }, { cache: 'no-cache' });
  assert.equal(sw.putEvents.length, 1);
  assert.equal(sw.putEvents[0].cache, 'bougies-v23');
  assert.equal(sw.putEvents[0].url, assetUrl);

  // Une réponse non-basic (ex. cors ou opaque) n'est pas écrite dans le cache.
  const swCors = chargerSW({
    fetchImpl: async () => ({ ok: true, status: 200, type: 'cors', clone() { return this; } }),
  });
  let repCors;
  swCors.ecouteurs.fetch({ request, respondWith: p => { repCors = p; } });
  assert.equal((await repCors).type, 'cors');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(swCors.putEvents.length, 0);
});

test('sw fetch : repli hors ligne sur le cache avec ignoreSearch pour les ressources de l’app', async () => {
  const matchCalls = [];
  const cachedCopy = { ok: true, status: 200, type: 'basic', body: 'offline' };
  const sw = chargerSW({
    fetchImpl: async () => { throw new Error('offline'); },
    matchImpl: async (req, opts) => {
      matchCalls.push({ req, opts });
      return cachedCopy;
    },
  });

  const request = { method: 'GET', url: 'https://hugo-star13.github.io/bougies/index.html?v=1' };
  let reponse;
  sw.ecouteurs.fetch({ request, respondWith: p => { reponse = p; } });
  assert.equal(await reponse, cachedCopy);
  assert.equal(matchCalls.length, 1);
  assert.deepEqual({ ...matchCalls[0].opts }, { ignoreSearch: true });
});
