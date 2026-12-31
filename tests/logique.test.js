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

test('normalisation : lignesValides filtre les lignes nulles et arrondit les quantités', () => {
  const app = chargerApp(donneesV219());
  const res = app.lire(`lignesValides([
    { contenant: 'c1', poids: '', n: 2.6 },
    { contenant: 'c1', poids: '', n: 0 },
    { contenant: 'c1', poids: '', n: -3 },
    { contenant: 'perso', poids: 0, n: 2 },
    { contenant: 'perso', poids: 120, n: 1.4 },
  ])`);
  assert.deepEqual([...res].map(l => ({ p: l.p, n: l.n })), [{ p: 150, n: 3 }, { p: 120, n: 1 }]);
  assert.deepEqual([...app.lire('lignesValides(undefined)')], []);
});

test('calcul : affichage simple, repli si un seul lot valide, et affichage fournée', () => {
  const d = donneesV219();
  d.formules[0].colorants = [{ nom: 'Rouge carmin', pct: 0.2 }];
  d.formules[0].design = 'Marbré';
  d.formules[0].notes = 'Bien mélanger';
  const app = chargerApp(d);

  // Mode simple : pesée complète, couches, par pot, coût replié, rappel et texte-fiche.
  app.lire('afficherResultat()');
  const htmlSimple = app.elements.resultat.innerHTML;
  assert.match(htmlSimple, /<table class="result pesee">/);
  assert.match(htmlSimple, /<tr class="fort"><td>Soja<\/td>/);
  assert.match(htmlSimple, /Rouge carmin<span class="pct">0,2 % du poids total<\/span>/);
  assert.match(htmlSimple, /<tr class="total"><td>Total<\/td>/);
  assert.match(htmlSimple, /<details class="repli"><summary>/);
  assert.match(app.elements['notes-recette'].innerHTML, /class="card rappel note-fois"/);
  assert.match(app.elements['notes-recette'].innerHTML, /class="card texte-fiche"/);

  // Repli en mode simple quand etat.ui.autres ne contient aucun lot valide.
  app.lire("etat.ui.autres = [{ formule: 'r2', lignes: [{ contenant: 'c1', poids: '', n: 0 }] }]; afficherResultat()");
  assert.equal(app.elements.resultat.innerHTML, htmlSimple);

  // Mode fournée : récap, cire cumulée, table par lot, coût replié et rappels par lot.
  app.lire("etat.ui.autres = [{ formule: 'r2', lignes: [{ contenant: 'c1', poids: '', n: 4 }] }]; afficherResultat()");
  const htmlFournee = app.elements.resultat.innerHTML;
  assert.match(htmlFournee, /recap-fournee/);
  assert.match(htmlFournee, /à fondre en une fois/);
  assert.match(htmlFournee, /sa part/);
  assert.match(htmlFournee, /<details class="repli"><summary>/);
  assert.match(app.elements['notes-recette'].innerHTML, /class="card rappel note-fois".*lA.*Plus de rouge/);
});

