// Parcours complets dans un vrai navigateur (Chromium piloté par Playwright).
// Ignorés si Playwright n'est pas installé : ce n'est pas une dépendance de l'app.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { donneesV219, RACINE } = require('./outils');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { /* pas installé */ }
const options = { skip: !playwright && 'Playwright non installé' };

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let serveur, adresse, navigateur;

test.before(async () => {
  if (!playwright) return;
  serveur = http.createServer((req, rep) => {
    const fichier = path.join(RACINE, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
    if (!fichier.startsWith(RACINE) || !fs.existsSync(fichier)) { rep.writeHead(404); return rep.end(); }
    rep.writeHead(200, { 'Content-Type': TYPES[path.extname(fichier)] || 'application/octet-stream' });
    fs.createReadStream(fichier).pipe(rep);
  });
  await new Promise(ok => serveur.listen(0, ok));
  adresse = `http://localhost:${serveur.address().port}/`;
  navigateur = await playwright.chromium.launch();
});
test.after(async () => { await navigateur?.close(); serveur?.close(); });

async function ouvrir(donnees, viewport = { width: 1180, height: 820 }) {
  const ctx = await navigateur.newContext({ viewport, serviceWorkers: 'block', locale: 'fr-CH' });
  const page = await ctx.newPage();
  const erreurs = [];
  page.on('pageerror', e => erreurs.push(e.message));
  await page.addInitScript(d => { if (!sessionStorage.getItem('pret')) { localStorage.setItem('bougies-donnees-v1', JSON.stringify(d)); sessionStorage.setItem('pret', '1'); } }, donnees);
  await page.goto(adresse + '#/calcul');
  page.erreurs = erreurs;
  return page;
}
const etat = page => page.evaluate(() => JSON.parse(localStorage.getItem('bougies-donnees-v1')));

test('Lancer la fabrication est visible sans défiler (iPad paysage et portrait)', options, async () => {
  for (const viewport of [{ width: 1180, height: 820 }, { width: 820, height: 1180 }]) {
    const page = await ouvrir(donneesV219(), viewport);
    const bouton = page.locator('[data-action="fabriquer"]').first();
    const boite = await bouton.boundingBox();
    // Barre d'onglets en bas en portrait (70 px).
    assert.ok(boite.y + boite.height <= viewport.height - 70, `bouton à ${Math.round(boite.y)} px pour un écran de ${viewport.height}`);
    await page.context().close();
  }
});

test('parcours complet : calculer, fabriquer, terminer, vendre, voir le Rapport (données V2.19)', options, async () => {
  const page = await ouvrir(donneesV219());
  await page.click('[data-action="fabriquer"]');
  await page.waitForURL(/#\/fabrication/);
  const cases = page.locator('[data-etape]');
  for (let i = 0; i < await cases.count(); i++) await cases.nth(i).check();
  await page.fill('#notes-fournee', 'Belle couleur');
  await page.click('[data-action="terminer-fabrication"]');
  await page.waitForURL(/#\/formule\/r1$/);
  let e = await etat(page);
  assert.equal(e.produits.find(p => p.formule === 'r1' && p.contenant === 'c1').quantite, 12);
  assert.equal(e.stock.find(a => a.id === 's4').quantite, 18);
  assert.match(e.formules[0].notes, /Belle couleur/);

  await page.goto(adresse + '#/bougies');
  await page.click('[data-action="vendre"]:not([disabled])');
  // Prix vide : refusé, rien n'est enregistré.
  await page.click('[data-v="valider"]');
  assert.equal((await etat(page)).produits[0].ventes.length, 1);
  assert.match(await page.textContent('#toast'), /prix/);
  await page.fill('#v-prix', '24');
  await page.click('[data-v="plus"]');
  await page.click('[data-v="valider"]');
  e = await etat(page);
  const vente = e.produits[0].ventes.at(-1);
  assert.equal(vente.n, 2);
  assert.equal(vente.prix, 48);

  await page.goto(adresse + '#/rapport');
  assert.match(await page.textContent('.tuiles'), /96\.00/);
  assert.deepEqual(page.erreurs, []);
  await page.context().close();
});

test('quitter une recette modifiée demande confirmation, et « Annuler » garde la saisie', options, async () => {
  const page = await ouvrir(donneesV219());
  await page.goto(adresse + '#/formule/r1/modifier');
  // Sans changement : on sort sans question.
  let questions = 0;
  page.on('dialog', d => { questions++; d.dismiss(); });
  await page.click('nav.principal [data-tab="calcul"]');
  await page.waitForURL(/#\/calcul/);
  assert.equal(questions, 0);
  await page.goto(adresse + '#/formule/r1/modifier');
  await page.fill('#f-dosage', '9');
  await page.click('nav.principal [data-tab="calcul"]');
  await page.waitForTimeout(100);
  assert.equal(questions, 1);
  assert.match(page.url(), /modifier$/);
  assert.equal(await page.inputValue('#f-dosage'), '9');
  await page.context().close();
});

test('fournée : « stock insuffisant » visible sur le coût replié quand deux recettes partagent la vanille', options, async () => {
  const d = donneesV219();
  d.ui.lignes = [{ contenant: 'c1', poids: '', n: 6 }];
  d.ui.autres = [{ formule: 'r2', lignes: [{ contenant: 'c1', poids: '', n: 6 }] }];
  const page = await ouvrir(d);
  assert.match(await page.textContent('#resultat details.repli:last-of-type summary'), /stock insuffisant/);
  await page.context().close();
});

test('cases de fabrication et pastilles « À racheter » d’au moins 44 px', options, async () => {
  const d = donneesV219();
  d.ui.fabrication = { formule: 'r1', lignes: d.ui.lignes, autres: [], coches: [], notes: '', notesLots: {} };
  const page = await ouvrir(d);
  await page.goto(adresse + '#/fabrication');
  for (const b of await page.locator('label.coche').all()) assert.ok((await b.boundingBox()).height >= 44);
  await page.goto(adresse + '#/stock');
  for (const b of await page.locator('.puce').all()) assert.ok((await b.boundingBox()).height >= 44);
  await page.context().close();
});

test('CSP : bloque les scripts inline et les requêtes fetch vers une origine non autorisée', options, async () => {
  const autreServeur = http.createServer((req, rep) => {
    rep.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    rep.end('ok');
  });
  await new Promise(ok => autreServeur.listen(0, '127.0.0.1', ok));
  const autreOrigine = `http://127.0.0.1:${autreServeur.address().port}/probe`;

  const page = await ouvrir(donneesV219());
  try {
    const resultat = await page.evaluate(async url => {
      const violations = [];
      document.addEventListener('securitypolicyviolation', ev => violations.push(ev.effectiveDirective));

      const s = document.createElement('script');
      s.textContent = "window.__csp_probe_marker = 'INERT_CSP_PROBE';";
      document.body.appendChild(s);

      let fetchBloque = false;
      try {
        await fetch(url);
      } catch (e) {
        fetchBloque = true;
      }

      // Laisse le temps aux événements securitypolicyviolation d'être distribués.
      await new Promise(r => setTimeout(r, 50));
      return { marker: window.__csp_probe_marker, fetchBloque, violations };
    }, autreOrigine);

    assert.equal(resultat.marker, undefined);
    assert.equal(resultat.fetchBloque, true);
    assert.ok(resultat.violations.length > 0, 'au moins une violation CSP attendue');
    assert.ok(resultat.violations.some(d => d.startsWith('script-src')), `violation script-src manquante : ${resultat.violations}`);
    assert.ok(resultat.violations.some(d => d === 'connect-src'), `violation connect-src manquante : ${resultat.violations}`);
    assert.deepEqual(page.erreurs, []);
  } finally {
    await page.context().close();
    autreServeur.close();
  }
});
