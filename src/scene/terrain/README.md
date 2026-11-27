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
  exagération). Chaque sommet est exactement à l'altitude `heightAt(x, y)` du relief :
  pour poser un objet sur le sol, utiliser `heightmap.heightAt` (× l'exagération).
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

Le pas est ajusté pour tomber juste sur l'emprise (100 m au pas de 20 m : 5 cellules).

## Fichiers

- `buildTerrain.ts` : construction du mesh (échantillonnage du relief, positions, matériau).
- `rtin.ts` : triangulation adaptative en triangles rectangles emboîtés (RTIN). Chaque
  cellule de base donne deux triangles ; un triangle est coupé par le milieu de son
  hypoténuse quand le relief y s'écarte de plus de `maxError` de la droite qui joint ses
  extrémités, c'est-à-dire là où la pente change (berges du Tarn, talus). Les erreurs
  sont propagées niveau par niveau sur toute la grille : pas de fissure ni de jonction en
  « T » (vérifié par les tests : chaque arête intérieure est partagée par deux triangles).
- `fillNoData.ts` : comblement des nœuds sans donnée de proche en proche, par la moyenne
  des voisins connus : ni trou ni pic.

## Ordres de grandeur

Zone de 3 km × 3 km, relief au pas de 5 m, berge raide au milieu : 46 000 triangles en
≈ 0,1 s avec les réglages par défaut (720 000 triangles si `maxError` = 0).
