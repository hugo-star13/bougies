// Tests de la logique de l'app. Lancer : node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chargerApp, donneesV219, RACINE } = require('./outils');

const proche = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test('calcul : parfum = 8 % du poids total, cire = le reste, mélange au prorata', () => {
  const app = chargerApp(donneesV219());
  const r = app.lire("calculer(formuleParId('r1'), 1700)");
  proche(r.parfum, 136);
  proche(r.cire, 1564);
  assert.deepEqual([...r.lignes].map(l => +l.g.toFixed(1)), [68, 47.6, 20.4]);
});

test('fournée : deux recettes qui prennent la même senteur, le manque se juge sur le total', () => {
  const app = chargerApp(donneesV219());
  // 6 × 150 g de chaque recette : vanille 900 × 8 % × 15 % = 10,8 ml et 900 × 8 % × 20 % = 14,4 ml, soit 25,2 > 20 ml.
  const manques = () => app.lire(`(() => {
    const lots = lotsDe({ formule: 'r1', lignes: [{ contenant: 'c1', n: 6 }], autres: [{ formule: 'r2', lignes: [{ contenant: 'c1', n: 6 }] }] });
    return consommations(lots).map(c => c.postes.find(p => p.nom === 'Vanille').manque);
  })()`);
  assert.deepEqual([...manques()], [true, true]);
  app.lire("articleNomme('parfum', 'Vanille').quantite = 26");
  assert.deepEqual([...manques()], [false, false]);
});

test('fournée : le manque s’affiche sur la ligne repliée du coût', () => {
  const app = chargerApp(donneesV219());
  const html = app.lire("coutFournee(lotsDe({ formule: 'r1', lignes: [{ contenant: 'c1', n: 6 }], autres: [{ formule: 'r2', lignes: [{ contenant: 'c1', n: 6 }] }] }))");
  const resume = html.slice(html.indexOf('<summary>'), html.indexOf('</summary>'));
  assert.match(resume, /stock insuffisant/);
});

test('date du jour : celle de l’iPad, pas celle de Londres', () => {
  const vrai = Date;
  // 1er janvier 2027 à 00 h 30 en Suisse = 31 décembre 23 h 30 à Londres.
  const instant = vrai.UTC(2026, 11, 31, 23, 30);
  class Faux extends vrai {
    constructor(...a) { super(...(a.length ? a : [instant])); }
    static now() { return instant; }
    getTimezoneOffset() { return -60; }
  }
  const app = chargerApp(donneesV219(), { Date: Faux });
  assert.equal(app.lire('aujourdhui()'), '2027-01-01');
});

test('restaurer : après « Annuler », le même fichier peut être choisi à nouveau', () => {
  const app = chargerApp(donneesV219(), { confirm: () => false });
  const ev = { target: { files: [{ texte: JSON.stringify(donneesV219()) }], value: 'C:\\fakepath\\sauvegarde.json' } };
  app.importer(ev);
  assert.equal(ev.target.value, '');
});

test('idées : seules les senteurs comptent, et la plus rare limite le nombre de bougies', () => {
  const app = chargerApp(donneesV219());
  // r1 dans un pot de 150 g : framboise 6 ml (300 ml en stock), vanille 1,8 ml (20 ml), café absent du stock.
  let r = app.lire("possibles(formuleParId('r1'), contenantParId('c1'))");
  assert.equal(r.max, 0);
  assert.deepEqual([...r.manquants], ['Café']);
  app.lire("creerArticle('parfum', 'Café', { quantite: 1000 })");
  r = app.lire("possibles(formuleParId('r1'), contenantParId('c1'))");
  assert.equal(r.max, 11); // 20 / 1,8 = 11,1
  assert.deepEqual([...r.limites], ['Vanille']);
});

test('mise à jour : des données V2.19 se chargent sans perte', () => {
  const avant = donneesV219();
  const app = chargerApp(avant);
  const etat = app.lire('etat');
  for (const cle of ['formules', 'contenants', 'stock', 'produits', 'mouvements']) assert.equal(JSON.stringify(etat[cle]), JSON.stringify(avant[cle]), cle);
  assert.equal(etat.reglages.devise, 'CHF');
  assert.equal(app.lire("VERSIONS[0].v"), '2.20');
});

