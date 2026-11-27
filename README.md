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
- `src/ui/` : interface (styles, messages).
- `src/main.ts` : point d'entrée de la page.

Les tests sont à côté du code, en `*.test.ts`.
