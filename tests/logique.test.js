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

function fauxIndexedDB(initial = {}) {
  const store = new Map(Object.entries(initial));
  const db = {
    createObjectStore() {},
    transaction() {
      const tx = { oncomplete: null, onerror: null };
      tx.objectStore = () => ({
        get: id => {
          const req = { result: store.get(id) };
          queueMicrotask(() => tx.oncomplete && tx.oncomplete());
          return req;
        },
        put: (val, id) => {
          store.set(id, val);
          const req = { result: id };
          queueMicrotask(() => tx.oncomplete && tx.oncomplete());
          return req;
        },
        delete: id => {
          store.delete(id);
          const req = {};
          queueMicrotask(() => tx.oncomplete && tx.oncomplete());
          return req;
        },
        clear: () => {
          store.clear();
          const req = {};
          queueMicrotask(() => tx.oncomplete && tx.oncomplete());
          return req;
        },
      });
      return tx;
    },
  };
  const indexedDB = {
    open() {
      const req = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        if (req.onupgradeneeded) req.onupgradeneeded();
        if (req.onsuccess) req.onsuccess();
      });
      return req;
    },
  };
  return { indexedDB, store };
}

test('restaurer : seules les photos raster base64 valides et leurs références sont acceptées', async () => {
  const { indexedDB, store } = fauxIndexedDB({ ancienne: 'data:image/jpeg;base64,/9j/4AAQ' });
  let finLecture;
  class LecteurAsync {
    readAsText(f) {
      this.result = f.texte;
      finLecture = Promise.resolve(this.onload());
    }
  }
  const app = chargerApp(donneesV219(), { indexedDB, FileReader: LecteurAsync });
  const jpegValide = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  const pngValide = 'data:image/png;base64,iVBORw0KGgo=';
  const webpValide = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
  const tropLourde = 'data:image/jpeg;base64,' + 'A'.repeat(5 * 1024 * 1024);

  const sauvegarde = donneesV219();
  sauvegarde.formules[0].photos = ['p_jpeg', 'p_ext', 'p_svg', 'p_svg64', 'p_lourde', '../mauvais', 'p_absente'];
  sauvegarde.contenants[0].photos = ['p_png', 'p_webp', 'p_ext'];
  sauvegarde.photos = {
    p_jpeg: jpegValide,
    p_png: pngValide,
    p_webp: webpValide,
    p_ext: 'https://example.invalid/canary-beacon.png',
    p_svg: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>",
    p_svg64: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    p_lourde: tropLourde,
    '../mauvais': jpegValide,
    'id espace': jpegValide,
  };

  app.importer({ target: { files: [{ texte: JSON.stringify(sauvegarde) }], value: 'sauvegarde.json' } });
  await finLecture;

  assert.deepEqual([...store.keys()].sort(), ['p_jpeg', 'p_png', 'p_webp']);
  assert.equal(store.get('p_jpeg'), jpegValide);
  assert.equal(store.get('p_png'), pngValide);
  assert.equal(store.get('p_webp'), webpValide);
  assert.deepEqual([...app.lire("formuleParId('r1').photos")], ['p_jpeg']);
  assert.deepEqual([...app.lire("contenantParId('c1').photos")], ['p_png', 'p_webp']);
});

test('restaurer : limite le nombre de photos importées et tolère photos absent ou null', async () => {
  const { indexedDB, store } = fauxIndexedDB();
  let finLecture;
  class LecteurAsync {
    readAsText(f) {
      this.result = f.texte;
      finLecture = Promise.resolve(this.onload());
    }
  }
  const app = chargerApp(donneesV219(), { indexedDB, FileReader: LecteurAsync });
  const jpegValide = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

  // Dépassement du plafond (500)
  const sauvegarde = donneesV219();
  sauvegarde.photos = {};
  for (let i = 0; i < 510; i++) sauvegarde.photos[`p_${i}`] = jpegValide;
  app.importer({ target: { files: [{ texte: JSON.stringify(sauvegarde) }], value: 'beaucoup.json' } });
  await finLecture;
  assert.equal(store.size, 500);

  // photos: null ne fait pas échouer la restauration
  const sansPhotos = donneesV219();
  sansPhotos.photos = null;
  sansPhotos.contenants[0].photos = ['p_0'];
  app.importer({ target: { files: [{ texte: JSON.stringify(sansPhotos) }], value: 'null.json' } });
  await finLecture;
  assert.equal(store.size, 0);
  assert.deepEqual([...app.lire("contenantParId('c1').photos")], []);
});

test('affichage photo : afficherPhotos et voirPhoto ignorent les valeurs invalides en base', async () => {
  const jpegValide = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  const { indexedDB } = fauxIndexedDB({
    p_ok: jpegValide,
    p_ext: 'https://example.invalid/canary-beacon.png',
    p_svg: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>",
  });

  const imgsGalerie = [
    { dataset: { photo: 'p_ok' }, src: 'initial' },
    { dataset: { photo: 'p_ext' }, src: 'initial' },
    { dataset: { photo: 'p_svg' }, src: 'initial' },
    { dataset: { photo: '../bad' }, src: 'initial' },
  ];
  const imgsVisionneuse = [];

  const app = chargerApp(donneesV219(), { indexedDB });
  app.elements.app.querySelectorAll = sel => (sel === 'img[data-photo]' ? imgsGalerie : []);
  app.document.createElement = () => {
    const img = { src: 'initial' };
    imgsVisionneuse.push(img);
    return {
      className: '',
      innerHTML: '',
      addEventListener() {},
      remove() {},
      querySelector: sel => (sel === 'img' ? img : null),
    };
  };

  app.lire('afficherPhotos()');
  app.lire("voirPhoto(formuleParId('r1'), 'p_ok', () => {})");
  app.lire("voirPhoto(formuleParId('r1'), 'p_ext', () => {})");
  app.lire("voirPhoto(formuleParId('r1'), 'p_svg', () => {})");
  app.lire("voirPhoto(formuleParId('r1'), '../bad', () => {})");

  await new Promise(r => setTimeout(r, 20));

  assert.equal(imgsGalerie[0].src, jpegValide);
  assert.equal(imgsGalerie[1].src, '');
  assert.equal(imgsGalerie[2].src, '');
  assert.equal(imgsGalerie[3].src, '');

  assert.equal(imgsVisionneuse[0].src, jpegValide);
  assert.equal(imgsVisionneuse[1].src, '');
  assert.equal(imgsVisionneuse[2].src, '');
  assert.equal(imgsVisionneuse[3].src, '');
});
