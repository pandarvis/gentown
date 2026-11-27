# src/scene/terrain

Maillage 3D low poly du terrain à partir du relief (`Heightmap`, voir `src/data/terrain/`).
Fonction pure, sans WebGL : testée dans Node.

```ts
import { buildTerrain } from './scene/terrain';

const terrain = buildTerrain(zoneData.terrain); // THREE.Mesh, axes de la scène
scene.add(terrain);
```

## Ce que produit `buildTerrain(heightmap, options)`

- Un `Mesh` à facettes planes : géométrie non indexée (trois sommets propres à chaque
  triangle, donc une normale par face), `MeshStandardMaterial` avec `flatShading: true`
  et la couleur `TERRAIN_COLOR` (`PALETTE.relief`, `src/scene/palette.ts`).
- `userData` : `{ category: 'relief', source: 'relief' }` (convention commune des objets
  3D de gentown ; `source` est la `ZoneSource` des données, voir `SOURCE_ATTRIBUTIONS`).
  Chaque facette de l'export SVG retrouve sa catégorie par son mesh.
- Positions dans les axes de la scène via `localToScene` : est = +x, haut = +y, nord = −z.
- Altitudes réelles (m, NGF), multipliées par `verticalExaggeration` (défaut 1 : aucune
  exagération). Chaque sommet est exactement à l'altitude `heightAt(x, y)` du relief,
  sauf sous l'eau (option `water`, voir plus bas) : pour poser un objet sur le sol,
  utiliser `heightmap.heightAt` (× l'exagération).
- Triangles dans le sens direct vu du dessus : toutes les normales pointent vers le haut.

## Options et réglages

| Option                 | Défaut                        | Rôle                                             |
| ---------------------- | ----------------------------- | ------------------------------------------------ |
| `step`                 | `TERRAIN_MESH_STEP_M` = 20 m  | distance entre sommets du maillage de base       |
| `refineLevels`         | `TERRAIN_REFINE_LEVELS` = 2   | affinage possible : 20 m → 10 m → 5 m ; 0 = grille régulière |
| `maxError`             | `TERRAIN_MAX_ERROR_M` = 1 m   | écart vertical toléré avant d'affiner ; `Infinity` = jamais |
| `verticalExaggeration` | 1                             | multiplie les altitudes                          |
| `bounds`               | emprise du relief             | emprise locale à mailler (bord prolongé au-delà) |
| `noDataElevation`      | 0                             | altitude si le relief n'a aucune donnée          |
| `water`                | aucune                        | surfaces d'eau sous lesquelles creuser le terrain |
| `waterDepth`           | `TERRAIN_WATER_DEPTH_M` = 0,5 m | profondeur du terrain sous le plan d'eau       |
| `refineAlongWater`     | vrai                          | maillage au pas fin le long des contours d'eau   |

Le pas est ajusté pour tomber juste sur l'emprise (100 m au pas de 20 m : 5 cellules).

## Terrain creusé sous l'eau (`water.ts`)

Le relief RGE ALTI n'est pas plat sur une rivière : bruit, seuils, piles de pont, et
contour OSM qui déborde sur la pente des berges. Sur le Tarn au centre d'Albi, une
chaussée en diagonale monte à 139–141 m pour un fond à 138–138,5 m : avec le plan d'eau
à 139,0 m, 15 % de la surface du Tarn (13 300 m²) avait du terrain au-dessus de l'eau.

`buildTerrain(heightmap, { water })` reçoit chaque surface d'eau (`{ polygon, level }`,
`level` en mètres du relief). Le plan d'eau vient de `waterPlanes`
(`src/scene/ground/water.ts`) : c'est la même règle que pour l'eau dessinée, et
`src/scene/city/` branche les deux. Règle : aucun point du terrain dans une surface d'eau
n'est au-dessus de `level − waterDepth`, soit 0,7 m sous l'eau dessinée (surélevée de
0,2 m). Hors des surfaces, le relief n'est pas modifié.

1. Les nœuds de la grille fine dans la surface descendent à `level − waterDepth` (un fond
   plus bas est gardé).
2. Les nœuds à moins de 1,25 pas fin d'un contour sont « forcés » dans la triangulation
   (`triangulateGrid(…, forced)`) : le maillage y descend au pas fin (5 m).
3. Chaque triangle coupé par un contour est découpé par les droites des arêtes du contour
   qui le traversent : des sommets sont posés sur le contour ; les morceaux dans l'eau
   sont creusés, les morceaux hors de l'eau montent du bord de l'eau à la berge. Un point
   posé sur un côté de triangle est calculé de la même façon par les deux triangles
   voisins : pas de fissure. Les îles (trous du polygone) restent à sec.

Centre d'Albi (2.13707, 43.9237 → 2.1467, 43.93351) : relief de 7 677 triangles sans eau,
9 799 avec le creusement seul (`refineAlongWater: false`), **13 946** avec l'affinage le
long de l'eau (ville entière : 55 160 → 61 429 triangles).

## Fichiers

- `buildTerrain.ts` : construction du mesh (échantillonnage du relief, positions, matériau).
- `rtin.ts` : triangulation adaptative en triangles rectangles emboîtés (RTIN). Chaque
  cellule de base donne deux triangles ; un triangle est coupé par le milieu de son
  hypoténuse quand le relief y s'écarte de plus de `maxError` de la droite qui joint ses
  extrémités, c'est-à-dire là où la pente change (berges du Tarn, talus). Les erreurs
  sont propagées niveau par niveau sur toute la grille : pas de fissure ni de jonction en
  « T » (vérifié par les tests : chaque arête intérieure est partagée par deux triangles).
- `water.ts` : terrain creusé sous l'eau, nœuds forcés et découpe le long des contours.
- `fillNoData.ts` : comblement des nœuds sans donnée de proche en proche, par la moyenne
  des voisins connus : ni trou ni pic.

## Ordres de grandeur

Zone de 3 km × 3 km, relief au pas de 5 m, berge raide au milieu : 46 000 triangles en
≈ 0,1 s avec les réglages par défaut (720 000 triangles si `maxError` = 0).
