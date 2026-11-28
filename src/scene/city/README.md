# src/scene/city

La ville 3D low poly d'une zone : terrain (`src/scene/terrain/`), bâtiments
(`src/scene/buildings/`), routes, eau et végétation (`src/scene/ground/`) assemblés dans
un seul groupe, aux couleurs de la palette commune (`src/scene/palette.ts`).

```ts
import { buildCity } from './scene/city';

const city = buildCity(appState.get().zoneData!); // THREE.Group « ville »
city.userData.stats;   // triangles au total et par catégorie
city.userData.extent;  // boîte englobante dans la scène (cadrage de la caméra)
city.userData.plan;    // ce qui a été construit, ce qui manque (notes en français)
city.userData.walk;    // sol de la vue piéton : relief, emprises, eau, tabliers (src/scene/navigation/)
viewer.showCity(city, city.userData.extent);
```

Fonctions pures : ni DOM ni WebGL, elles tournent dans Node (tests).

## Dans l'application

`bindCityView({ store: appState, display: viewer })` (appelé dans `src/main.ts`) :

- à chaque nouveau `zoneData`, construit la ville **couche par couche** (`buildCityAsync`),
  en rendant la main au navigateur entre deux couches : le panneau de chargement affiche
  « Construction de la ville… relief (1 sur 3) », puis « bâtiments », puis « routes, eau et
  végétation », puis « Ville construite : 71 274 triangles en 0,1 s » ;
- l'affiche dans la vue (`viewer.showCity`) : le sol de démonstration et la grille sont
  retirés, la ville précédente est retirée et sa mémoire libérée, le soleil et la caméra
  sont réglés sur l'emprise de la ville ;
- quand `zoneData` repasse à `null` (autre zone, autre commune), retire la ville et libère
  sa mémoire (`dispose` des géométries et matériaux, `src/scene/dispose.ts`) ;
- une construction dépassée (zone changée entre-temps) est annulée et libérée ;
- construit au niveau de détail de `appState.buildingDetail` (bascule « Bâtiments :
  Simple / Détaillé » du panneau de navigation, retenue dans `localStorage`) ; quand il
  change, la même zone est reconstruite avec les mêmes données (rien n'est rechargé) et
  affichée avec `showCity(group, extent, { keepView: true })` : caméra, mode de navigation
  et sol de marche restent tels quels ;
- l'avancement est dans `appState.city` (`CityBuildState`).

## Terrain et eau

Le terrain est creusé sous les surfaces d'eau (`terrainWater`) : les plans d'eau viennent
de `waterPlanes` (`src/scene/ground/`) avec les réglages `ground`, donc les mêmes que ceux
de l'eau dessinée, et sont passés à `buildTerrain` (option `water`, voir
`src/scene/terrain/README.md`). Le terrain passe 0,5 m sous le plan d'eau, le maillage est
découpé le long des contours : sur le centre d'Albi, plus aucune tache de terrain dans le
Tarn (15 % de sa surface avant). Pas de creusement sur le sol plat, ni sans OSM ;
`terrain: { water: [] }` le désactive.

## Échec partiel (`planCity`)

| Source absente | Ce qui s'affiche |
| -------------- | ---------------- |
| relief (échec, ou grille sans aucune donnée) | **sol plat** à l'altitude médiane des sols IGN des bâtiments (`flatAltitudeOf`), sinon à `DEFAULT_FLAT_ALTITUDE_M` = **0 m** ; bâtiments et sol OSM posés dessus (`groundTolerance: 0` : tous sur le sol plat) |
| bâtiments | terrain et sol OSM |
| OpenStreetMap | terrain et bâtiments |

Une couche qui lève une erreur pendant sa construction manque aussi, sans arrêter les
autres : elle est notée dans `userData.failures` (et dans le panneau). Les notes
(« Relief absent : sol plat à 172 m. ») s'affichent sous « Ville construite ».

## Réglages (`CityOptions`)

