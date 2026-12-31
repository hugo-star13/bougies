# AGENTS.md

## Project Overview

`bougies` is a zero-build static web application (plain HTML, CSS, and JavaScript) hosted on GitHub Pages.

- **No runtime or build dependencies in the repository**: Do not add `package.json`, `package-lock.json`, or a `node_modules/` directory to the tracked repository.
- **Node.js requirement**: Node.js 18+ (CI runs on Node.js 22).

## Local Verification Commands

These commands match the checks run in `.github/workflows/ci.yml`.

### 1. JavaScript syntax check

```bash
for file in app.js facture.js sw.js versions.js tests/*.js; do
  node --check "$file"
done
```

### 2. Unit tests (no dependencies)

```bash
node --test tests/logique.test.js
```

### 3. Full local test suite

```bash
node --test
```

When `CI` is unset and Playwright is not installed locally, `tests/parcours.test.js` skips its 5 browser tests cleanly while `tests/logique.test.js` runs all 11 unit tests.

### 4. Playwright E2E browser tests

Install Playwright outside the repository tree so the working tree stays clean, then run the browser test suite with `NODE_PATH` and `CI=true` (setting `CI=true` causes `tests/parcours.test.js` to fail instead of skipping if Playwright cannot be loaded):

```bash
mkdir -p /tmp/playwright
npm install --prefix /tmp/playwright --no-save playwright@1.65.2
/tmp/playwright/node_modules/.bin/playwright install chromium
NODE_PATH=/tmp/playwright/node_modules CI=true node --test tests/parcours.test.js
```

On Linux environments without browser OS libraries pre-installed, also run:

```bash
/tmp/playwright/node_modules/.bin/playwright install-deps chromium
```

## Release Notes Convention (`versions.js`)

Per `README.md`, the version displayed at the bottom of *Réglages* follows `V2.<PR number>`. For each user-facing PR, add a new entry at the top of `versions.js` (version number, date, title, and plain-French description of changes) so it appears in *Réglages > « Voir les nouveautés »*.
