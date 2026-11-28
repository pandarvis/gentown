# src/scene/buildings

Bâtiments 3D low poly, posés sur le relief, à partir des bâtiments BD TOPO
(`src/data/buildings/`) et du relief RGE ALTI (`src/data/terrain/`).

```ts
import { buildBuildings } from './scene/buildings';

const { buildings } = zoneData.buildings!;
const group = buildBuildings(buildings, zoneData.terrain, {
  simplifyTolerance: 0.75,
  zoneBounds: localBounds(zoneData.frame), // découpe net sur la zone (comme le terrain)
  detail: 'detaille', // toits à pans ; 'simple' (défaut) : toits plats, le rendu d'origine
});
scene.add(group);
```

Fonction pure : ni DOM ni WebGL, elle tourne dans Node (tests). Les bâtiments sont
assemblés dans la vue par `src/scene/city/`.

## Fichiers

- `buildBuildings.ts` : `buildBuildings`, fusion par catégorie, `userData` des meshes.
- `simplify.ts` : Douglas-Peucker sur les emprises, contrôle de validité des anneaux.
- `clip.ts` : découpe des emprises par le rectangle de la zone (`clipFootprint`).
- `ground.ts` : altitude du sol et de la base de chaque bâtiment.
- `roof.ts` : triangulation (earcut de three.js) et toit plat `flatRoof`.
- `detail.ts` : niveau de détail `BuildingDetail` (`simple` / `detaille`), `detailBuilders`.
- `roofPlan.ts` : choix du toit d'un bâtiment en mode Détaillé (`planRoof`, `ROOF_SETTINGS`).
- `roofWings.ts` : décomposition des emprises en L, T, U en ailes rectangulaires.
- `detailedRoof.ts` : géométrie des toits détaillés (pans, pignons, acrotères), `detailedRoof`.
- `orientedRect.ts` : enveloppe convexe et rectangle orienté d'aire minimale.
- `seed.ts` : hasard stable par bâtiment (`buildingRandom`, graine = identifiant IGN).
- `faces.ts` : face → bâtiment (et nom du modèle détaillé), bâtiment → triangles.
- `types.ts` : catégories, couleurs, réglages, type `RoofBuilder`.
- `buildings.fixtures.ts` : bâtiments, reliefs et ville synthétique pour les tests.

## Construction d'un bâtiment

1. **Emprise simplifiée** (`simplify.ts`) : Douglas-Peucker sur chaque anneau, tolérance
   `simplifyTolerance` (0,75 m par défaut). Si le résultat n'est pas valide (anneau croisé
   ou pincé, sens inversé, cour qui sort du contour ou touche un autre anneau), la tolérance
   est divisée par 2, puis par 4, puis l'anneau d'origine est gardé. Les cours de moins de
   `minArea` m² (4 m² par défaut) sont bouchées, les parties d'emprise de moins de
   `minArea` m² retirées ; un bâtiment sans partie restante est ignoré.