`detail` : niveau de détail des bâtiments, `'simple'` (défaut, toits plats, le rendu
d'origine) ou `'detaille'` (toits à pans, acrotères ; voir `src/scene/buildings/README.md`),
passé à `buildBuildings` (`buildings.detail` l'emporte) ;
`terrain`, `buildings`, `ground` : réglages de chaque module (l'emprise du terrain est par
défaut celle de la zone ; `ground.geoFrame` vaut par défaut `zoneData.frame`, pour
reconnaître le Pont-Vieux d'Albi par sa position) ; `monuments` : registre des monuments
remplacés par un modèle détaillé (`src/scene/monuments/`, cathédrale Sainte-Cécile d'Albi),
`false` pour les désactiver ; `flatAltitude` : altitude imposée du sol plat ; `palette` :
couleurs à la place de celles de `PALETTE`.

## Palette, ombres, cadrage

- **Palette** (`src/scene/palette.ts`) : une couleur par catégorie, tons de bois clair
  (maison) à merisier (monument), relief sable, végétation sauge, eau bleu ardoise, routes
  pierre ; troncs en bois foncé (`PALETTE_KIND_COLORS`). `applyPalette` repeint tout le
  groupe d'après `userData.category`. Les constantes des modules (`TERRAIN_COLOR`,
  `BUILDING_COLORS`, `GROUND_COLORS`, `TREE_TRUNK_COLOR`) en sont tirées.
- **Ombres** (`applyShadowFlags`) : tout reçoit les ombres ; seuls les bâtiments, arbres
  et ponts en portent (le terrain et les surfaces drapées n'en portent pas : acné d'ombre).
  Soleil directionnel au sud-ouest, 48° de hauteur, carte d'ombres 2048² calée sur la
  sphère de la ville (`sunRig`, `src/scene/framing.ts`), plus une lumière d'ambiance
  ciel / sol (`LIGHTING`, `src/scene/createScene.ts`).
- **Cadrage** (`frameExtent`, `src/scene/framing.ts`) : vue plongeante à 42°, depuis le
  sud-sud-est (nord en haut de l'écran), assez loin pour que les huit coins de la boîte
  tiennent dans l'image, cible recalée pour centrer la ville malgré la perspective.
  Le plan proche suit la distance à la cible (`clipPlanes` : distance / 200) pour garder
  la précision de profondeur (routes à 30 cm du terrain) de loin comme de près.

## Fichiers

- `buildCity.ts` : `buildCity`, `buildCityAsync`, `cityBuildSteps`, `assembleCity`.
- `plan.ts` : `planCity` (couches selon les sources), sol plat (`flatRelief`, `flatAltitudeOf`).
- `stats.ts` : comptes de triangles, emprise, ombres des meshes.
- `walk.ts` : `cityWalkInputs`, le sol de marche de la vue piéton (`userData.walk`) : le
  relief sur lequel tout est posé (ou le sol plat), les emprises BD TOPO, les plans d'eau
  (les mêmes que ceux qui creusent le terrain) et les tabliers des ponts (`bridgeList` du
  groupe « routes »). `null` si son calcul échoue : la vue piéton est alors indisponible.
- `bindCity.ts` : branchement sur `appState` et sur la vue.
- `buildState.ts` : `CityBuildState`, l'avancement dans l'état de l'application.
- `city.fixtures.ts` : `ZoneData` du centre d'Albi pour les tests.

## Mesures (27/11/2026, Chrome, `npm run dev`, NVIDIA RTX 2080, fenêtre 1400 × 850)

| Zone | Triangles | Construction | Images / s |
| ---- | --------- | ------------ | ---------- |
| Zone proposée au centre d'Albi (1 km × 1 km) | 48 040 | 133 ms | 60 |
| Centre historique (2.1364, 43.924 → 2.1488, 43.933) | 71 274 | 96 à 141 ms | 60 |
| Centre d'Albi 3 km × 3 km | 438 170 (698 000 dessinés avec la passe d'ombres) | 438 ms | 60, rotation comprise |
| Albi 4 km × 4 km (centre 2.1426, 43.9285) | 720 523 (1,09 million dessinés) | 1,15 s | 60, rotation comprise |
| Albi 5 km × 5 km | 1 021 894 (1,50 million dessinés) | 1,67 s | 60, rotation comprise |
| Albi 6 km × 6 km | 1 339 596 (1,89 million dessinés) | 2,10 s | 60, rotation comprise |
| Albi 6 km × 5,9 km, nord-est (bois, collines) | 1 572 953 (2,0 millions dessinés) | 2,2 s (4,0 s au premier affichage) | 60, en vue du ciel et en vue piéton |

Grandes zones (jusqu'à 6 km de côté, voir `src/data/zone/README.md`) : la fluidité ne tombe
pas, le maillage n'est donc pas simplifié selon la taille de la zone. La construction
reste découpée en trois couches, avec une main rendue au navigateur entre elles.

### Simple / Détaillé (28/11/2026, même machine, Chrome, fenêtre 1 400 × 850)

| Zone | Mode | Triangles (ville) | dont bâtiments | Dessinés (vue d'ensemble) | Construction | Images / s |
| ---- | ---- | ----------------- | -------------- | ------------------------- | ------------ | ---------- |
| Centre historique 1 km (2.1364, 43.924 → 2.1488, 43.933) | Simple | 80 586 | 33 497 | 126 163 | 193 à 240 ms | 60 |
| | Détaillé | 109 900 | 62 811 | 184 791 | 346 ms | 60 |
| Centre d'Albi 3 km × 3 km (16 271 bâtiments) | Simple | 469 097 | 231 060 | 731 145 | 718 ms | 60, rotation comprise |
| | Détaillé | 655 350 | 417 313 | 1 103 651 | 1 434 ms | 60, rotation comprise |

Le mode Détaillé double à peu près les triangles des bâtiments (+ 40 % pour la ville) et
la durée de construction ; la fluidité ne bouge pas. Passer de l'un à l'autre ne
recharge rien et ne déplace pas la caméra ; revenir en Simple redonne exactement les
mêmes triangles.

60 images / s est la limite de l'écran (synchronisation verticale). Mémoire graphique
stable d'une zone à l'autre (11 géométries pour une ville, aucune accumulation).
