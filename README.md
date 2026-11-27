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

### Choisir la zone à modéliser

Dès qu'une commune est choisie, une carte s'ouvre sur elle, avec son contour en pointillés bleus
et une zone proposée de 1 km × 1 km au centre (cadre orange).

- Faites glisser le cadre (ou la croix du milieu) pour le déplacer.
- Tirez sur un coin pour changer sa taille.
- « Tracer une autre zone », puis faites glisser sur la carte, pour en tracer une nouvelle
  (Échap pour annuler).
- La largeur, la hauteur et la surface réelles s'affichent en direct, en mètres.
- Chaque côté mesure de 100 m à 3 km : au-delà, le cadre s'arrête et un message le signale
  (limites réglées dans `ZONE_LIMITS`, `src/geo/zone.ts`).
- « Valider la zone » enregistre la zone et ferme la carte ; « Modifier la zone », en bas à
  gauche, la rouvre. Choisir une autre commune efface la zone.

Fonds de carte (bouton en haut à droite), gratuits et sans clé : Plan IGN et photos aériennes
de la Géoplateforme de l'IGN (<https://data.geopf.fr/wmts>), ou OpenStreetMap.

### Chargement des données de la zone

Dès qu'une zone est validée, gentown charge en parallèle ses trois sources de données,
gratuites et sans clé : bâtiments (BD TOPO de l'IGN), routes, eau et végétation
(OpenStreetMap, API Overpass) et relief (RGE ALTI de l'IGN). Un panneau, en haut à droite,
montre l'avancement de chaque source (« Bâtiments… 2 105 trouvés », « Relief… terminé »).

- Si une source échoue, les autres restent utilisables : le panneau affiche le message
  d'erreur et un bouton « Réessayer » qui relance seulement cette source.
- Les données sont gardées 30 jours dans le cache local du navigateur (IndexedDB) :
  revalider une zone déjà vue est instantané, sans rien demander aux services.
  « Recharger les données » ignore le cache et redemande tout.
- Les sources des données (IGN, OpenStreetMap) sont rappelées en bas à droite de la vue.
- Choisir une autre zone ou une autre commune annule le chargement en cours.

Détails et mesures : `src/data/zone/README.md`.

### La ville en 3D

Dès que les données sont là, la ville apparaît en 3D low poly dans la vue, cadrée en vue
plongeante (nord en haut) : relief, bâtiments (maisons en bois clair, immeubles en chêne,
monuments couleur brique), routes, eau et végétation, avec le soleil et ses ombres.
Le panneau affiche « Construction de la ville… » puis le nombre de triangles. Clic gauche
pour tourner, molette pour zoomer, clic droit pour se déplacer. Une autre zone ou une autre
commune remplace la ville (la mémoire de la précédente est libérée). Si une source manque,
la ville s'affiche sans elle (sans relief : sur un sol plat), et le panneau le signale.

Les monuments connus sont remplacés par un modèle low poly détaillé, posé sur leur emprise
réelle : à Albi, la cathédrale Sainte-Cécile, avec son clocher-donjon de 78 m, son chevet
arrondi et ses contreforts (`src/scene/monuments/README.md`).

Détails, réglages et mesures : `src/scene/city/README.md`.

## Tester et construire

```sh
npm test          # tests unitaires (Vitest), sans navigateur ni GPU
npm run build     # vérification des types (tsc) puis build de production dans dist/
npm run preview   # sert le build de production en local
```

Mayhem vérifie chaque travail avec `npm ci`, `npm test` et `npm run build` (voir `mayhem.toml`).

## Organisation du code

- `src/scene/` : rendu 3D : vue three.js, caméra et cadrage, palette des couleurs
  (`palette.ts`), terrain (`terrain/`), bâtiments (`buildings/`), routes, eau et végétation
  (`ground/`), monuments détaillés (`monuments/`), et leur assemblage en ville (`city/`).
- `src/geo/` : géographie (géocodage, coordonnées, choix de la zone).
- `src/data/` : données de la zone : bâtiments (`buildings/`), OpenStreetMap (`osm/`),
  relief (`terrain/`), et leur chargement commun avec cache et progression (`zone/`).
- `src/ui/` : interface (styles, messages, recherche de commune, carte 2D du choix de la zone).
- `src/state.ts` : état de l'application (commune choisie, zone validée, données de la zone
  et avancement de leur chargement), observable par abonnement.
- `src/main.ts` : point d'entrée de la page.

Les tests sont à côté du code, en `*.test.ts`.