2. **Découpe par la zone** (`clip.ts`), si `zoneBounds` est donné (`buildCity` y passe
   l'emprise de la zone, celle du terrain) : le chargement BD TOPO garde entiers les
   bâtiments qui touchent la zone, on les découpe ici net sur son rectangle, pour que la
   ville se lise comme un bloc de maquette. Voir « Découpe au bord de la zone » plus bas.
3. **Sol et base** (`ground.ts`) : on cherche le point le plus bas du relief sous
   l'emprise (sommets, points le long des côtés tous les demi-pas de grille, nœuds de
   grille à l'intérieur). Le **sol** est l'altitude IGN `altitude_minimale_sol` si elle
   est connue et à moins de `groundTolerance` m (3 m) de ce point bas, sinon ce point bas.
   La **base** des murs est `baseDepth` m (1 m) sous le plus bas des deux : aucun
   bâtiment ne flotte sur une pente. Sans donnée de relief sous l'emprise : altitude IGN,
   sinon altitude minimale du relief. Sans relief du tout (`heightmap` nul) : sol à 0.
4. **Murs** : de la base à la gouttière (`sol + building.height`, hauteur IGN sol →
   gouttière). Un mur par côté de chaque anneau, cours comprises, soit 2 triangles et
   une facette. Pas de face sous la base (enterrée, jamais vue).
5. **Toit** : `options.roof`, appelée pour chaque bâtiment (`RoofBuilder`). Par défaut,
   celle du niveau de détail : `flatRoof` en Simple (une facette horizontale par partie
   d'emprise, à la gouttière), `detailedRoof` en Détaillé (voir plus bas).

## Découpe au bord de la zone

Réglages : `zoneBounds` (rectangle de la zone en repère local ; sans lui, pas de
découpe) et `clipToZone` (`true` par défaut ; `false` garde les bâtiments entiers). Dans
la ville : `buildCity(zoneData, { buildings: { clipToZone: false } })`.

- **Après la simplification** : la ligne de coupe reste droite, exactement sur le bord
  (une simplification après coup pourrait la biaiser).
- **Méthode** (Weiler-Atherton réduit à une fenêtre rectangulaire) : chaque anneau est
  coupé en chaînes intérieures au rectangle, qui entrent et sortent par le bord ; les
  chaînes sont recousues le long du bord, dans le sens trigonométrique, coins compris.
  Une emprise concave qui sort et rentre donne plusieurs morceaux séparés, sans les
  arêtes aller-retour le long du bord de Sutherland-Hodgman. Une cour coupée par le bord
  devient une encoche ; une cour entièrement dedans reste une cour. Points du bord comptés
  dehors : un côté posé sur le bord, un sommet qui le touche ne créent pas de morceau
  parasite. Points de coupe collés exactement au bord.
- **Volume fermé** : les côtés créés sur la ligne de coupe sont des côtés comme les
  autres, ils reçoivent leur mur (normale vers l'extérieur de la zone) ; toit et murs
  restent jointifs (seul le dessous, enterré, n'est pas construit).
- **Identité** : tous les morceaux d'un bâtiment restent ce bâtiment (même identifiant
  IGN, même catégorie, triangles contigus) ; la correspondance face → bâtiment est
  intacte. `RoofInput.polygons` est l'emprise découpée, `building.footprint` l'emprise
  entière d'origine.
- **Petits morceaux** : un morceau de moins de `minArea` m² disparaît ; un bâtiment sans
  morceau restant compte dans `stats.tooSmall`, un bâtiment sans rien dans la zone dans
  `stats.outside` ; `stats.clipped` compte les bâtiments découpés.

Toutes les positions passent par `localToScene` (`src/geo/sceneAxes.ts`) : `x` est,
`y` altitude, `z` sud. Les altitudes sont les altitudes NGF réelles, comme celles de
`Heightmap.heightAt` ; `altitudeOffset` permet de les décaler (altitude − décalage).

Toutes les faces sont dans le sens trigonométrique vu de l'extérieur (normales vers le
dehors) : les murs des cours regardent la cour, le toit regarde le ciel.

## Niveau de détail (point d'extension de l'epic « Bâtiments détaillés »)

`options.detail` : `'simple'` (défaut) ou `'detaille'`. Dans l'application, c'est la
bascule « Bâtiments : Simple / Détaillé » du panneau de navigation (`appState.buildingDetail`,
retenue dans `localStorage` sous `gentown.detail-batiments`) ; `buildCity` la reçoit en
`CityOptions.detail` et la passe ici ; en changer reconstruit la ville sans recharger les
données ni bouger la vue (`bindCityView`, `src/scene/city/`).

- **Simple** : exactement le rendu d'avant (murs extrudés, `flatRoof`) : mêmes positions,
  mêmes facettes (testé).
- **Détaillé** : `detailBuilders('detaille')` donne le toit `createDetailedRoof(stats)` ;
  `stats.detail` et `stats.roofs` (formes, raisons, acrotères repliés) sont dans le groupe.

Pour les tickets suivants : `DetailBuilders` (`detail.ts`) est l'endroit où ajouter un
constructeur par famille de détails, appelé par `buildBuildings` comme `roof` :

- **façades** (fenêtres, portes, corniches) : un `facade` appelé pour chaque mur (côté
  `a → b`, base, gouttière, pignon éventuel au-dessus), qui renvoie des `Facet` posées
  devant le mur (légèrement en saillie ou en creux, volumes fermés) ;
- **petits volumes** (cheminées, lucarnes, balcons, devantures) : un `extras` appelé par
  bâtiment, qui peut relire le plan du toit (`planRoof` : ailes, faîtages, pente ;
  `fieldHeight` : hauteur du toit en tout point) pour poser une cheminée sur un pan ;
- **inventer de façon stable** : `buildingRandom(building.id, 'cheminee')` (une `salt` par
  usage, tirages indépendants) ; même bâtiment → mêmes détails.

Le mode Simple ne doit jamais changer : chaque ajout ne vaut que pour `'detaille'`.

### Fonction de toit (`RoofBuilder`)

```ts
type RoofBuilder = (input: { building; polygons; eaveAltitude; baseAltitude }) => Facet[];
```

Une `Facet` est une liste de triangles (3 sommets `{ x, y, z }` en repère local, `z` =
altitude) d'un même plan, dans le sens trigonométrique vu de l'extérieur. La fonction
peut aiguiller selon `input.building` (catégorie, `nature`, identifiant). Les pignons
(polygones verticaux au-dessus de la gouttière) font partie des facettes du toit.
`options.roof` l'emporte sur le niveau de détail.

## Toits du mode Détaillé

### Choix du toit (`planRoof`, `roofPlan.ts`)

Le toit est choisi pour chaque partie de l'emprise **entière** d'origine (`building.footprint`),
puis construit sur les morceaux simplifiés et découpés : un bâtiment coupé au bord de la
zone garde le faîtage de son emprise complète. La première règle qui s'applique :

1. construction légère → **plat** ;
2. forme : emprise qui remplit au moins 80 % de son rectangle orienté minimal → une aile ;
   sinon **décomposition en ailes** (ci-dessous) ; cour intérieure (plus de 4 m²) ou
   emprise qui ne se décompose pas → **plat** (raison `forme`) ;
3. plus de 1 500 m², ou aile de plus de 24 m de large → **plat** (`grand`) ;
4. usage « Industriel » → **plat** (`usage`) ;
5. altitudes du toit BD TOPO connues : hauteur du toit = `altitude_maximale_toit −
   altitude_minimale_toit`. Sous 0,3 m (dont **min = max**) ou pente sous 5° → **plat**
   (`donnee`) ; pente jusqu'à 45° → pans à **cette hauteur** (`donnee`) ; au-delà, donnée
   jugée incohérente (cheminée, mitoyen plus haut mesuré avec) → étape 6 ;
6. usage « Commercial et services » sans pente mesurée → **plat** (`usage`) ; catégorie
   `autre` (serres, silos, abris) → **plat** (`leger`) ; sinon **pente par défaut** de la
   catégorie (`defaut`) : maisons et immeubles 17°, monuments sans modèle 30°, ± 2° tirés
   de l'identifiant IGN (`buildingRandom`, stable).

Pente par défaut, vérifiée : en région toulousaine et tarnaise, les toits en tuiles canal
ont une pente de **30 à 35 %** (et non degrés), soit 17 à 19°. La BD TOPO d'Albi le
confirme (28/11/2026, centre et faubourg est, 1 km² chacun) : maisons de 8 à 12 m de large,
pente médiane 11 à 17°, hauteur de toit médiane 1,3 m. 30 à 35° donnerait des toits deux
fois trop hauts.

Toits plats : **avec acrotère** pour les immeubles et monuments de plus de 40 m², et
toujours pour les raisons `grand` et `usage` ; toit plat simple pour les maisons, les
constructions légères et les petits volumes.

Formes à pans (`RoofKind`) :

- **deux pans** (`deux-pans`) : longueur ≥ 1,3 × largeur ; faîtage sur le grand axe du
  rectangle orienté minimal, au milieu ; deux pignons fermés ;
- **croupe** (`croupe`) : presque carré ; quatre pans (pyramide sur un carré) ;
- **toit composé** (`compose`) : emprise en L, T, U… (`roofWings.ts`) : candidats = les
  rectangles de part et d'autre des droites qui passent par les sommets rentrants, allongés
  le long de leur faîtage tant qu'ils restent pleins à 85 % (le pied d'un T traverse le
  corps de bâtiment), puis choix glouton de 3 ailes au plus couvrant 90 % de l'emprise.
  Chaque aile est en croupe, à la même pente ; le reste (petits redents) est à la gouttière.

### Géométrie (`detailedRoof.ts`)

Le toit est un champ de hauteurs au-dessus de la gouttière : pour chaque aile, le
**minimum** de ses plans (une « tente ») ; pour le toit, le **maximum** des ailes (et de la
gouttière pour un toit composé). Faîtages, arêtiers et noues en découlent.

- **Pans** : un pan est la région où son plan donne le toit : intersection de demi-plans
  (convexe), moins les régions où une autre aile est plus haute. Calcul par découpes de
  Sutherland-Hodgman sur les morceaux convexes de l'emprise (elle-même si elle est
  convexe, sinon ses triangles), points de coupe calculés de façon canonique (extrémités
  triées) : deux triangles voisins ont exactement les mêmes sommets. Deux ailes dont des
  pans sont dans le même plan (L) donnent une seule facette. Les sommets d'un morceau posés
  sur le côté d'un autre morceau de la même facette y sont insérés : pas de jonction en T
  dans une facette, l'export la soude en un seul polygone.
