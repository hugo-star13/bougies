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

function appAvecPdf(pagesParDoc, { langue = 'fr' } = {}) {
  const canevas = [];
  const stats = { getDocument: 0, rendus: 0, destroy: 0, cleanup: 0 };
  const donnees = donneesV219();
  donnees.reglages.langue = langue;
  const pdfjsLib = {
    GlobalWorkerOptions: {},
    getDocument() {
      const conf = pagesParDoc[stats.getDocument++] || { numPages: 1, w: 595, h: 842 };
      return {
        promise: Promise.resolve({
          numPages: conf.numPages,
          async getPage(n) {
            return {
              getViewport({ scale }) { return { width: conf.w * scale, height: conf.h * scale }; },
              render() { stats.rendus++; return { promise: Promise.resolve() }; },
              async getTextContent() {
                return { items: [{ str: `Cire de soja 5 kg  1  45.00  45.00`, transform: [1, 0, 0, 1, 10, 700 - n], width: 200 }] };
              },
              cleanup() { stats.cleanup++; },
            };
          },
          async destroy() { stats.destroy++; },
        }),
      };
    },
  };
  const app = chargerApp(donnees, {
    pdfjsLib,
    console: { ...console, error() {} },
  });
  const creer = app.document.createElement;
  app.document.createElement = tag => {
    const el = creer(tag);
    if (tag === 'canvas') {
      let w = 0, h = 0;
      const suivi = { maxW: 0, maxH: 0, maxPixels: 0, el };
      Object.defineProperties(el, {
        width: { get: () => w, set: v => { w = v; suivi.maxW = Math.max(suivi.maxW, v); suivi.maxPixels = Math.max(suivi.maxPixels, w * h); } },
        height: { get: () => h, set: v => { h = v; suivi.maxH = Math.max(suivi.maxH, v); suivi.maxPixels = Math.max(suivi.maxPixels, w * h); } },
      });
      el.getContext = () => ({ drawImage() {} });
      el.toDataURL = () => 'data:image/jpeg;base64,ok';
      canevas.push(suivi);
    }
    return el;
  };
  app.document.head.appendChild = s => { s.onload?.(); };
  return { app, canevas, stats };
}

test('facture PDF : taille excessive refusée avant arrayBuffer() et sans size déclaré', async () => {
  const { app, stats } = appAvecPdf([{ numPages: 1, w: 595, h: 842 }]);
  let arrayBufferAppele = false;
  const grosFichier = {
    name: 'huge-100mb.pdf',
    size: 100 * 1024 * 1024,
    async arrayBuffer() { arrayBufferAppele = true; return new ArrayBuffer(0); },
  };
  await assert.rejects(
    () => app.textePdf(grosFichier, [], app.pdfjsLib),
    err => err instanceof app.lire('ErreurFacture') && /20 Mo/.test(err.message),
  );
  assert.equal(arrayBufferAppele, false);

  await app.lireFacture([grosFichier]);
  assert.equal(arrayBufferAppele, false);
  assert.equal(app.lire('facture.etape'), 'erreur');
  assert.match(app.lire('facture.erreur'), /20 Mo/);
  assert.equal(stats.getDocument, 0);

  // Sans propriété size : la taille réelle de l'ArrayBuffer est quand même contrôlée.
  const sansTaille = {
    name: 'sans-size.pdf',
    async arrayBuffer() { return new ArrayBuffer(21 * 1024 * 1024); },
  };
  await app.lireFacture([sansTaille]);
  assert.equal(app.lire('facture.etape'), 'erreur');
  assert.match(app.lire('facture.erreur'), /20 Mo/);
  assert.equal(stats.getDocument, 0);

  // Message localisé en anglais.
  const en = appAvecPdf([], { langue: 'en' });
  await en.app.lireFacture([grosFichier]);
  assert.equal(en.app.lire('facture.etape'), 'erreur');
  assert.match(en.app.lire('facture.erreur'), /20 MB/);
});

test('facture PDF : trop de pages (fichier unique ou cumul) refusé avec doc.destroy()', async () => {
  const { app, stats } = appAvecPdf([{ numPages: 60, w: 595, h: 842 }]);
  const fichier = { name: '60-pages.pdf', size: 1024, async arrayBuffer() { return new ArrayBuffer(16); } };
  await app.lireFacture([fichier]);
  assert.equal(app.lire('facture.etape'), 'erreur');
  assert.match(app.lire('facture.erreur'), /15 pages/);
  assert.equal(stats.rendus, 0);
  assert.equal(stats.destroy, 1);

  // Cumul sur plusieurs fichiers : 10 + 10 = 20 > 15.
  const multi = appAvecPdf([
    { numPages: 10, w: 595, h: 842 },
    { numPages: 10, w: 595, h: 842 },
  ]);
  await multi.app.lireFacture([fichier, fichier]);
  assert.equal(multi.app.lire('facture.etape'), 'erreur');
  assert.match(multi.app.lire('facture.erreur'), /15 pages/);
  assert.equal(multi.stats.rendus, 10);
  assert.equal(multi.stats.destroy, 2);
});

test('facture PDF : MediaBox géant borné, page 0×0 tolérée, A4 inchangé et canevas libérés', async () => {
  // MediaBox 14400 × 14400 : borné à <= 1800 px de côté et <= 4 Mpx, puis canevas remis à 0.
  const geant = appAvecPdf([{ numPages: 1, w: 14400, h: 14400 }]);
  const f = { name: 'oversized-mediabox.pdf', size: 512, async arrayBuffer() { return new ArrayBuffer(16); } };
  await geant.app.lireFacture([f]);
  assert.equal(geant.app.lire('facture.etape'), 'verif');
  assert.equal(geant.stats.rendus, 1);
  assert.equal(geant.stats.destroy, 1);
  assert.equal(geant.stats.cleanup, 1);
  assert.equal(geant.canevas.length, 2);
  for (const c of geant.canevas) {
    assert.ok(c.maxW <= 1800 && c.maxH <= 1800, `dimensions non bornées : ${c.maxW}×${c.maxH}`);
    assert.ok(c.maxPixels <= 4_000_000, `trop de pixels : ${c.maxPixels}`);
    assert.equal(c.el.width, 0);
    assert.equal(c.el.height, 0);
  }

  // Page malformée 0×0 : ne divise pas par zéro et lit quand même le texte.
  const zero = appAvecPdf([{ numPages: 1, w: 0, h: 0 }]);
  await zero.app.lireFacture([f]);
  assert.equal(zero.app.lire('facture.etape'), 'verif');
  assert.equal(zero.stats.rendus, 0);
  assert.equal(zero.stats.destroy, 1);

  // Page A4 standard (595×842) : rendue à l'échelle 2 (1190×1684) comme avant.
  const a4 = appAvecPdf([{ numPages: 1, w: 595, h: 842 }]);
  await a4.app.lireFacture([f]);
  assert.equal(a4.app.lire('facture.etape'), 'verif');
  assert.equal(a4.canevas[0].maxW, 1190);
  assert.equal(a4.canevas[0].maxH, 1684);
  assert.equal(a4.canevas[0].el.width, 0);
  assert.equal(a4.canevas[0].el.height, 0);
  assert.equal(a4.canevas[1].el.width, 0);
  assert.equal(a4.canevas[1].el.height, 0);
});