test('mise à jour : une sauvegarde de la toute première version (V1) est convertie', () => {
  const app = chargerApp(null);
  const e = app.lire(`depuisDonnees({ formules: [{ id: 'a', nom: 'Vieille', mode: 'cire',
    parfums: [{ nom: 'Rose', pct: 6 }, { nom: 'Musc', pct: 2 }], additifs: [{ nom: 'Stéarine', pct: 5 }] }], contenants: [] })`);
  const f = e.formules[0];
  assert.equal(e.version, 2);
  assert.equal(f.dosage, 7.4); // 8 % du poids de cire = 7,4 % du poids total
  assert.deepEqual([...f.parfums].map(p => p.pct), [75, 25]);
  assert.match(f.notes, /Stéarine : 5 %/);
});

test('fin de fabrication : le stock est décompté et les bougies rangées', () => {
  const d = donneesV219();
  d.ui.fabrication = { formule: 'r1', lignes: [{ contenant: 'c1', poids: '', n: 6 }], autres: [], coches: [], notes: '', notesLots: {} };
  const app = chargerApp(d);
  app.toucher('terminer-fabrication');
  const stock = app.lire('etat.stock');
  proche(stock.find(a => a.nom === 'Soja').quantite, 5000 - 828); // 900 g - 72 g de parfum
  assert.equal(stock.find(a => a.nom === 'Pot standard').quantite, 18);
  assert.equal(app.lire("etat.produits.find(p => p.formule === 'r1').quantite"), 12);
});

test('facture : lignes, quantités, TVA répartie et frais de port', () => {
  const app = chargerApp(donneesV219());
  app.texte = ['Bougies Fournitures SA', 'Facture 2026-11-28',
    'Cire de soja 5 kg   2   45.00   90.00', 'Huile parfumée Vanille 100 ml   1   12.00   12.00',
    'Frais de port   8.00', 'TVA 8.1 %   8.10', 'Total CHF   118.10'];
  const r = app.lire('analyserFacture(texte)');
  assert.equal(r.date, '2026-11-28');
  assert.equal(r.devise, 'CHF');
  assert.equal(r.lignes.length, 2);
  assert.equal(r.lignes[0].type, 'cire');
  assert.equal(r.lignes[0].quantite, 10000);
  assert.equal(r.lignes[1].type, 'parfum');
  assert.equal(r.lignes[1].quantite, 100);
  // 110 HT + 8,10 TVA = 118,10 : chaque prix reçoit sa part de TVA (× 1,0736).
  assert.equal(r.lignes[0].prix, 96.63);
  assert.equal(r.frais, 8.59);
});

function chargerSw(options = {}) {
  const ecouteurs = {};
  const magasins = new Map(Object.entries(options.caches || {}).map(([k, v]) => [k, new Map(Object.entries(v))]));
  const appelsFetch = [];
  const ouverturesCache = [];
  const cleDe = req => (typeof req === 'string' ? req : req.url).split('?')[0];
  const ouvrir = nom => {
    ouverturesCache.push(nom);
    if (!magasins.has(nom)) magasins.set(nom, new Map());
    const m = magasins.get(nom);
    return {
      addAll: async liste => { for (const f of liste) m.set(f, { ok: true, status: 200, fichier: f }); },
      put: async (req, rep) => { m.set(cleDe(req), rep); },
    };
  };
  let skipWaitingAppele = false;
  let claimAppele = false;
  const ctx = {
    URL,
    self: {
      location: { origin: options.origin || 'https://x' },
      addEventListener: (n, f) => { ecouteurs[n] = f; },
      skipWaiting: () => { skipWaitingAppele = true; },
      clients: { claim: () => { claimAppele = true; } },
    },
    caches: {
      open: async nom => ouvrir(nom),
      keys: async () => [...magasins.keys()],
      delete: async nom => magasins.delete(nom),
      match: async req => {
        const cle = cleDe(req);
        for (const m of magasins.values()) if (m.has(cle)) return m.get(cle);
        return undefined;
      },
    },
    fetch: async (url, init) => {
      appelsFetch.push({ url, init });
      return options.fetch ? options.fetch(url, init) : { ok: true, status: 200, clone() { return this; } };
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(RACINE, 'sw.js'), 'utf8'), ctx);
  const declencherFetch = (url, method = 'GET') => {
    let intercepte = false;
    let reponse;
    const attentes = [];
    ecouteurs.fetch({
      request: { method, url },
      respondWith: p => { intercepte = true; reponse = p; },
      waitUntil: p => { attentes.push(p); },
    });
    return { intercepte, reponse, attentes };
  };
  return {
    ctx, ecouteurs, magasins, appelsFetch, ouverturesCache, declencherFetch,
    get skipWaitingAppele() { return skipWaitingAppele; },
    get claimAppele() { return claimAppele; },
  };
}

