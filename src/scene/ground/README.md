# src/scene/ground

Routes, eau et végétation d'OpenStreetMap en 3D low poly, posées sur le relief.
Fonctions pures : elles renvoient des `THREE.Group`, sans WebGL (testables dans Node).

```ts
import { buildGround } from './scene/ground';

const { osm, terrain } = appState.zoneData; // OsmData, Heightmap (ou null)
const sol = buildGround(osm, terrain, { simplifyTolerance: 0.5 });
scene.add(sol); // groupe « sol » : « vegetation », « eau », « routes »
```

`buildRoads(roads, relief, options, waterPlanes)`, `buildWater(water, relief, options)` et
`buildVegetation(vegetation, relief, options)` construisent chaque groupe séparément.
`waterPlanes(water, relief, options)` donne les plans d'eau des surfaces, sans rien
construire (pour creuser le terrain dessous).
Assemblés dans la vue par `src/scene/city/`.

## Convention des objets 3D

Chaque mesh porte :

- `userData.category` : `'route'`, `'eau'` ou `'vegetation'` (catégorie de l'export SVG),
  et `'monument'` pour le Pont-Vieux d'Albi ;
- `userData.source` : `'osm'` (le Pont-Vieux aussi : il est posé sur son tracé OSM) ;
- `userData.kind` (« routes », « ponts », « pont-vieux », « surfaces », « cours-d-eau »,
  « arbres », « troncs ») et `userData.featureCount` (objets OSM fusionnés).

Matériau `MeshStandardMaterial` avec `flatShading: true` ; couleurs
`GROUND_COLORS` (une par catégorie), `PALETTE.monument` (Pont-Vieux, brique) et
`TREE_TRUNK_COLOR`, tirées de la palette centralisée (`src/scene/palette.ts`).

**Catégories des ponts.** Le Pont-Vieux d'Albi entier (tablier, piles, arches, avant-becs,
parapets) est en `monument` : c'est un repère de la ville, classé monument historique, que
l'ébéniste découpera à part. Tous les autres ponts restent en `route`, tablier **et** piles
(et arches) : ce sont des ouvrages de voirie, à couper dans le même bois que les rues.

Les coordonnées passent toutes par `localToScene` (`src/geo/sceneAxes.ts`) : `x` est,
`y` altitude, `z` sud. Altitudes réelles (NGF) par défaut, comme le relief ;
`baseAltitude` les décale.

## Réglages (`GroundOptions`)

| Réglage | Défaut | Rôle |
|---|---|---|
| `simplifyTolerance` | 0,5 m | Douglas-Peucker sur les lignes et les anneaux |
| `drapeSpacing` | pas du relief (5 m) | échantillonnage du relief le long des routes et dans les surfaces |
| `offsets` | route 0,3 m · eau 0,2 m · végétation 0,15 m | surélévation au-dessus du relief |
| `bridgeThickness` | 1 m | épaisseur du tablier des ponts ordinaires (0 : tablier sans épaisseur, sans dessous) |
| `maxWaterRise` | 1 m | montée maximale du plan d'eau au-dessus du minimum du relief |
| `maxTrees` | `MAX_TREES` = 1 500 | nombre maximal d'arbres isolés |
| `baseAltitude` | 0 | altitude placée au `y = 0` de la scène |
| `fallbackAltitude` | minimum du relief, sinon 0 | altitude là où le relief n'a pas de donnée |
| `geoFrame` | aucun | repère de la zone (`zoneData.frame`, passé par `src/scene/city/`) : reconnaître le Pont-Vieux par son nom et sa position |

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
- **Ponts** : voir la section « Ponts » ci-dessous.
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
- **Performance** : une géométrie fusionnée par catégorie et par sous-type (au plus huit
  meshes pour toute la zone), triangles non indexés : une normale par facette.

## Ponts (`bridges.ts`, `solids.ts`)

Tous les volumes sont **fermés** (chaque arête partagée par deux triangles, normales vers
l'extérieur) à facettes planes : tablier (dessus, dessous, flancs, bouts), piles et
avant-becs (prismes droits), tympans d'arche (maçonnerie entre le tablier et l'intrados).

- **Chaînes** : les chemins `bridge=*` bout à bout (un seul autre chemin au même point)
  forment un seul pont. Une fourche reste des ponts séparés.
- **Tablier et raccord** : droit en altitude, du relief + `offsets.route` à un bout de la
  chaîne au relief + `offsets.route` à l'autre, comme les routes drapées qui y arrivent :
  **pas de marche** aux deux bouts, et pas de plongée à la jonction de deux chemins.
- **Structure**, d'après les étiquettes OSM :

  | Étiquettes | Structure | Ouvertures |
  |---|---|---|
  | `bridge:structure=arch` ; ou, sans `bridge:structure`, `bridge:material` (sinon `material`) = `brick` / `stone` / `masonry`, ou `bridge=aqueduct` | arches en maçonnerie, plein cintre | `round(L / 15 m)`, piles de 15 % de la travée (1,5 à 4 m) |
  | tout le reste (`beam`, `truss`, `suspension`…, ou aucune étiquette : la plupart des ponts OSM) | tablier sur piles (murs de 1,2 m, 70 % de la largeur) | `round(L / 30 m)` |

  Travées égales ; un pont de moins de 45 m (1,5 travée) n'a pas de pile et repose sur
  ses deux bouts, au niveau du sol. `layer` n'est pas utilisé : c'est un ordre de
  superposition, pas une hauteur.