- **Murs relevés jusqu'à l'égout, pignons fermés** : les murs vont toujours de la base à la
  gouttière ; au-dessus, chaque côté reçoit un pignon (polygone vertical du plan du mur,
  une facette) qui suit le champ, avec un sommet à chaque pli. Le côté d'un rectangle
  posé à la gouttière n'en a pas.
- **Acrotère** : le sommet du muret est à la gouttière (pour un toit plat, la `hauteur` BD
  TOPO va au sommet : le bâtiment garde la hauteur du mode Simple). Bande de 0,3 m le long
  de chaque anneau (décalage à onglets), faces intérieures, toit creusé de 0,6 m. Si le
  décalage n'est pas valide (pointe trop aiguë, côté trop court), toit plat simple
  (`stats.roofs.parapetFallbacks`).
- **Facettes** : chaque pan, pignon, mur, sommet d'acrotère, face intérieure est une
  facette plane avec son `facetIndex` ; aucun triangle de moins de 0,01 mm² (au-dessus de
  la précision Float32 de la scène). Catégorie inchangée (celle du bâtiment).
- **Volumes fermés** : vérifié sur le centre d'Albi et un faubourg (2 450 bâtiments réels,
  121 découpés) : aucune arête ouverte hors du dessous (`openEdgeCount` des fixtures, qui
  tolère les jonctions en T entre deux facettes).
