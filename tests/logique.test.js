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

test('sécurité : les températures avec balises HTML sont échappées dans les étapes de fabrication et de fournée', () => {
  const d = donneesV219();
  d.reglages.temperatures = {
    pot: '35<b data-xss-temp="pot">C</b>',
    fonte: '70<b data-xss-temp="fonte">C</b>',
    couleur: '65<b data-xss-temp="couleur">C</b>',
    parfum: '60<b data-xss-temp="parfum">C</b>',
    coulage: '55<b data-xss-temp="coulage">C</b>',
  };
  const app = chargerApp(d);

  const fab = app.lire("etapesFabrication(formuleParId('r1'), [{ contenant: 'c1', p: 150, n: 2 }])");
  const titresFab = fab.etapes.map(e => e.titre).join('\n');
  assert.doesNotMatch(titresFab, /<b data-xss-temp=/);
  assert.match(titresFab, /&lt;b data-xss-temp=&quot;pot&quot;&gt;C&lt;\/b&gt;/);
  assert.match(titresFab, /&lt;b data-xss-temp=&quot;fonte&quot;&gt;C&lt;\/b&gt;/);
  assert.match(titresFab, /&lt;b data-xss-temp=&quot;couleur&quot;&gt;C&lt;\/b&gt;/);
  assert.match(titresFab, /&lt;b data-xss-temp=&quot;parfum&quot;&gt;C&lt;\/b&gt;/);
  assert.match(titresFab, /&lt;b data-xss-temp=&quot;coulage&quot;&gt;C&lt;\/b&gt;/);

  const fournee = app.lire("etapesFournee(lotsDe({ formule: 'r1', lignes: [{ contenant: 'c1', n: 2 }], autres: [{ formule: 'r2', lignes: [{ contenant: 'c1', n: 2 }] }] }))");
  const titresFournee = fournee.map(e => e.titre).join('\n');
  assert.doesNotMatch(titresFournee, /<b data-xss-temp=/);
  assert.match(titresFournee, /&lt;b data-xss-temp=&quot;pot&quot;&gt;C&lt;\/b&gt;/);
  assert.match(titresFournee, /&lt;b data-xss-temp=&quot;coulage&quot;&gt;C&lt;\/b&gt;/);
});

test('sécurité : devise et langue sont restreintes à leur liste blanche dans depuisDonnees() et t()', () => {
  const d = donneesV219();
  d.reglages.devise = 'CHF<b data-xss-devise="1"></b>';
  d.reglages.langue = 'xx<img src=x>';
  const app = chargerApp(d);
  assert.equal(app.lire('etat.reglages.devise'), 'CHF');
  assert.equal(app.lire('etat.reglages.langue'), 'fr');
  assert.doesNotMatch(app.lire("t('prixVente')"), /<b data-xss-devise=/);

  // Même si etat.reglages est modifié directement en mémoire, t() reste sûr.
  app.lire("etat.reglages.devise = 'EUR<b data-xss-devise=\"2\"></b>'; etat.reglages.langue = 'bad';");
  assert.equal(app.lire("t('prixVente')"), 'Prix de vente (CHF)');
});

