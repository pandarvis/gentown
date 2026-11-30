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
Souris : clic gauche pour tourner, molette pour zoomer, clic droit pour se déplacer
(voir « Se promener dans la ville » plus bas).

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
- Chaque côté mesure de 100 m à 6 km : au-delà, le cadre s'arrête et un message le signale
  (limites réglées dans `ZONE_LIMITS`, `src/geo/zone.ts`).
- Au-delà de 3 km de côté, la carte prévient que le premier chargement sera plus long
  (environ 1 minute, parfois 2 ou 3 quand le serveur OpenStreetMap est très demandé).
  Ensuite, grâce au cache local, la zone s'ouvre en quelques secondes. Mesures à Albi
  de 3 à 6 km : `src/data/zone/README.md`.
- « Valider la zone » enregistre la zone et ferme la carte ; « Modifier la zone », en bas à
  gauche, la rouvre. Choisir une autre commune efface la zone.

Fonds de carte (bouton en haut à droite), gratuits et sans clé : Plan IGN et photos aériennes
de la Géoplateforme de l'IGN (<https://data.geopf.fr/wmts>), ou OpenStreetMap.

### Chargement des données de la zone

Dès qu'une zone est validée, gentown charge en parallèle ses trois sources de données,
gratuites et sans clé : bâtiments (BD TOPO de l'IGN), routes, eau et végétation
(OpenStreetMap, API Overpass) et relief (RGE ALTI de l'IGN). Un panneau, en haut à droite,
montre l'avancement de chaque source (« Bâtiments… 2 105 trouvés », « Relief… terminé »)
et le temps écoulé (« Depuis 25 s »). Pour une grande zone dont la requête OpenStreetMap est
trop lourde, la zone est demandée en plusieurs parties (« Routes, eau et végétation… partie 2
sur 4 »).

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
Le panneau affiche « Construction de la ville… » puis le nombre de triangles. Une autre zone ou une autre
commune remplace la ville (la mémoire de la précédente est libérée). Si une source manque,
la ville s'affiche sans elle (sans relief : sur un sol plat), et le panneau le signale.

Les monuments connus sont remplacés par un modèle low poly détaillé, posé sur leur emprise
réelle : à Albi, la cathédrale Sainte-Cécile, avec son clocher-donjon de 78 m, son chevet
arrondi et ses contreforts (`src/scene/monuments/README.md`).

Détails, réglages et mesures : `src/scene/city/README.md`.

### Se promener dans la ville

Deux façons de se déplacer, avec les boutons en bas au centre de la vue :

- **Vue du ciel** : glisser avec le clic gauche pour tourner, avec le clic droit (ou Maj +
  clic gauche) pour déplacer la ville, molette pour zoomer vers le point visé ; au clavier,
  flèches ou Z Q S D (W A S D en QWERTY). On ne passe pas sous le sol et on ne sort pas de
  la zone. « Recentrer » revient à la vue d'ensemble ; la flèche rouge montre le nord (un
  clic dessus : regarder vers le nord).
- **Vue piéton** : double-cliquez sur le sol (ou « Vue piéton » : centre de l'écran) pour
  vous y poser, les yeux à 1,6 m. Flèches ↑ ↓ ou Z S pour marcher (1,4 m/s ; Maj ou
  « Plus vite » : 6 m/s), Q D pour un pas de côté, flèches ← → ou glisser la souris pour
  regarder. On longe les murs sans les traverser, on marche sur les ponts (le Pont-Vieux
  d'Albi compris) mais pas dans l'eau. Échap ou « Vue du ciel » pour remonter.

Le passage d'une vue à l'autre est une courte animation, immédiate si le système demande
de réduire les animations. L'aide des commandes s'affiche au-dessus des boutons (« ? » pour
la montrer ou la masquer). Détails : `src/scene/navigation/README.md`.

« Bâtiments : Simple / Détaillé », dans le même panneau, choisit le niveau de détail des
bâtiments : Simple (murs et toits plats, le plus léger) ou Détaillé (toits à deux pans, en
croupe ou composés d'après les altitudes du toit de l'IGN, acrotères sur les toits plats).
La ville est reconstruite sur place, sans recharger les données ; le choix est retenu d'une
visite à l'autre. Détails : `src/scene/buildings/README.md`.

### Cadrer la vue à fabriquer

« Cadrer la vue », dans la barre du bas, affiche par-dessus la ville le cadre exact de la
pièce (hors du cadre assombri) ; on continue de se déplacer (ciel ou piéton) pour ajuster
la vue à travers lui. Le panneau de gauche règle :

- le **format** : A4 ou A3 en portrait ou en paysage, carré (30 × 30 cm), ou les
  dimensions de la pièce en centimètres ;
- la **projection** : perspective (la vue telle qu'on la voit) ou orthographique (sans point
  de fuite, comme une maquette), sans perdre le point de vue ;
- le rappel de l'**échelle** au centre de la vue (« 1 cm ≈ 17 m (1:1 700) »).

« Valider le cadrage » enregistre la vue à exporter dans `appState.exportFrame` (caméra,
projection, format physique, zone, date). « Enregistrer cette vue » la garde sous un nom
(navigateur, par zone) pour y revenir plus tard. Détails et contrat de l'export :
`src/scene/exportFrame/README.md`.

### Exporter en SVG

Une fois le cadrage validé, **« Exporter en SVG »** (même panneau) produit le fichier
`gentown-<commune>-<date>-<format>.svg` : la vue cadrée, en millimètres au format de la
pièce, **une forme fermée par partie visible** (les parties cachées sont retirées : rien ne
se recouvre), rangée par catégorie (`maison`, `immeuble`, `monument`, `route`, `eau`,
`vegetation`, `relief`) avec son sous-type (`mur`, `toit`, `ouverture`, `pont`…), sans
couleur imposée (contours noirs fins). Options : « Facettes empilées » (facettes entières,
de l'arrière vers l'avant), « Aperçu en couleurs ». Le calcul (quelques secondes en
Détaillé) affiche sa progression et peut être annulé. Format du fichier, méthode et
mesures : `src/scene/export/README.md` ; exemple réel : `docs/exemples/`.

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
  (`ground/`), monuments détaillés (`monuments/`), leur assemblage en ville (`city/`) et
  la navigation, vue du ciel et vue piéton (`navigation/`), le cadrage de la vue à exporter
  (`exportFrame/`) et l'export SVG de la vue cadrée (`export/` : facettes, parties cachées,
  fichier).
- `src/geo/` : géographie (géocodage, coordonnées, choix de la zone).
- `src/data/` : données de la zone : bâtiments (`buildings/`), OpenStreetMap (`osm/`),
  relief (`terrain/`), et leur chargement commun avec cache et progression (`zone/`).
- `src/ui/` : interface (styles, messages, recherche de commune, carte 2D du choix de la zone).
- `src/state.ts` : état de l'application (commune choisie, zone validée, données de la zone
  et avancement de leur chargement, navigation, cadrage), observable par abonnement.
- `src/main.ts` : point d'entrée de la page.

Les tests sont à côté du code, en `*.test.ts`.
