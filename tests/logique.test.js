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

function mockPdfEnvironnement({ avecBlob = true } = {}) {
  const canevas = [];
  const crees = [];
  const revoques = [];
  const app = chargerApp(donneesV219(), {
    URL: {
      createObjectURL: avecBlob ? (blob => {
        const url = `blob:test/${crees.length + 1}`;
        crees.push({ url, blob });
        return url;
      }) : undefined,
      revokeObjectURL: url => revoques.push(url),
    },
  });
  const creerOrig = app.document.createElement;
  app.document.createElement = tag => {
    if (tag !== 'canvas') return creerOrig(tag);
    const c = {
      width: 0,
      height: 0,
      dimensionsRendu: null,
      getContext: () => ({ drawImage() { throw new Error('pas de second canvas'); } }),
      ...(avecBlob ? {
        toBlob: (cb, type, qualite) => {
          c.dimensionsRendu = { width: c.width, height: c.height };
          c.format = { type, qualite };
          cb({ type, qualite, width: c.width, height: c.height });
        },
      } : {}),
      toDataURL: (type, qualite) => {
        c.dimensionsRendu = { width: c.width, height: c.height };
        c.format = { type, qualite };
        return `data:${type};base64,TEST`;
      },
    };
    canevas.push(c);
    return c;
  };
  return { app, canevas, crees, revoques };
}

function fauxDocumentPdf(pagesConfig) {
  const appels = [];
  let detruit = 0;
  const pages = pagesConfig.map((cfg, idx) => {
    const page = {
      nettoyages: 0,
      rendus: [],
      getTextContent: async () => {
        appels.push(`text:${idx + 1}`);
        return { items: cfg.items || [] };
      },
      getViewport: ({ scale }) => ({
        scale,
        width: (cfg.width ?? 595.28) * scale,
        height: (cfg.height ?? 841.89) * scale,
      }),
      render: ({ viewport }) => {
        appels.push(`render:${idx + 1}`);
        page.rendus.push(viewport);
        return { promise: Promise.resolve() };
      },
      cleanup: () => { page.nettoyages++; },
    };
    return page;
  });
  const lib = {
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: pages.length,
        getPage: async n => pages[n - 1],
        destroy: async () => { detruit++; },
      }),
    }),
  };
  const fichier = { arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
  return { lib, fichier, pages, appels, detruit: () => detruit };
}

test('facture PDF : texte extrait avant rendu 900 px sur un seul canvas, cleanup/destroy et URLs blob', async () => {
  const { app, canevas, crees } = mockPdfEnvironnement();
  // Page 1 : couverture image uniquement ; page 2 : texte facture ; page 3 : petit reçu (échelle plafonnée à 2).
  const doc = fauxDocumentPdf([
    { width: 595.28, height: 841.89, items: [] },
    { width: 595.28, height: 841.89, items: [{ str: 'Cire de soja 5 kg  90.00', width: 100, transform: [1, 0, 0, 1, 10, 700] }] },
    { width: 300, height: 400, items: [{ str: 'Total CHF 90.00', width: 80, transform: [1, 0, 0, 1, 10, 300] }] },
  ]);
  app._f = doc.fichier;
  app._a = [];
  app._lib = doc.lib;
  const lignes = await app.lire('textePdf(_f, _a, _lib)');

  assert.deepEqual([...lignes], ['Cire de soja 5 kg  90.00', 'Total CHF 90.00']);
  // Tout le texte est extrait avant le premier rendu.
  assert.deepEqual(doc.appels, ['text:1', 'text:2', 'text:3', 'render:1', 'render:2', 'render:3']);
  // Un seul canvas alloué par page, remis à 0x0 après encodage.
  assert.equal(canevas.length, 3);
  assert.deepEqual(canevas[0].dimensionsRendu, { width: 636, height: 900 });
  assert.deepEqual(canevas[1].dimensionsRendu, { width: 636, height: 900 });
  assert.deepEqual(canevas[2].dimensionsRendu, { width: 600, height: 800 });
  for (const c of canevas) {
    assert.equal(c.width, 0);
    assert.equal(c.height, 0);
    assert.deepEqual(c.format, { type: 'image/jpeg', qualite: 0.8 });
  }
  // Nettoyage PDF.js garanti sur chaque page et sur le document.
  for (const p of doc.pages) assert.equal(p.nettoyages, 2);
  assert.equal(doc.detruit(), 1);
  assert.deepEqual([...app._a], ['blob:test/1', 'blob:test/2', 'blob:test/3']);
  assert.equal(crees.length, 3);
});

