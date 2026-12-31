// Charge l'app (versions.js, app.js, facture.js) dans un faux navigateur minimal, sans dépendance :
// juste assez de document et de localStorage pour appeler ses fonctions depuis les tests.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const RACINE = path.join(__dirname, '..');

function element() {
  const ecouteurs = {};
  return {
    ecouteurs,
    addEventListener: (nom, f) => {
      if (!ecouteurs[nom]) ecouteurs[nom] = [];
      ecouteurs[nom].push(f);
    },
    querySelectorAll: () => [],
    querySelector: () => null,
    focus() {},
    remove() {},
    classList: { toggle() {}, add() {}, remove() {} },
    style: {},
    dataset: {},
    setAttribute() {},
    removeAttribute() {},
    appendChild() {},
    innerHTML: '',
    textContent: '',
    value: '',
  };
}

function chargerApp(donnees, autres = {}) {
  const stockage = new Map(donnees ? [['bougies-donnees-v1', JSON.stringify(donnees)]] : []);
  const elements = {};
  const ctx = {
    console,
    structuredClone,
    setTimeout,
    clearTimeout,
    URL,
    TextEncoder,
    TextDecoder,
    Intl,
    Date,
    Promise,
    document: {
      getElementById: (id) => (elements[id] = elements[id] || element()),
      querySelectorAll: () => [],
      querySelector: () => null,
      addEventListener() {},
      createElement: element,
      documentElement: {},
      head: element(),
      body: element(),
    },
    localStorage: {
      getItem: (k) => stockage.get(k) ?? null,
      setItem: (k, v) => stockage.set(k, String(v)),
      removeItem: (k) => stockage.delete(k),
    },
    navigator: { language: 'fr-CH' },
    location: { hash: '#/calcul' },
    history: { replaceState() {} },
    scrollTo() {},
    addEventListener() {},
    confirm: () => true,
    prompt: () => null,
    fetch: () => Promise.reject(new Error('hors ligne')),
    // Lit le texte d'un faux fichier { texte }.
    FileReader: class {
      readAsText(f) {
        this.result = f.texte;
        this.onload();
      }
    },
    ...autres,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['versions.js', 'app.js', 'facture.js']) {
    vm.runInContext(fs.readFileSync(path.join(RACINE, f), 'utf8'), ctx, { filename: f });
  }
  // Les const et let de l'app ne sont visibles que depuis un script du même contexte.
  ctx.lire = (expr) => vm.runInContext(expr, ctx);
  ctx.stockage = stockage;
  ctx.elements = elements;
  // Simule un toucher sur un bouton data-action de l'app.
  ctx.toucher = (action, dataset = {}) => {
    const bouton = { dataset: { action, ...dataset } };
    (elements.app.ecouteurs.click || []).forEach((f) => {
      f({ target: { closest: () => bouton } });
    });
  };
  return ctx;
}

// Données comme en V2.19 : une recette en couches, deux pots, du stock, une vente.
function donneesV219() {
  return {
    version: 2,
    formules: [
      {
        id: 'r1',
        nom: 'Raspberry Latte',
        cire: 'Soja',
        dosage: 8,
        favori: true,
        parfums: [
          { nom: 'Framboise', pct: 50 },
          { nom: 'Café', pct: 35 },
          { nom: 'Vanille', pct: 15 },
        ],
        couches: [
          { nom: 'Beige', pct: 40 },
          { nom: 'Rouge', pct: 60 },
        ],
        colorants: [],
        design: '',
        prochaineFois: 'Plus de rouge',
        notes: '',
      },
      {
        id: 'r2',
        nom: 'Jam Candle',
        cire: 'Soja',
        dosage: 8,
        favori: false,
        parfums: [
          { nom: 'Fraise', pct: 80 },
          { nom: 'Vanille', pct: 20 },
        ],
        couches: [],
        colorants: [],
        design: '',
        prochaineFois: '',
        notes: '',
      },
    ],
    contenants: [
      {
        id: 'c1',
        nom: 'Pot standard',
        genre: 'pot',
        poids: 150,
        volume: '',
        meche: 'CD 8',
        notes: '',
        photos: [],
      },
      {
        id: 'c2',
        nom: 'Pot 200 ml',
        genre: 'pot',
        poids: 200,
        volume: 230,
        meche: '',
        notes: '',
        photos: [],
      },
    ],
    stock: [
      {
        id: 's1',
        type: 'cire',
        nom: 'Soja',
        quantite: 5000,
        seuil: 1000,
        notes: '',
        achats: [{ date: '2026-11-02', quantite: 5000, prix: 38.5 }],
      },
      {
        id: 's2',
        type: 'parfum',
        nom: 'Vanille',
        quantite: 20,
        seuil: 100,
        notes: '',
        achats: [{ date: '2026-11-02', quantite: 100, prix: 12.9 }],
      },
      {
        id: 's3',
        type: 'parfum',
        nom: 'Framboise',
        quantite: 300,
        seuil: 100,
        notes: '',
        achats: [{ date: '2026-11-02', quantite: 100, prix: 12.9 }],
      },
      {
        id: 's4',
        type: 'pot',
        nom: 'Pot standard',
        contenant: 'c1',
        quantite: 24,
        seuil: 6,
        notes: '',
        achats: [{ date: '2026-11-03', quantite: 24, prix: 29 }],
      },
    ],
    produits: [
      {
        id: 'p1',
        formule: 'r1',
        contenant: 'c1',
        nom: 'Raspberry Latte · Pot standard',
        quantite: 6,
        prixVente: '',
        entrees: [{ date: '2026-11-20', n: 6, cout: 25, complet: false }],
        ventes: [{ date: '2026-12-05', n: 2, prix: 48, mode: 'twint' }],
      },
    ],
    mouvements: [
      {
        id: 'm1',
        date: '2026-12-05',
        sens: 'sortie',
        libelle: 'Stand',
        montant: 60,
        mode: 'especes',
      },
    ],
    taux: {},
    derniereSauvegarde: '2026-12-20T10:00:00.000Z',
    reglages: {
      langue: 'fr',
      dosageDefaut: 8,
      densite: 0.9,
      densiteParfum: 1,
      devise: 'CHF',
      temperatures: { pot: '35-40', fonte: '70', couleur: '65', parfum: '60-65', coulage: '55-60' },
    },
    ui: {
      formule: 'r1',
      lignes: [
        { contenant: 'c1', poids: '', n: 6 },
        { contenant: 'c2', poids: '', n: 4 },
      ],
      autres: [],
    },
  };
}

module.exports = { chargerApp, donneesV219, RACINE };
