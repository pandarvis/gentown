# src/scene/buildings

Bâtiments 3D low poly, posés sur le relief, à partir des bâtiments BD TOPO
(`src/data/buildings/`) et du relief RGE ALTI (`src/data/terrain/`).

```ts
import { buildBuildings } from './scene/buildings';

const { buildings } = zoneData.buildings!;
const group = buildBuildings(buildings, zoneData.terrain, {
  simplifyTolerance: 0.75,
  zoneBounds: localBounds(zoneData.frame), // découpe net sur la zone (comme le terrain)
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
5. **Toit** : `options.roof`, appelée pour chaque bâtiment (`RoofBuilder`). Par défaut
   `flatRoof` : une facette horizontale par partie d'emprise, à la gouttière.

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

## Toits à pans et monuments (point d'extension)

```ts
type RoofBuilder = (input: { building; polygons; eaveAltitude; baseAltitude }) => Facet[];
```

Une `Facet` est une liste de triangles (3 sommets `{ x, y, z }` en repère local, `z` =
altitude) d'un même plan, dans le sens trigonométrique vu de l'extérieur. La fonction
peut aiguiller selon `input.building` (catégorie, `nature`, identifiant) : toit à pans
pour les maisons, silhouette dédiée pour la cathédrale… Les pignons (triangles verticaux
au-dessus de la gouttière) font partie des facettes du toit.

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