test('sécurité : les identifiants d’entités, photos et années sont échappés dans le HTML rendu', () => {
  const app = chargerApp(donneesV219());
  // Injecte des marqueurs HTML directement dans etat pour tester les vues (défense en profondeur).
  app.lire(`(() => {
    etat.formules[0].id = 'f1" data-xss-id="1';
    etat.formules[0].photos = ['ph1" data-xss-ph="1'];
    etat.contenants[0].id = 'c1" data-xss-cid="1';
    etat.contenants[0].photos = ['ph2" data-xss-cph="1'];
    etat.stock[0].id = 's1" data-xss-sid="1';
    etat.stock[1].id = 's2" data-xss-alert="1';
    etat.produits[0].id = 'p1" data-xss-pid="1';
    etat.mouvements[0].id = 'm1" data-xss-mid="1';
    etat.mouvements[0].date = '2026<b data-xss-yr="1">-01-01';
    etat.ui.formule = etat.formules[0].id;
    etat.ui.lignes = [{ contenant: etat.contenants[0].id, poids: '', n: 2 }];
  })()`);

  app.lire('vueCalcul()');
  let html = app.elements.app.innerHTML;
  assert.doesNotMatch(html, /" data-xss-id="1/);
  assert.doesNotMatch(html, /" data-xss-cid="1/);
  assert.match(html, /f1&quot; data-xss-id=&quot;1/);
  assert.match(html, /c1&quot; data-xss-cid=&quot;1/);

  app.lire('vueFormules()');
  html = app.elements.app.innerHTML;
  assert.doesNotMatch(html, /" data-xss-id="1/);
  assert.doesNotMatch(html, /" data-xss-ph="1/);

  app.lire('vueFiche(etat.formules[0].id)');
  html = app.elements.app.innerHTML;
  assert.doesNotMatch(html, /" data-xss-id="1/);
  assert.doesNotMatch(html, /" data-xss-ph="1/);

  app.lire('vueContenants()');
  html = app.elements.app.innerHTML;
  assert.doesNotMatch(html, /" data-xss-cid="1/);
  assert.doesNotMatch(html, /" data-xss-cph="1/);

  app.lire('vueBougies()');
  html = app.elements.app.innerHTML;
  assert.doesNotMatch(html, /" data-xss-pid="1/);

  app.lire('vueBougie(etat.produits[0].id)');
  html = app.elements.app.innerHTML;
  assert.doesNotMatch(html, /" data-xss-pid="1/);

  app.lire('vueStock()');
  html = app.elements.app.innerHTML;
  assert.doesNotMatch(html, /" data-xss-sid="1/);
  assert.doesNotMatch(html, /" data-xss-alert="1/);

  app.lire('vueRapport()');
  html = app.elements.app.innerHTML;
  assert.doesNotMatch(html, /" data-xss-mid="1/);
  assert.doesNotMatch(html, /<b data-xss-yr="1"/);

  app.lire('preparerVerification({ fournisseur: "Test", date: "2026-12-01", devise: "CHF", total: 10, frais: 0, lignes: [{ description: "Soja", type: "cire", nom: "Soja", quantite: 100, prix: 10 }] }, [], []); vueFacture();');
  html = app.elements.app.innerHTML;
  assert.doesNotMatch(html, /" data-xss-sid="1/);
});

test('sécurité : depuisDonnees() nettoie les clés inattendues, identifiants invalides et photos', () => {
  const app = chargerApp(null);
  const brut = donneesV219();
  brut.cleInconnue = 'malveillant';
  brut.formules[0].id = 'f1" data-xss-id="1';
  brut.formules[0].extra = 'interdit';
  brut.formules[0].photos = ['ok_1', 'bad" id="1', 123];
  brut.contenants[0].id = 'c1" data-xss-cid="1';
  brut.stock[3].contenant = 'c1" data-xss-cid="1';
  brut.stock[0].id = 42;
  brut.reglages.cleSecrete = 'non';

  app.brut = brut;
  const e = app.lire('depuisDonnees(brut)');
  assert.equal('cleInconnue' in e, false);
  assert.equal('extra' in e.formules[0], false);
  assert.equal('cleSecrete' in e.reglages, false);
  assert.match(e.formules[0].id, /^[a-zA-Z0-9_-]+$/);
  assert.match(e.contenants[0].id, /^[a-zA-Z0-9_-]+$/);
  assert.match(e.stock[0].id, /^[a-zA-Z0-9_-]+$/);
  assert.deepEqual([...e.formules[0].photos], ['ok_1']);
  // Les références vers un contenant remappé restent cohérentes.
  assert.equal(e.stock.find(a => a.type === 'pot').contenant, e.contenants[0].id);
});

test('sécurité : importer() ignore les photos non-image ou aux identifiants invalides', async () => {
  const ecrites = [];
  const app = chargerApp(donneesV219());
  app.ecrites = ecrites;
  app.lire('photos = async (_mode, action) => { action({ clear() {}, put(data, id) { ecrites.push([id, data]); } }); }');
  const sauvegarde = donneesV219();
  sauvegarde.photos = {
    photoOk1: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    photoSvg: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    photoHtml: 'data:text/html;base64,PGI+PC9iPg==',
    'bad"id': 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
  };
  const ev = { target: { files: [{ texte: JSON.stringify(sauvegarde) }], value: 'backup.json' } };
  await app.importer(ev);
  // Laisser la promesse async de lecteur.onload se terminer.
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(ecrites.map(x => [...x]), [['photoOk1', 'data:image/jpeg;base64,/9j/4AAQSkZJRg==']]);
});
