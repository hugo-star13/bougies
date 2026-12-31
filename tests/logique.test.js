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

test('sécurité : les températures avec balises HTML sont échappées en fabrication et en fournée', () => {
  const d = donneesV219();
  d.formules[0].temperatures = {
    pot: '<b data-xss-marker="temp-pot">40</b>',
    fonte: '<b data-xss-marker="temp-fonte">70</b>',
    couleur: '<b data-xss-marker="temp-couleur">65</b>',
    parfum: '<b data-xss-marker="temp-parfum">60</b>',
    coulage: '<b data-xss-marker="temp-coulage">55</b>',
  };
  const app = chargerApp(d);
  const solo = app.lire("etapesFabrication(formuleParId('r1'), [{ contenant: 'c1', p: 150, n: 2 }]).etapes.map(e => e.titre).join('\\n')");
  assert.doesNotMatch(solo, /<b data-xss-marker=/);
  for (const cle of ['temp-pot', 'temp-fonte', 'temp-couleur', 'temp-parfum', 'temp-coulage']) {
    assert.ok(solo.includes(`&lt;b data-xss-marker=&quot;${cle}&quot;&gt;`), cle);
  }
  const fournee = app.lire("etapesFournee(lotsDe({ formule: 'r1', lignes: [{ contenant: 'c1', n: 2 }], autres: [{ formule: 'r2', lignes: [{ contenant: 'c1', n: 2 }] }] })).map(e => e.titre).join('\\n')");
  assert.doesNotMatch(fournee, /<b data-xss-marker=/);
  for (const cle of ['temp-pot', 'temp-fonte', 'temp-couleur', 'temp-parfum', 'temp-coulage']) {
    assert.ok(fournee.includes(`&lt;b data-xss-marker=&quot;${cle}&quot;&gt;`), cle);
  }
});

test('sécurité : depuisDonnees normalise les identifiants, réglages et nombres d’une sauvegarde', () => {
  const brut = donneesV219();
  brut.formules[0].id = 'r1" data-xss-marker="backup-id';
  brut.formules[0].photos = ['ok_1', 'bad" onclick="x'];
  brut.produits[0].formule = 'r1" data-xss-marker="backup-id';
  brut.produits[0].quantite = '<b>6</b>';
  brut.produits[0].entrees[0].n = 'bad';
  brut.reglages.devise = '<i data-xss-marker="devise">CHF</i>';
  brut.reglages.langue = 'de';
  brut.reglages.densite = 'NaN';
  brut.reglages.dosageDefaut = '<i>8</i>';
  const app = chargerApp(brut);
  const e = app.lire('etat');
  assert.match(e.formules[0].id, /^[A-Za-z0-9_-]+$/);
  assert.equal(e.produits[0].formule, e.formules[0].id);
  assert.deepEqual([...e.formules[0].photos], ['ok_1']);
  assert.equal(e.produits[0].quantite, 0);
  assert.equal(e.produits[0].entrees[0].n, 0);
  assert.equal(e.reglages.devise, 'CHF');
  assert.ok(['fr', 'en'].includes(e.reglages.langue));
  assert.equal(e.reglages.densite, 0.9);
  assert.equal(e.reglages.dosageDefaut, 8);
});

test('sécurité : vueFormules, vueBougie et vueFacture échappent les identifiants et la devise', () => {
  const app = chargerApp(donneesV219());
  app.lire(`
    etat.formules[0].id = 'r1" data-xss-marker="backup-id';
    etat.formules[0].photos = ['ph" data-xss-marker="photo-id'];
    etat.stock[0].id = 's1" data-xss-marker="stock-id';
    etat.reglages.devise = '<i data-xss-marker="devise">CHF</i>';
  `);
  app.lire('vueFormules()');
  assert.doesNotMatch(app.elements.app.innerHTML, /" data-xss-marker="backup-id/);
  assert.doesNotMatch(app.elements.app.innerHTML, /" data-xss-marker="photo-id/);
  app.lire("vueBougie('p1')");
  assert.doesNotMatch(app.elements.app.innerHTML, /<i data-xss-marker="devise">/);
  assert.ok(app.elements.app.innerHTML.includes('&lt;i data-xss-marker=&quot;devise&quot;&gt;CHF&lt;/i&gt;'));
  app.lire(`
    facture = { etape: 'verif', apercus: [], texte: [], fournisseur: '', date: '2026-12-01', devise: 'CHF',
      taux: '', tauxNote: '', total: 0, frais: 0, choixFrais: 'repartir',
      lignes: [{ inclure: true, description: 'Cire', detail: '', type: 'cire', cible: '', nom: 'Cire', quantite: 100, prix: 10 }] };
    vueFacture();
  `);
  assert.doesNotMatch(app.elements.app.innerHTML, /" data-xss-marker="stock-id/);
});

