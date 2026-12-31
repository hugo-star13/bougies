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

test('idées : possibles fusionne les doublons, normalise casse/espaces et gère les cas limites', () => {
  const app = chargerApp(donneesV219());
  // Doublons de senteur avec casse et espaces différents : 10 % + 5 % = 15 % -> 1,8 ml / bougie de 150 g.
  const dup = app.lire(`(() => {
    const f = { id: 'dup', nom: 'Dup', dosage: 8, parfums: [
      { nom: ' vanille ', pct: 10 },
      { nom: 'VANILLE', pct: 5 },
      { nom: '', pct: 20 },
      { nom: 'Framboise', pct: 0 },
    ] };
    return possibles(f, contenantParId('c1'));
  })()`);
  assert.equal(dup.max, 11);
  assert.deepEqual([...dup.limites], ['Vanille']);
  assert.deepEqual([...dup.manquants], []);

  // Dosage nul, parfums vides ou contenant sans poids -> max null (infini).
  const sansBesoin = app.lire(`(() => [
    possibles({ id: 'z1', dosage: 0, parfums: [{ nom: 'Vanille', pct: 100 }] }, contenantParId('c1')),
    possibles({ id: 'z2', dosage: 8, parfums: [] }, contenantParId('c1')),
    possibles(formuleParId('r1'), { id: 'c0', poids: 0 }),
  ])()`);
  for (const r of sansBesoin) {
    assert.equal(r.max, null);
    assert.deepEqual([...r.limites], []);
    assert.deepEqual([...r.manquants], []);
  }

  // Stock à 0 vs stock insuffisant (> 0) vs absent, et priorité au premier article en double dans le stock.
  const manques = app.lire(`(() => {
    creerArticle('parfum', 'Ambre', { quantite: 0 });
    creerArticle('parfum', 'ambre ', { quantite: 500 });
    creerArticle('parfum', 'Cèdre', { quantite: 1 });
    const f = { id: 'm', dosage: 8, parfums: [
      { nom: 'Ambre', pct: 40 },
      { nom: 'Cèdre', pct: 40 },
      { nom: 'Musc', pct: 20 },
    ] };
    return possibles(f, contenantParId('c1'));
  })()`);
  assert.equal(manques.max, 0);
  assert.deepEqual([...manques.manquants], ['Ambre', 'Cèdre (pas assez)', 'Musc']);

  // Densité absente ou nulle -> défaut 1, parité exacte avec consommation().
  const parite = app.lire(`(() => {
    etat.reglages.densiteParfum = '';
    creerArticle('parfum', 'Café', { quantite: 50 });
    const formules = [
      formuleParId('r1'),
      formuleParId('r2'),
      { id: 'f3', dosage: 10, parfums: [{ nom: ' vanille', pct: 25 }, { nom: 'VANILLE ', pct: 25 }, { nom: 'Framboise', pct: 50 }] },
    ];
    const index = indexParfumsStock();
    return formules.flatMap(f => etat.contenants.map(c => {
      const postes = consommation(f, [{ contenant: c.id, p: nombre(c.poids), n: 1 }]).postes.filter(x => x.type === 'parfum');
      let max = Infinity;
      const limites = [], manquants = [];
      postes.forEach(x => {
        if (!x.article) { manquants.push(x.nom); max = 0; return; }
        const n = Math.floor(Math.max(0, nombre(x.article.quantite)) / x.quantite + 1e-9);
        if (n < max) { max = n; limites.length = 0; }
        if (n === max) limites.push(x.nom);
        if (n === 0) manquants.push(nombre(x.article.quantite) > 0 ? t('pasAssez', x.nom) : x.nom);
      });
      const attendu = { max: max === Infinity ? null : max, limites, manquants };
      const direct = possibles(f, c);
      const indexe = possibles(f, c, index, besoinsParfumParGramme(f));
      return { attendu, direct, indexe };
    }));
  })()`);
  for (const { attendu, direct, indexe } of parite) {
    assert.deepEqual(JSON.stringify(direct), JSON.stringify(attendu));
    assert.deepEqual(JSON.stringify(indexe), JSON.stringify(attendu));
  }
});

test('idées : vueIdees() n’appelle ni consommation() ni coutUnitaire()', () => {
  const app = chargerApp(donneesV219());
  const compteurs = app.lire(`(() => {
    let appelsConso = 0, appelsCout = 0;
    const origConso = consommation;
    const origCout = coutUnitaire;
    consommation = (...a) => { appelsConso++; return origConso(...a); };
    coutUnitaire = (...a) => { appelsCout++; return origCout(...a); };
    vueIdees();
    // Vérifie aussi la branche sans contenant.
    const sauvegarde = etat.contenants;
    etat.contenants = [];
    vueIdees();
    etat.contenants = sauvegarde;
    consommation = origConso;
    coutUnitaire = origCout;
    return { appelsConso, appelsCout };
  })()`);
  assert.equal(compteurs.appelsConso, 0);
  assert.equal(compteurs.appelsCout, 0);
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
