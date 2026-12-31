# AGENTS.md

Instructions for contributors and coding agents working on `bougies`.

## Architecture constraints

- **Zero runtime build step**: `index.html`, `versions.js`, `app.js`, `facture.js`, `sw.js`, `style.css`, and `manifest.webmanifest` are served directly on GitHub Pages without transpilation or bundling.
- **No runtime dependencies**: `package.json` is dev-only (`devDependencies` only; never add a `dependencies` field).
- **Vendored and encrypted files**: Never edit, lint, or reformat `lib/` (pdf.js), `fonts/`, `icons/`, or `recettes.chiffre.json`.

## Setup

Install dev tooling (Biome, Husky, `lint-staged`) and activate the pre-commit hook:

```sh
npm install
```

## Verification commands (CI parity)

Run these commands locally before committing or opening a pull request:

- **Full lint and format check (same rules as CI)**:

  ```sh
  npm run check
  ```
- **Exact CI command**:

  ```sh
  npx biome ci .
  ```
- **Lint only**:

  ```sh
  npm run lint
  ```
- **Auto-format files**:

  ```sh
  npm run format
  ```
- **Unit tests (Node.js 18+, zero runtime dependencies)**:

  ```sh
  node --test
  ```

  (or `npm test`)

## Pre-commit hook

Husky runs `lint-staged` on every commit via `.husky/pre-commit`, executing `biome check` strictly on staged `.js`, `.css`, `.json`, and `.webmanifest` files.