test('hors ligne : une réponse d’erreur ne remplace pas la copie gardée', async () => {
  const copie = { ok: true, status: 200, corps: 'copie gardée' };
  const sw = chargerSw({
    caches: { 'bougies-v24': { 'https://x/app.js': copie } },
    fetch: async () => ({ ok: false, status: 503, clone() { return this; } }),
  });
  const ev1 = sw.declencherFetch('https://x/app.js');
  assert.equal(await ev1.reponse, copie);
  await Promise.all(ev1.attentes);
  assert.equal(sw.magasins.get('bougies-v24').get('https://x/app.js'), copie);

  // Une bonne réponse en arrière-plan, elle, met à jour le cache.
  const frais = { ok: true, status: 200, corps: 'v2', clone() { return this; } };
  sw.ctx.fetch = async (url, init) => { sw.appelsFetch.push({ url, init }); return frais; };
  const ev2 = sw.declencherFetch('https://x/app.js');
  assert.equal(await ev2.reponse, copie);
  await Promise.all(ev2.attentes);
  assert.equal(sw.magasins.get('bougies-v24').get('https://x/app.js'), frais);
});

test('service worker : ignore les requêtes cross-origin sans polluer le cache', () => {
  const sw = chargerSw({ origin: 'https://hugo-star13.github.io' });
  const ev = sw.declencherFetch('https://api.frankfurter.app/latest?from=EUR&to=CHF');
  assert.equal(ev.intercepte, false);
  assert.equal(sw.appelsFetch.length, 0);
  assert.equal(sw.ouverturesCache.length, 0);
  assert.equal(sw.magasins.size, 0);
});

test('service worker : actifs statiques (pdf.js, polices, icônes) en cache-first', async () => {
  const pdf = { ok: true, status: 200, corps: 'pdfjs', clone() { return this; } };
  const sw = chargerSw({
    origin: 'https://hugo-star13.github.io',
    fetch: async () => pdf,
  });
  const url = 'https://hugo-star13.github.io/bougies/lib/pdfjs/pdf.min.js';

  // Cache froid : un seul fetch, puis mise en cache.
  const ev1 = sw.declencherFetch(url);
  assert.equal(ev1.intercepte, true);
  assert.equal(await ev1.reponse, pdf);
  await Promise.all(ev1.attentes);
  assert.equal(sw.appelsFetch.length, 1);
  assert.equal(sw.magasins.get('bougies-v24').get(url), pdf);

  // Cache chaud : servi immédiatement avec 0 appel réseau.
  const ev2 = sw.declencherFetch(url);
  assert.equal(await ev2.reponse, pdf);
  await Promise.all(ev2.attentes);
  assert.equal(sw.appelsFetch.length, 1);

  // Erreur HTTP sur cache froid : non mise en cache.
  const err = { ok: false, status: 503, clone() { return this; } };
  sw.ctx.fetch = async (u, init) => { sw.appelsFetch.push({ url: u, init }); return err; };
  const urlFont = 'https://hugo-star13.github.io/bougies/fonts/nunito.woff2';
  const ev3 = sw.declencherFetch(urlFont);
  assert.equal(await ev3.reponse, err);
  await Promise.all(ev3.attentes);
  assert.equal(sw.magasins.get('bougies-v24').has(urlFont), false);
});

