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

test('hors ligne : une réponse d’erreur ne remplace pas la copie gardée', async () => {
  const ecouteurs = {};
  const misEnCache = [];
  const ctx = {
    self: { addEventListener: (n, f) => { ecouteurs[n] = f; } },
    caches: { open: async () => ({ put: (r, rep) => misEnCache.push(rep) }), match: async () => 'copie gardée' },
    fetch: async () => ({ ok: false, status: 503, clone() { return this; } }),
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(RACINE, 'sw.js'), 'utf8'), ctx);
  let reponse;
  ecouteurs.fetch({ request: { method: 'GET', url: 'https://x/app.js' }, respondWith: p => { reponse = p; } });
  assert.equal(await reponse, 'copie gardée');
  assert.equal(misEnCache.length, 0);
  // Une bonne réponse, elle, est gardée.
  ctx.fetch = async () => ({ ok: true, status: 200, clone() { return this; } });
  ecouteurs.fetch({ request: { method: 'GET', url: 'https://x/app.js' }, respondWith: p => { reponse = p; } });
  assert.equal((await reponse).status, 200);
});

function fauxIndexedDB() {
  const photos = new Map([['existante', 'data:image/jpeg;base64,OLD']]);
  let clears = 0;
  let puts = 0;
  const indexedDB = {
    open: () => {
      const req = { result: {
        createObjectStore() {},
        transaction: () => {
          const tx = {};
          const store = {
            clear: () => { clears++; photos.clear(); queueMicrotask(() => tx.oncomplete?.()); return {}; },
            put: (val, key) => { puts++; photos.set(key, val); queueMicrotask(() => tx.oncomplete?.()); return {}; },
            get: key => { const r = { result: photos.get(key) }; queueMicrotask(() => tx.oncomplete?.()); return r; },
          };
          return Object.assign(tx, { objectStore: () => store });
        },
      } };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };
  return { indexedDB, photos, get clears() { return clears; }, get puts() { return puts; } };
}

test('restaurer : refuse un fichier au-delà de 10 Mo avant même de le lire', () => {
  const idb = fauxIndexedDB();
  let lu = 0;
  const app = chargerApp(donneesV219(), {
    indexedDB: idb.indexedDB,
    FileReader: class { readAsText() { lu++; } },
  });
  const avant = JSON.stringify(app.lire('etat'));
  app.importer({ target: { files: [{ size: 10 * 1024 * 1024 + 1, texte: '{}' }], value: 'gros.json' } });
  assert.equal(lu, 0);
  assert.equal(idb.clears, 0);
  assert.equal(idb.puts, 0);
  assert.equal(JSON.stringify(app.lire('etat')), avant);
  assert.match(app.elements.toast.textContent, /10 Mo/);
});

test('restaurer : refuse une sauvegarde de ~5,6 Mo avec 2 500 formules et 2 500 photos sans toucher à IndexedDB ni à l’état', async () => {
  const idb = fauxIndexedDB();
  let confirme = 0;
  const app = chargerApp(donneesV219(), {
    indexedDB: idb.indexedDB,
    confirm: () => { confirme++; return true; },
  });
  const avant = JSON.stringify(app.lire('etat'));
  const formules = Array.from({ length: 2500 }, (_, i) => ({ id: `f${i}`, nom: `F${i}`, cire: 'Soja', dosage: 8, parfums: [] }));
  const photos = Object.fromEntries(Array.from({ length: 2500 }, (_, i) => [`p${i}`, 'data:image/jpeg;base64,' + 'A'.repeat(2000)]));
  const texte = JSON.stringify({ version: 2, formules, contenants: [], photos });
  assert.ok(texte.length > 5_000_000 && texte.length < 10 * 1024 * 1024);
  app.importer({ target: { files: [{ size: texte.length, texte }], value: 'abusif.json' } });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(confirme, 0);
  assert.equal(idb.clears, 0);
  assert.equal(idb.puts, 0);
  assert.equal(idb.photos.get('existante'), 'data:image/jpeg;base64,OLD');
  assert.equal(JSON.stringify(app.lire('etat')), avant);
  assert.match(app.elements.toast.textContent, /trop de données ou de photos/);
});

test('restaurer : refuse trop de photos (> 500) ou une photo trop lourde (> 500 Ko) sans effacer les photos existantes', async () => {
  const idb = fauxIndexedDB();
  const app = chargerApp(donneesV219(), { indexedDB: idb.indexedDB });
  const avant = JSON.stringify(app.lire('etat'));

  const tropDePhotos = JSON.stringify({
    version: 2, formules: [], contenants: [],
    photos: Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`p${i}`, 'data:image/jpeg;base64,AA'])),
  });
  app.importer({ target: { files: [{ size: tropDePhotos.length, texte: tropDePhotos }], value: 'photos.json' } });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(idb.clears, 0);
  assert.equal(idb.puts, 0);

  const photoLourde = JSON.stringify({
    version: 2, formules: [], contenants: [],
    photos: { p1: 'data:image/jpeg;base64,' + 'A'.repeat(500 * 1024) },
  });
  app.importer({ target: { files: [{ size: photoLourde.length, texte: photoLourde }], value: 'lourde.json' } });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(idb.clears, 0);
  assert.equal(idb.puts, 0);
  assert.equal(idb.photos.get('existante'), 'data:image/jpeg;base64,OLD');
  assert.equal(JSON.stringify(app.lire('etat')), avant);
});