- **Fond** : dans une surface d'eau (`waterPlanes`, passés par `buildGround`), le plus bas
  du relief et du lit creusé (`level − TERRAIN_WATER_DEPTH_M`, comme le terrain de
  `src/scene/terrain/`) ; ailleurs le relief. Chaque pile descend `PIER_EMBED_M` (0,5 m)
  sous le point le plus bas du fond sous son emprise : **aucune pile ne flotte**. Une pile
  de tablier dont la hauteur libre est sous 1 m n'est pas construite (tablier au ras du sol).
- **Arches** : clé à `crownThickness` sous le tablier ; naissances au moins 0,3 m au-dessus
  du plus bas de l'eau dessinée ou du sol sous l'ouverture. Faute de place pour la forme
  voulue, l'arche est surbaissée ; sous 1 m de flèche, l'ouverture est murée jusqu'au fond
  (travée de rive au ras de la berge). Formes (`archProfile`) : plein cintre ; brisée
  (deux arcs centrés sur la ligne des naissances si la flèche dépasse la demi-ouverture,
  sinon arc brisé surbaissé, chaque moitié tendue sur sa corde) ; surbaissée.
- `group.userData.bridgeList` : pour chaque pont, ses chemins OSM, sa structure, ses piles
  (pied, tête, emprise), ses ouvertures (forme, naissances, clé), l'altitude des bouts
  du tablier, son axe (`axis`) et sa demi-largeur praticable entre les parapets
  (`walkHalfWidth`), pour marcher dessus en vue piéton (`src/scene/navigation/`).

## Pont-Vieux d'Albi (`pontVieux.ts`)

**Identification** (`isPontVieux`, sur un chemin `bridge=*`) : `wikidata` décide seul s'il
est présent (Q3396772) ; sinon `ref:mhs` (PA00095481) ; sinon `wikipedia`
(« fr:Pont Vieux (Albi) ») ; sinon le nom (« Pont Vieux », « Pont-Vieux »…) **et** la
position, à moins de 150 m du pont réel (`geoFrame` requis). Le nom seul ne suffit pas :
il y a un Pont Vieux à Montauban, sur le Tarn aussi. Dans OSM (novembre 2026), le chemin
34007318 porte `name=Pont Vieux`, `wikidata`, `ref:mhs` et `wikipedia`, mais ni
`bridge:structure` ni matériau.

**Modèle**, posé sur la chaîne OSM réelle (152,7 m, deux nœuds) :

| Grandeur | Valeur | Source |
|---|---|---|
| Longueur | ~150 m (151 m selon Structurae) ; le tracé OSM fait 152,7 m et c'est lui qui est utilisé | [Wikipédia, « Pont Vieux (Albi) »](https://fr.wikipedia.org/wiki/Pont_Vieux_(Albi)) : « un pont long de 150 mètres » ; [Structurae](https://structurae.net/structures/pont-vieux-d-albi) (extrait de recherche : 151 m, 9 travées, plus grande travée 21,40 m ; page non lisible directement) |
| Arches | 8 : 7 brisées (« ogivales »), 1 en plein cintre « à la tête du pont » | [Mérimée PA00095481](https://pop.culture.gouv.fr/notice/merimee/PA00095481) : « huit arches dont sept de forme ogivale et une en plein cintre, située à la tête du pont » |
| Avant-becs | triangulaires, des deux côtés de chaque pile, chaperon incliné ; saillie 3 m, sommet à 60 % de la flèche des arches voisines (estimations) | Mérimée : piles « avec éperon en avant » vers l'amont ; Wikipédia : avant-becs retaillés et arrière-becs prolongés en 1820 |
| Matériau, couleur | brique : `PALETTE.monument` | Wikipédia : pont en pierre « revêtu de briques » ; Mérimée : élargi en briques |
| Hauteur au-dessus de l'eau | **non publiée** dans ces sources : elle vient du relief. Sur le centre d'Albi (RGE ALTI), tablier à 149,0 m (rive gauche, sud) et 147,6 m (rive droite, nord), eau dessinée à ~139 m : 9 à 10 m | mesure gentown |
| Piles | 4,5 m d'épaisseur, 0,5 m de saillie sur les parements (estimations) | — |
| Largeur | 7,5 m (estimation : une voie, deux trottoirs, parapets ; OSM `lanes=1` donnerait 3,25 m) | — |
| Arches brisées | flèche voulue 1,15 demi-ouverture ; clé à 1,2 m sous le tablier (1 m d'épaisseur) ; parapets de 1 m | estimations |

Ouvertures égales (≈ 15,2 m avec ces piles) : une simplification, Structurae donnant une
plus grande travée de 21,40 m. La tête en plein cintre est placée au bout **nord** (rive
droite, la Madeleine) : Mérimée ne dit pas laquelle, **ce choix n'est pas vérifié**.
Avec 9 à 10 m sous le tablier, les arches brisées sont des arcs brisés surbaissés, et la
tête en plein cintre (7,6 m de demi-ouverture pour 6,2 m de place) devient surbaissée.

## Fichiers

- `buildGround.ts`, `roads.ts`, `water.ts`, `vegetation.ts` : construction.
- `bridges.ts` : ponts (chaînes, structure, piles, arches, tablier fermé).
- `pontVieux.ts` : identification et modèle du Pont-Vieux d'Albi.
- `solids.ts` : volumes fermés (prismes, tympans d'arche) et profils d'arche.
- `options.ts` : réglages et valeurs par défaut.
- `relief.ts` : lecture du relief, grille d'échantillonnage, nœuds dans une surface.
- `shapes.ts` : rubans, densification, triangulation, découpe par la grille.
- `simplify.ts` : simplification Douglas-Peucker.
- `mesh.ts` : accumulation des triangles, meshes, couleurs et convention `userData`.
- `ground.fixtures.ts` : objets OSM et reliefs factices pour les tests.