test('facture PDF scanné : aucun rendu ni canvas alloué, cleanup et destroy appelés', async () => {
  const { app, canevas, crees } = mockPdfEnvironnement();
  const doc = fauxDocumentPdf([
    { items: [] },
    { items: [{ str: '   ', width: 10, transform: [1, 0, 0, 1, 0, 0] }] },
  ]);
  app._f = doc.fichier;
  app._a = [];
  app._lib = doc.lib;
  await assert.rejects(
    () => app.lire('textePdf(_f, _a, _lib)'),
    err => err.message === app.lire("t('erreurScan')"),
  );
  assert.deepEqual(doc.appels, ['text:1', 'text:2']);
  assert.equal(canevas.length, 0);
  assert.equal(crees.length, 0);
  assert.equal(app._a.length, 0);
  for (const p of doc.pages) {
    assert.equal(p.rendus.length, 0);
    assert.equal(p.nettoyages, 1);
  }
  assert.equal(doc.detruit(), 1);
});

test('facture PDF : repli sur toDataURL quand toBlob ou URL.createObjectURL est absent', async () => {
  const { app, canevas } = mockPdfEnvironnement({ avecBlob: false });
  const doc = fauxDocumentPdf([
    { items: [{ str: 'Cire 1 kg  20.00', width: 80, transform: [1, 0, 0, 1, 10, 700] }] },
  ]);
  app._f = doc.fichier;
  app._a = [];
  app._lib = doc.lib;
  await app.lire('textePdf(_f, _a, _lib)');
  assert.equal(canevas.length, 1);
  assert.deepEqual([...app._a], ['data:image/jpeg;base64,TEST']);
  assert.equal(canevas[0].width, 0);
  assert.equal(canevas[0].height, 0);
});

test('facture PDF : URL.revokeObjectURL libère les aperçus sur validation, réinitialisation, abandon et erreur', async () => {
  const { app, revoques } = mockPdfEnvironnement();

  // 1. Validation de la facture.
  app.lire(`preparerVerification({ fournisseur: 'Test', date: '2026-11-28', devise: 'CHF', total: 20, frais: 0,
    lignes: [{ description: 'Soja 1 kg', type: 'cire', nom: 'Soja', quantite: 1000, prix: 20 }] },
    ['blob:test/v1', 'data:image/jpeg;base64,IGNORED'], ['Soja 1 kg  20.00'])`);
  app.toucher('valider-facture');
  assert.deepEqual(revoques, ['blob:test/v1']);

  // 2. Bouton « Réessayer » (autre-facture).
  app.lire(`facture = { etape: 'verif', apercus: ['blob:test/a1', 'blob:test/a2'], lignes: [] }`);
  app.toucher('autre-facture');
  assert.deepEqual(revoques, ['blob:test/v1', 'blob:test/a1', 'blob:test/a2']);

  // 3. Bouton « Annuler » (abandonner-facture).
  app.lire(`facture = { etape: 'verif', apercus: ['blob:test/b1'], lignes: [] }`);
  app.toucher('abandonner-facture');
  assert.deepEqual(revoques, ['blob:test/v1', 'blob:test/a1', 'blob:test/a2', 'blob:test/b1']);

  // 4. Import multi-fichiers : le 1er réussit, le 2e est un scan -> les blobs du 1er sont révoqués.
  const docOk = fauxDocumentPdf([{ items: [{ str: 'Cire 1 kg  20.00', width: 80, transform: [1, 0, 0, 1, 10, 700] }] }]);
  const docScan = fauxDocumentPdf([{ items: [] }]);
  let i = 0;
  const libs = [docOk.lib, docScan.lib];
  app.pdfjs = async () => ({ getDocument: arg => libs[i++].getDocument(arg) });
  app.console = { ...console, error() {} };
  app._fichiers = [docOk.fichier, docScan.fichier];
  await app.lire('lireFacture(_fichiers)');
  assert.equal(app.lire('facture.etape'), 'erreur');
  assert.deepEqual(revoques, ['blob:test/v1', 'blob:test/a1', 'blob:test/a2', 'blob:test/b1', 'blob:test/1']);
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
