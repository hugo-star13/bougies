# Bougies

Petite web app pour iPad : formules de bougies artisanales et calcul des quantités (cire, parfums, additifs) selon la taille du contenant et le nombre de bougies.

- Fonctionne hors ligne une fois installée (Safari → Partager → « Sur l'écran d'accueil »).
- Les données restent sur l'appareil et ne sont jamais envoyées ici. Pensez à les sauvegarder depuis l'onglet « Sauvegarde ».
- Lecture des factures (onglet Stock) : le PDF de la facture est lu sur l'appareil, sans IA ni envoi sur internet. Les lignes repérées doivent être vérifiées et validées avant d'entrer dans le stock.
- HTML, CSS et JavaScript simples, sans outil de compilation. Hébergée sur GitHub Pages.

## Versions

La version affichée en bas des Réglages est `V2.<numéro de la PR mergée>` (la refonte de novembre 2026 porte le numéro rond `V2.0` ; avant elle, `V1.<numéro de PR>`). À chaque nouvelle PR, ajouter une entrée en haut de `versions.js` (numéro, date, titre, changements en langage simple) : elle apparaît dans Réglages > « Voir les nouveautés ».

## Tests

Avec Node.js 18 ou plus récent, depuis le dossier du projet : `node --test`.

- `tests/logique.test.js` : calculs, stock, dates, idées, reprise des anciennes données, lecture de facture, mode hors ligne. Aucune dépendance.
- `tests/parcours.test.js` : parcours complets dans un vrai navigateur. Ils ne s'exécutent que si Playwright est installé sur la machine (sinon ils sont ignorés). Playwright n'est pas une dépendance de l'app.

## Crédits

- Polices DM Serif Display et Nunito (licence SIL Open Font License), copiées dans `fonts/` pour fonctionner hors ligne.
- [pdf.js](https://mozilla.github.io/pdf.js/) 3.11.174 (licence Apache 2.0), copié dans `lib/pdfjs/`.
- Icônes [Phosphor](https://phosphoricons.com) (licence MIT).