test('restaurer : une sauvegarde valide dans les limites est restaurée avec ses photos', async () => {
  const idb = fauxIndexedDB();
  const app = chargerApp(donneesV219(), { indexedDB: idb.indexedDB });
  const sauvegarde = { ...donneesV219(), formules: [{ id: 'ok', nom: 'Nouvelle', cire: 'Soja', dosage: 8, parfums: [] }], photos: { ph1: 'data:image/jpeg;base64,OK' } };
  const texte = JSON.stringify(sauvegarde);
  app.importer({ target: { files: [{ size: texte.length, texte }], value: 'ok.json' } });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(idb.clears, 1);
  assert.equal(idb.puts, 1);
  assert.equal(idb.photos.get('ph1'), 'data:image/jpeg;base64,OK');
  assert.equal(app.lire('etat.formules[0].id'), 'ok');
});

test('facture : refuse un PDF de 30 Mo ou de 150 pages avant tout rendu', async () => {
  const app = chargerApp(donneesV219());
  let arrayBufferAppele = 0;
  let pagesRendues = 0;
  let detruit = 0;
  const fauxLib = (numPages) => ({
    getDocument: () => ({
      promise: Promise.resolve({
        numPages,
        destroy: async () => { detruit++; },
        getPage: async () => {
          pagesRendues++;
          throw new Error('ne doit pas rendre');
        },
      }),
    }),
  });

  // 1. PDF de 30 Mo -> rejeté avant arrayBuffer() et avant rendu.
  const apercusTaille = [];
  app._f1 = { size: 30 * 1024 * 1024, arrayBuffer: async () => { arrayBufferAppele++; return new ArrayBuffer(8); } };
  app._a1 = apercusTaille;
  app._lib1 = fauxLib(150);
  await assert.rejects(() => app.lire('textePdf(_f1, _a1, _lib1)'), /15 Mo/);
  assert.equal(arrayBufferAppele, 0);
  assert.equal(pagesRendues, 0);
  assert.equal(apercusTaille.length, 0);

  // 2. PDF de 150 pages (< 15 Mo) -> rejeté dès doc.numPages avant rendu.
  const apercusPages = [];
  app._f2 = { size: 1024, arrayBuffer: async () => new ArrayBuffer(8) };
  app._a2 = apercusPages;
  app._lib2 = fauxLib(150);
  await assert.rejects(() => app.lire('textePdf(_f2, _a2, _lib2)'), /20 pages/);
  assert.equal(pagesRendues, 0);
  assert.equal(apercusPages.length, 0);
  assert.equal(detruit, 1);

  // 3. lireFacture refuse > 5 fichiers avant de charger pdf.js.
  app._beaucoup = Array.from({ length: 6 }, () => ({ size: 100 }));
  await app.lire('lireFacture(_beaucoup)');
  assert.equal(app.lire('facture.etape'), 'erreur');
  assert.match(app.lire('facture.erreur'), /max 5/);
});

test('facture : textePdf lit un PDF valide de 2 pages et réutilise le canvas de rendu', async () => {
  const app = chargerApp(donneesV219());
  const canvases = [];
  app.document.createElement = tag => {
    if (tag !== 'canvas') return {};
    const c = { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,IMG' };
    canvases.push(c);
    return c;
  };
  app._fOk = { size: 2048, arrayBuffer: async () => new ArrayBuffer(8) };
  app._aOk = [];
  app._libOk = {
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: 2,
        destroy: async () => {},
        getPage: async n => ({
          getViewport: ({ scale }) => ({ width: 500 * scale, height: 700 * scale }),
          render: () => ({ promise: Promise.resolve() }),
          getTextContent: async () => ({ items: [{ str: `Ligne page ${n}`, transform: [1, 0, 0, 1, 10, 100], width: 50 }] }),
        }),
      }),
    }),
  };
  const lignes = await app.lire('textePdf(_fOk, _aOk, _libOk)');
  assert.deepEqual([...lignes], ['Ligne page 1', 'Ligne page 2']);
  assert.equal(app._aOk.length, 2);
  // 1 canvas de rendu réutilisé pour les 2 pages + 2 petits canvases d'aperçu = 3 (au lieu de 4).
  assert.equal(canvases.length, 3);
});

