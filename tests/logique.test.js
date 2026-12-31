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
  const donnees = new Map(Object.entries(initial));
  const stats = { readonly: 0, readwrite: 0, echouerProchain: false };
  const db = {
    transaction(_store, mode) {
      stats[mode] = (stats[mode] || 0) + 1;
      const tx = { oncomplete: null, onerror: null, error: null };
      const terminer = () => queueMicrotask(() => {
        if (stats.echouerProchain) {
          stats.echouerProchain = false;
          tx.error = new Error('erreur idb');
          tx.onerror?.();
        } else {
          tx.oncomplete?.();
        }
      });
      return {
        set oncomplete(f) { tx.oncomplete = f; },
        set onerror(f) { tx.onerror = f; },
        get error() { return tx.error; },
        objectStore() {
          terminer();
          return {
            get(id) { return { result: donnees.get(id) }; },
            put(val, id) { donnees.set(id, val); return {}; },
            delete(id) { donnees.delete(id); return {}; },
            clear() { donnees.clear(); return {}; },
          };
        },
      };
    },
  };
  const indexedDB = {
    open() {
      const req = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };
  return { indexedDB, donnees, stats };
}

test('photos : lirePhoto met en cache, ecrirePhoto met à jour, effacerPhotos invalide et les erreurs réessaient', async () => {
  const idb = fauxIndexedDB({ p1: 'data:image/jpeg;base64,AAA', p2: 'data:image/jpeg;base64,CCC' });
  const app = chargerApp(donneesV219(), { indexedDB: idb.indexedDB });

  assert.equal(await app.lire("lirePhoto('p1')"), 'data:image/jpeg;base64,AAA');
  assert.equal(idb.stats.readonly, 1);
  // Deuxième lecture : servie depuis le cache mémoire, sans transaction IndexedDB.
  assert.equal(await app.lire("lirePhoto('p1')"), 'data:image/jpeg;base64,AAA');
  assert.equal(idb.stats.readonly, 1);

  // Identifiant absent : mis en cache comme null.
  assert.equal(await app.lire("lirePhoto('absent')"), null);
  assert.equal(idb.stats.readonly, 2);
  assert.equal(await app.lire("lirePhoto('absent')"), null);
  assert.equal(idb.stats.readonly, 2);

  // Une erreur transitoire n'est pas mise en cache et peut être retentée.
  idb.stats.echouerProchain = true;
  await assert.rejects(() => app.lire("lirePhoto('p2')"), /erreur idb/);
  assert.equal(idb.stats.readonly, 3);
  assert.equal(await app.lire("lirePhoto('p2')"), 'data:image/jpeg;base64,CCC');
  assert.equal(idb.stats.readonly, 4);

  // ecrirePhoto met à jour le cache immédiatement.
  await app.lire("ecrirePhoto('p1', 'data:image/jpeg;base64,BBB')");
  assert.equal(await app.lire("lirePhoto('p1')"), 'data:image/jpeg;base64,BBB');
  assert.equal(idb.stats.readonly, 4);

  // effacerPhotos invalide le cache et supprime de la base.
  await app.lire("effacerPhotos(['p1'])");
  assert.equal(await app.lire("lirePhoto('p1')"), null);
  assert.equal(idb.stats.readonly, 5);
});

test('afficherPhotos : cible le conteneur fourni et ignore les images détachées', async () => {
  const idb = fauxIndexedDB({ p1: 'data:image/jpeg;base64,AAA', p2: 'data:image/jpeg;base64,BBB' });
  const app = chargerApp(donneesV219(), { indexedDB: idb.indexedDB });

  const imgConnectee = { dataset: { photo: 'p1' }, isConnected: true, src: '' };
  const imgDetachee = { dataset: { photo: 'p2' }, isConnected: true, src: '' };
  const imgHorsConteneur = { dataset: { photo: 'p1' }, isConnected: true, src: '' };
  app.elements.app.querySelectorAll = () => [imgHorsConteneur];
  const conteneur = { querySelectorAll: () => [imgConnectee, imgDetachee] };

  app.afficherPhotos(conteneur);
  // Simule une saisie rapide qui détache l'image avant la fin de la lecture asynchrone.
  imgDetachee.isConnected = false;
  await new Promise(ok => setTimeout(ok, 0));

  assert.equal(imgConnectee.src, 'data:image/jpeg;base64,AAA');
  assert.equal(imgDetachee.src, '');
  assert.equal(imgHorsConteneur.src, '');
});

test('vueFormules : la recherche met à jour #liste-formules sans reconstruire #recherche ni retrier', async () => {
  const d = donneesV219();
  d.formules[0].photos = ['p1'];
  d.formules[1].photos = ['p2'];
  const idb = fauxIndexedDB({ p1: 'data:image/jpeg;base64,AAA', p2: 'data:image/jpeg;base64,BBB' });
  const app = chargerApp(d, { indexedDB: idb.indexedDB });

  let rewritesApp = 0;
  let htmlApp = '';
  Object.defineProperty(app.elements.app, 'innerHTML', {
    get() { return htmlApp; },
    set(v) { rewritesApp++; htmlApp = v; },
    configurable: true,
  });

  // Pré-remplit le cache comme après le premier affichage des vignettes.
  await app.lire("lirePhoto('p1')");
  await app.lire("lirePhoto('p2')");
  const lecturesInitiales = idb.stats.readonly;

  let appelsTri = 0;
  const trierOriginal = app.formulesTriees;
  app.formulesTriees = () => { appelsTri++; return trierOriginal(); };

  app.vueFormules();
  const champ = app.elements.recherche;
  const zoneListe = app.elements['liste-formules'];
  let focusAppels = 0;
  champ.focus = () => { focusAppels++; };

  assert.equal(rewritesApp, 1);
  assert.equal(appelsTri, 1);
  assert.match(zoneListe.innerHTML, /Raspberry Latte/);
  assert.match(zoneListe.innerHTML, /Jam Candle/);

  // Simule une recherche lettre par lettre.
  for (const saisie of ['J', 'Ja', 'Jam']) {
    champ.value = saisie;
    (champ.ecouteurs.input || []).forEach(f => f());
  }

  assert.equal(rewritesApp, 1);
  assert.equal(appelsTri, 1);
  assert.equal(focusAppels, 0);
  assert.equal(app.document.getElementById('recherche'), champ);
  assert.equal(idb.stats.readonly, lecturesInitiales);
  assert.match(zoneListe.innerHTML, /Jam Candle/);
  assert.doesNotMatch(zoneListe.innerHTML, /Raspberry Latte/);

  // Basculer un favori pendant une recherche retrie la liste et conserve le filtre actif.
  app.toucher('favori', { id: 'r2' });
  assert.equal(appelsTri, 2);
  assert.equal(app.lire("formuleParId('r2').favori"), true);
  assert.match(zoneListe.innerHTML, /Jam Candle/);
  assert.doesNotMatch(zoneListe.innerHTML, /Raspberry Latte/);
});