test('étapes : températures fusionnées, parfums, colorants et étapes perso (simple et fournée)', () => {
  const d = donneesV219();
  d.formules[0].colorants = [{ nom: 'Carmin', pct: 0.2 }];
  d.formules[0].design = 'Effet marbré';
  d.formules[0].etapes = 'Tapoter le pot\nNettoyer le bord';
  d.formules[0].temperatures = { fonte: '74', coulage: '' };
  d.formules[1].colorants = [{ nom: 'Rose', pct: 0.1 }];
  d.formules[1].etapes = 'Centrer la mèche';
  d.formules[1].temperatures = { fonte: '68' };
  const app = chargerApp(d);

  // Mode simple : fusion de température (fonte=74, coulage=défaut 55-60), couches, colorant avec %, détail par taille, étapes perso.
  const simple = app.lire("etapesFabrication(formuleParId('r1'), lignesValides(etat.ui.lignes))");
  assert.equal(simple.nb, 10);
  assert.ok(simple.etapes.some(e => e.titre.includes('74')));
  assert.ok(simple.etapes.some(e => e.titre.includes('55-60')));
  const couleurSimple = simple.etapes.find(e => e.detail && e.detail.includes('Carmin'));
  assert.match(couleurSimple.detail, /0,2 %/);
  assert.match(couleurSimple.detail, /Effet marbré/);
  const parfumSimple = simple.etapes.find(e => e.detail && e.detail.includes('Framboise'));
  assert.match(parfumSimple.detail, /par-taille/);
  assert.ok(simple.etapes.some(e => e.titre === 'Tapoter le pot'));
  assert.ok(simple.etapes.some(e => e.titre === 'Nettoyer le bord'));

  // Mode fournée avec cire partagée : températures groupées par lot, partage de cire, colorants et étapes perso par lot.
  const lots = "lotsDe({ formule: 'r1', lignes: [{ contenant: 'c1', n: 2 }], autres: [{ formule: 'r2', lignes: [{ contenant: 'c1', n: 3 }] }] })";
  const fournee = app.lire(`etapesFournee(${lots})`);
  assert.ok(fournee.some(e => e.titre.includes('74') && e.titre.includes('(A)') && e.titre.includes('68') && e.titre.includes('(B)')));
  assert.ok(fournee.some(e => e.detail && e.detail.includes('en une fois, pour A + B')));
  assert.ok(fournee.some(e => e.titre.includes('Partager')));
  assert.ok(fournee.some(e => e.lot && e.lot.lettre === 'A' && e.titre === 'Tapoter le pot'));
  assert.ok(fournee.some(e => e.lot && e.lot.lettre === 'B' && e.titre === 'Centrer la mèche'));

  // Mode fournée avec deux cires différentes : pas de partage, message une casserole par cire.
  app.lire("formuleParId('r2').cire = 'Colza'");
  const deuxCires = app.lire(`etapesFournee(${lots})`);
  assert.ok(!deuxCires.some(e => e.titre.includes('Partager')));
  assert.ok(deuxCires.some(e => e.detail && e.detail.includes('casserole')));
});

test('fabrication guidée : progression, étape courante et contrôles en mode simple et fournée', () => {
  const d = donneesV219();
  d.ui.fabrication = { formule: 'r1', lignes: [{ contenant: 'c1', poids: '', n: 2 }], autres: [], coches: [true, false], notes: 'Ras', notesLots: {} };
  const app = chargerApp(d);

  // Mode simple
  app.lire('vueFabrication()');
  const nbSimple = app.lire('etat.ui.fabrication.nbEtapes');
  assert.ok(nbSimple > 0);
  const htmlSimple = app.elements.app.innerHTML;
  assert.match(htmlSimple, /class="progres"/);
  assert.match(htmlSimple, /class="duo fab"/);
  assert.match(htmlSimple, /id="notes-fournee"[^>]*>Ras</);
  assert.match(htmlSimple, /data-etape="0" checked/);
  assert.match(htmlSimple, /class="etape card\s+courante"[\s\S]*?data-etape="1"/);
  assert.match(htmlSimple, /data-action="terminer-fabrication"/);
  assert.match(htmlSimple, /data-action="abandonner-fabrication"/);

  // Mode fournée (dès que fab.autres est non vide)
  app.lire("etat.ui.fabrication = { formule: 'r1', lignes: [{ contenant: 'c1', poids: '', n: 2 }], autres: [{ formule: 'r2', lignes: [{ contenant: 'c1', poids: '', n: 3 }] }], coches: [true], notes: '', notesLots: { 0: 'Note A', 1: 'Note B' } }; vueFabrication()");
  const nbFournee = app.lire('etat.ui.fabrication.nbEtapes');
  assert.ok(nbFournee > nbSimple);
  const htmlFournee = app.elements.app.innerHTML;
  assert.match(htmlFournee, /class="progres"/);
  assert.match(htmlFournee, /class="duo fab"/);
  assert.match(htmlFournee, /class="phase"/);
  assert.match(htmlFournee, /du-lot lA/);
  assert.match(htmlFournee, /du-lot lB/);
  assert.match(htmlFournee, /data-note-lot="0"[^>]*>Note A</);
  assert.match(htmlFournee, /data-note-lot="1"[^>]*>Note B</);
  assert.match(htmlFournee, /class="etape card\s+courante"[\s\S]*?data-etape="1"/);
});