- **Bord de la zone** : le plan vient de l'emprise entière, la géométrie du morceau
  découpé ; le côté de coupe reçoit son pignon (la section du toit) : le volume coupé
  reste fermé. Un toit plat avec acrotère a aussi son muret le long de la coupe.
- **Monuments à modèle** : inchangés (le toit détaillé ne concerne que les extrusions).

Limites connues : emprises à cour intérieure et formes tourmentées en toit plat ; pas de
toit à une pente (appentis), ni de demi-croupe ; le faîtage suit toujours le grand axe
(les maisons de ville à faîtage parallèle à la rue sur une parcelle profonde l'ont en
travers dans la réalité). Les altitudes BD TOPO sont parfois bruitées (pente au-delà de
45° → pente par défaut).

## Modèles détaillés (monuments)

`options.models` (`BuildingModelProvider`, appelé une fois avec tous les bâtiments) donne
les bâtiments à remplacer par un modèle détaillé (`BuildingModel` : nom, emprise, facettes,
bâtiments absorbés). Un tel bâtiment est construit avec les facettes du modèle au lieu de
l'extrusion et du toit, dans le mesh de sa catégorie, sous son identifiant IGN, posé sur
le relief sous l'emprise du modèle (`buildingGround`). Un modèle dont l'emprise sort de la
zone n'est pas construit : le bâtiment garde l'extrusion découpée (`stats.modelsAtEdge`).
`buildCity` y passe le registre des monuments : voir `src/scene/monuments/README.md`
(cathédrale Sainte-Cécile d'Albi).

## Meshes et convention commune

`buildBuildings` renvoie un `Group` nommé `buildings` (`userData.source = 'batiments'`,
`userData.stats` : comptes, voir `BuildBuildingsStats`), avec **un mesh par catégorie**
non vide, dans l'ordre maison, immeuble, monument : `buildings-maison`,
`buildings-immeuble`, `buildings-monument`.

Chaque mesh suit la convention commune des objets 3D de gentown :

- `userData.category` : `'maison' | 'immeuble' | 'monument'`. La catégorie de données
  `autre` (serres, silos, abris, constructions légères) est rattachée à **immeuble** :
  ce sont des volumes utilitaires, plus proches d'un bâtiment d'activité que d'une maison
  ou d'un monument (`SCENE_CATEGORY_OF`, modifiable par `options.categoryOf`) ;
- `userData.source` : `'batiments'` (la source `ZoneSource` du chargement de la zone) ;
- matériau `MeshStandardMaterial` avec `flatShading: true`, couleur
  `BUILDING_COLORS[category]`, tirée de la palette centralisée (`src/scene/palette.ts`).

Géométrie non indexée (chaque triangle a ses trois sommets) avec, en plus de `position`
et `normal` :

- attribut `buildingIndex` (entier par sommet) : indice du bâtiment dans
  `userData.buildingIds` (identifiants IGN `cleabs`) ;
- attribut `facetIndex` (entier par sommet) : numéro de la facette plane (un mur, une
  partie de toit) ; les triangles d'une même facette forment un polygone fermé à
  l'export SVG ;
- `userData.triangleStarts` : triangles du bâtiment `i` de `triangleStarts[i]` à
  `triangleStarts[i + 1]` (exclu) ; les triangles d'un bâtiment sont contigus ;
- `userData.modelNames` : identifiant IGN → nom du modèle détaillé des bâtiments remplacés
  par un monument (`buildingModelNameAtFace(mesh, faceIndex)`).

Retrouver un bâtiment après un `Raycaster` :

```ts
const [hit] = raycaster.intersectObject(group, true);
if (hit && isBuildingMesh(hit.object)) {
  const id = buildingIdAtFace(hit.object, hit.faceIndex!); // « BATIMENT0000000339387174 »
}
buildingTriangles(mesh, id); // { start, count } : surligner, exporter…
```

## Mesures du mode Détaillé (28/11/2026)

`buildBuildings` seul, Node 26, BD TOPO réelle (zone de 900 m découpée) : centre d'Albi
1 725 bâtiments, 26 761 triangles en Simple (≈ 45 ms) → 52 514 en Détaillé (≈ 200 ms,
dont ≈ 70 ms de choix des toits) ; faubourg est 725 bâtiments, 11 727 → 19 750 triangles.

Dans le navigateur (Chrome, `npm run dev`, fenêtre 1 400 × 850), centre d'Albi 3 km × 3 km,
16 271 bâtiments : toits plats 4 796, acrotères 1 243, deux pans 5 622, croupes 3 310,
composés 1 297. Triangles et images/s : `src/scene/city/README.md`.

## Mesures (27/11/2026, Node 26, `buildBuildings` seul)

- **Centre d'Albi réel, 3 km × 3 km** (BD TOPO et RGE ALTI au pas de 5 m, chargés depuis
  les services IGN) : 16 695 bâtiments reçus, **16 314 construits en 0,3 s environ**
  (284 à 345 ms sur trois essais), 381 ignorés car sous 4 m². 230 306 triangles :
  143 581 maisons, 85 858 immeubles, 867 monuments. Sommets d'emprise : 113 901 → 87 592
  après simplification, aucun polygone invalide. Sol : altitude IGN pour 16 272
  bâtiments, relief pour 42.
- Cathédrale Sainte-Cécile : sol IGN 170,6 m, gouttière 208,9 m (hauteur 38,3 m).
- Test de volume (`buildBuildings.test.ts`) : 17 000 bâtiments synthétiques bruités sur
  3 km, relief ondulé : environ 0,3 s.
