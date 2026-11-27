# gentown

gentown est une application web locale, ouverte dans le navigateur, pour l'ébénisterie.
On tape un nom de ville, on choisit une zone, et gentown génère la ville en 3D low poly
(three.js) à partir des données IGN et OpenStreetMap, puis exporte une vue en SVG catégorisé.

## Prérequis

- [Node.js](https://nodejs.org/) en version LTS (22 ou plus récente), avec npm.
- Aucune clé d'API, aucun service payant.

## Lancer l'application

```sh
npm install
npm run dev
```

Le navigateur s'ouvre sur la page (sinon : <http://localhost:5173>).
Souris : clic gauche pour tourner, molette pour zoomer, clic droit pour se déplacer.

En haut à gauche, tapez au moins deux lettres du nom d'une commune (par exemple « alb ») :
les communes proposées s'affichent avec leur département, leur code postal et leur population,
pour distinguer les homonymes. Flèches haut/bas pour parcourir, Entrée pour choisir,
Échap pour fermer ; ou cliquez sur une commune. La recherche utilise l'API Découpage
administratif (<https://geo.api.gouv.fr>), gratuite et sans clé : il faut une connexion Internet.

## Tester et construire

```sh
npm test          # tests unitaires (Vitest), sans navigateur ni GPU
npm run build     # vérification des types (tsc) puis build de production dans dist/
npm run preview   # sert le build de production en local
```

Mayhem vérifie chaque travail avec `npm ci`, `npm test` et `npm run build` (voir `mayhem.toml`).

## Organisation du code

- `src/scene/` : rendu 3D (scène, caméra, vue three.js).
- `src/geo/` : géographie (géocodage, coordonnées, données IGN et OSM).
- `src/ui/` : interface (styles, messages, recherche de commune).
- `src/state.ts` : état de l'application (commune choisie), observable par abonnement.
- `src/main.ts` : point d'entrée de la page.

Les tests sont à côté du code, en `*.test.ts`.