test('service worker : coque de l’app en stale-while-revalidate avec no-cache', async () => {
  const copie = { ok: true, status: 200, corps: 'v1' };
  const frais = { ok: true, status: 200, corps: 'v2', clone() { return this; } };
  let resoudreReseau;
  const sw = chargerSw({
    caches: { 'bougies-v24': { 'https://x/app.js': copie } },
    fetch: () => new Promise(r => { resoudreReseau = r; }),
  });

  // Résout immédiatement depuis le cache sans attendre le réseau.
  const ev = sw.declencherFetch('https://x/app.js');
  assert.equal(await ev.reponse, copie);
  assert.equal(sw.appelsFetch.length, 1);
  assert.equal(sw.appelsFetch[0].url, 'https://x/app.js');
  assert.equal(sw.appelsFetch[0].init.cache, 'no-cache');
  assert.equal(ev.attentes.length, 1);

  // La réponse réseau met à jour le cache en arrière-plan.
  resoudreReseau(frais);
  await Promise.all(ev.attentes);
  assert.equal(sw.magasins.get('bougies-v24').get('https://x/app.js'), frais);

  // Erreur réseau en arrière-plan : ignorée silencieusement, cache intact.
  sw.ctx.fetch = async (url, init) => { sw.appelsFetch.push({ url, init }); throw new Error('hors ligne'); };
  const evOffline = sw.declencherFetch('https://x/app.js');
  assert.equal(await evOffline.reponse, frais);
  await Promise.all(evOffline.attentes);
  assert.equal(sw.magasins.get('bougies-v24').get('https://x/app.js'), frais);
});

test('service worker : recettes.chiffre.json en réseau d’abord avec repli cache', async () => {
  const ancien = { ok: true, status: 200, corps: 'ancien' };
  const frais = { ok: true, status: 200, corps: 'nouveau', clone() { return this; } };
  const url = 'https://hugo-star13.github.io/bougies/recettes.chiffre.json';
  const sw = chargerSw({
    origin: 'https://hugo-star13.github.io',
    caches: { 'bougies-v24': { [url]: ancien } },
    fetch: async () => frais,
  });

  // En ligne : réponse fraîche renvoyée et mise en cache.
  const ev1 = sw.declencherFetch(url);
  assert.equal(await ev1.reponse, frais);
  await Promise.all(ev1.attentes);
  assert.equal(sw.appelsFetch[0].url, url);
  assert.equal(sw.appelsFetch[0].init.cache, 'no-cache');
  assert.equal(sw.magasins.get('bougies-v24').get(url), frais);

  // En erreur 503 ou hors ligne : repli sur le cache sans l'écraser.
  sw.ctx.fetch = async () => ({ ok: false, status: 503, clone() { return this; } });
  const ev2 = sw.declencherFetch(url);
  assert.equal(await ev2.reponse, frais);
  sw.ctx.fetch = async () => { throw new Error('hors ligne'); };
  const ev3 = sw.declencherFetch(url);
  assert.equal(await ev3.reponse, frais);
  assert.equal(sw.magasins.get('bougies-v24').get(url), frais);
});

test('service worker : install précache les 12 fichiers sans pdf.js et activate purge l’ancien cache', async () => {
  const sw = chargerSw({ caches: { 'bougies-v23': { 'https://api.frankfurter.app/latest': 'pollue' } } });
  let attenteInstall;
  sw.ecouteurs.install({ waitUntil: p => { attenteInstall = p; } });
  await attenteInstall;
  const precaches = [...sw.magasins.get('bougies-v24').keys()];
  assert.equal(precaches.length, 12);
  assert.equal(precaches.some(f => f.includes('pdfjs')), false);
  assert.equal(sw.skipWaitingAppele, true);

  let attenteActivate;
  sw.ecouteurs.activate({ waitUntil: p => { attenteActivate = p; } });
  await attenteActivate;
  assert.equal(sw.magasins.has('bougies-v23'), false);
  assert.equal(sw.magasins.has('bougies-v24'), true);
  assert.equal(sw.claimAppele, true);
});
