# src/scene/ground

Routes, eau et végétation d'OpenStreetMap en 3D low poly, posées sur le relief.
Fonctions pures : elles renvoient des `THREE.Group`, sans WebGL (testables dans Node).

```ts
import { buildGround } from './scene/ground';

const { osm, terrain } = appState.zoneData; // OsmData, Heightmap (ou null)
const sol = buildGround(osm, terrain, { simplifyTolerance: 0.5 });
scene.add(sol); // groupe « sol » : « vegetation », « eau », « routes »
```

`buildRoads(roads, relief, options)`, `buildWater(water, relief, options)` et
`buildVegetation(vegetation, relief, options)` construisent chaque groupe séparément.
`waterPlanes(water, relief, options)` donne les plans d'eau des surfaces, sans rien
construire (pour creuser le terrain dessous).
Assemblés dans la vue par `src/scene/city/`.

## Convention des objets 3D

Chaque mesh porte :

- `userData.category` : `'route'`, `'eau'` ou `'vegetation'` (catégorie de l'export SVG) ;
- `userData.source` : `'osm'` ;
- `userData.kind` (« routes », « ponts », « surfaces », « cours-d-eau », « arbres »,
  « troncs ») et `userData.featureCount` (objets OSM fusionnés).

Matériau `MeshStandardMaterial` avec `flatShading: true` ; couleurs
`GROUND_COLORS` (une par catégorie) et `TREE_TRUNK_COLOR`, tirées de la palette centralisée
(`src/scene/palette.ts`).

Les coordonnées passent toutes par `localToScene` (`src/geo/sceneAxes.ts`) : `x` est,
`y` altitude, `z` sud. Altitudes réelles (NGF) par défaut, comme le relief ;
`baseAltitude` les décale.

## Réglages (`GroundOptions`)

| Réglage | Défaut | Rôle |
|---|---|---|
| `simplifyTolerance` | 0,5 m | Douglas-Peucker sur les lignes et les anneaux |
| `drapeSpacing` | pas du relief (5 m) | échantillonnage du relief le long des routes et dans les surfaces |
| `offsets` | route 0,3 m · eau 0,2 m · végétation 0,15 m | surélévation au-dessus du relief |
| `bridgeThickness` | 1 m | épaisseur des flancs du tablier |
| `maxWaterRise` | 1 m | montée maximale du plan d'eau au-dessus du minimum du relief |
| `maxTrees` | `MAX_TREES` = 1 500 | nombre maximal d'arbres isolés |
| `baseAltitude` | 0 | altitude placée au `y = 0` de la scène |
| `fallbackAltitude` | minimum du relief, sinon 0 | altitude là où le relief n'a pas de donnée |

**Surélévation.** Le terrain est triangulé sur ses nœuds ; les objets drapés sont
échantillonnés sur leurs propres sommets. Les deux surfaces ne coïncident donc pas
exactement : sans décalage, elles scintillent (« z-fighting ») ou le terrain perce. Les
routes sont au-dessus de la végétation pour rester visibles dans les parcs. À augmenter
si le terrain perce encore.

## Choix

- **Routes** : rubans de la largeur estimée (`OsmRoad.width`, 1 m au moins), coupés tous
  les `drapeSpacing` mètres ; chaque bord suit le relief. Angles en onglet, limité
  (`MITER_LIMIT`). Jonctions simples : les rubans se recouvrent aux carrefours.
  Tunnels ignorés.
- **Ponts** : tablier droit, non drapé, à l'altitude du relief à ses deux extrémités
  (interpolée linéairement entre elles) : il ne plonge pas dans la rivière.
- **Surfaces d'eau** : triangulées à plat (trous compris : les îles restent à sec), au
  minimum du relief sur la surface ; le niveau monte pour recouvrir les bosses
  intérieures (pas les berges), d'au plus `maxWaterRise`. **Règle unique**, `waterPlanes`
  (contour simplifié, `level` de scène, `altitude` en mètres du relief) : `buildWater` la
  dessine, et `src/scene/city/` la passe au terrain (`buildTerrain`, option `water`), qui
  est creusé dessous (`src/scene/terrain/water.ts`) là où le relief dépasse encore
  (chaussée, piles de pont, berges). Le niveau dessiné de chaque surface est dans
  `group.userData.waterLevels`. Détails en tête de `water.ts`.
- **Cours d'eau linéaires** : rubans drapés, horizontaux en travers ; ignorés s'ils sont
  déjà couverts par une surface d'eau (axe du Tarn) ou enterrés.
- **Végétation** : surfaces triangulées puis découpées par la grille du relief avant
  drapage (sinon un grand triangle traverserait les collines). Arbres isolés : cône à
  six pans sur tronc à quatre pans, à la hauteur OSM bornée entre 3 et 30 m (8 m par
  défaut) ; au-delà de `maxTrees`, un arbre sur n est gardé.
- **Performance** : une géométrie fusionnée par catégorie et par sous-type (au plus sept
  meshes pour toute la zone), triangles non indexés : une normale par facette.

## Fichiers

- `buildGround.ts`, `roads.ts`, `water.ts`, `vegetation.ts` : construction.
- `options.ts` : réglages et valeurs par défaut.
- `relief.ts` : lecture du relief, grille d'échantillonnage, nœuds dans une surface.
- `shapes.ts` : rubans, densification, triangulation, découpe par la grille.
- `simplify.ts` : simplification Douglas-Peucker.
- `mesh.ts` : accumulation des triangles, meshes, couleurs et convention `userData`.
- `ground.fixtures.ts` : objets OSM et reliefs factices pour les tests.
