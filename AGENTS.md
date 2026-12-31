# AGENTS.md

## Architecture

Bougies is a zero-build static web app (plain HTML, CSS, and JavaScript) hosted on GitHub Pages. Do not add a JavaScript build tool, bundler, or runtime dependency.

## Tests

Run the unit test suite locally with Node.js 20 or newer (matching CI in `.github/workflows/pages.yml`):

```sh
node --test tests/logique.test.js
```

This suite requires no external dependencies and validates calculations, stock management, dates, ideas, data migrations, invoice parsing, and offline service worker cache protection (`sw.js`).

Optional browser end-to-end tests live in `tests/parcours.test.js` and are skipped unless Playwright is installed locally; they are not part of CI.

## GitHub Pages deployment

Deployments to GitHub Pages are gated by `.github/workflows/pages.yml`. Only runtime assets are staged into `_site/` and published:

- `index.html`
- `style.css`
- `app.js`
- `versions.js`
- `facture.js`
- `sw.js`
- `manifest.webmanifest`
- `recettes.chiffre.json`
- `fonts/`
- `icons/`
- `lib/pdfjs/`

Non-runtime files such as `tests/`, `README.md`, `AGENTS.md`, and `.github/` must never be included in `_site/`. If you add a new precached asset to `sw.js`, also update the staging step in `.github/workflows/pages.yml`.
