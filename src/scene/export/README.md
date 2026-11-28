# src/scene/export

Export de la vue cadrée, **première moitié** : les facettes de la ville visibles dans le
cadre (`appState.exportFrame`, voir `src/scene/exportFrame/README.md`), chacune un
polygone fermé projeté en **millimètres sur la pièce**, avec sa catégorie, son origine et
sa profondeur. C'est la sortie intermédiaire de l'export SVG : l'écriture du fichier et le
traitement des parties cachées (recouvrements) viennent à l'étape suivante.

```ts
import { collectFacets, collectFacetsAsync } from './scene/export';

const frame = appState.get().exportFrame!;
const facets = collectFacets(city, frame);           // ExportFacet[]
// ou, sans figer l'interface sur une grande ville :
const { facets, stats } = await collectFacetsAsync(city, frame, { signal, onProgress });
```

`city` est le groupe « ville » (`buildCity`), ou ses meshes déjà lus (`facetSourcesOf`).
Tout est pur : ni DOM ni WebGL (tests Vitest dans Node).

**Bâtiments du cadre au niveau complet** : avec le groupe de `buildCity`, la collecte lit
la **version d'export du cadre** (`buildExportCity`, `src/scene/city/exportCity.ts`) : en
Détaillé (`frame.detail`, sinon le niveau de la ville), tous les bâtiments vus dans le cadre
ont façades et petits volumes, même ceux que le détail par proximité affiche en version
légère ; ils sont construits pour l'occasion puis libérés, la ville affichée n'est pas
touchée. Résultat identique à celui d'une ville détaillée partout (testé). `options.completeBuildings:
false` lit la ville telle qu'affichée. `stats.exportCity` dit combien de bâtiments ont été
construits ou repris, `stats.timings.prepareMs` combien de temps.

## `ExportFacet`

| Champ | Sens |
|---|---|
| `id` | rang dans la liste |
| `facet` | numéro du polygone 3D d'origine ; une facette coupée en plusieurs morceaux par le cadre donne plusieurs `ExportFacet` de même `facet` |
| `category` | `maison`, `immeuble`, `monument`, `route`, `eau`, `vegetation`, `relief` (`userData.category`) |
| `source` | `batiments`, `osm`, `relief` (`userData.source`) |
| `kind` | sol OSM : `routes`, `ponts`, `pont-vieux`, `surfaces`, `cours-d-eau`, `arbres`, `troncs`… |
| `buildingId` | bâtiments et monuments : identifiant IGN (`cleabs`) |
| `monumentName` | monument à modèle détaillé (« Cathédrale Sainte-Cécile d'Albi »), ou `Pont-Vieux` |
| `part` | bâtiments du mode Détaillé : `ouverture` pour le fond et les tableaux d'une fenêtre, d'une porte, d'une vitrine ou de la fenêtre d'une lucarne ; `cheminee`, `lucarne`, `balcon`, `devanture` (bandeau d'enseigne) pour les petits volumes (`userData.facetParts` du mesh) ; la catégorie reste celle du bâtiment. Absent sinon |
| `normal` | normale unitaire (scène), tournée vers la caméra |
| `polygon3d` | le polygone 3D **entier**, avant découpe (scène, m) : `outer` trigonométrique vu de devant, `holes` dans l'autre sens |
| `outer`, `holes` | le morceau sur la pièce : points `{ x, y, depth }` |
| `depth` | `{ min, max, mean }` des sommets du morceau (m) |
| `areaMm2` | aire sur la pièce (mm²) |
| `clipped` | vrai si le morceau a été découpé (bord du cadre, plan proche ou lointain) |
| `triangles` | triangles de la ville fusionnés dans le polygone |

**Sur la pièce** : `x` vers la droite, `y` vers le bas, en mm, origine en haut à gauche,
`0 ≤ x ≤ format.widthMm`, `0 ≤ y ≤ format.heightMm` (cf. le contrat `exportFrame`).
Anneaux fermés implicitement (le premier point n'est pas répété). Le contour tourne dans le
sens trigonométrique **tel qu'on le voit** (aire signée négative dans ce repère à `y`
descendant), les trous dans l'autre sens : directement utilisable en `<path>` SVG.

**Profondeur** : distance à la caméra **le long du regard** (m), en perspective comme en
orthographique (`−z` dans le repère de la caméra), entre `camera.near` et `camera.far`.
Chaque sommet a la sienne ; un sommet créé par une découpe (sur le bord du cadre, un coin)
reçoit la profondeur exacte du plan de la facette sous ce point. Le plan d'une facette
(`normal · P = normal · polygon3d.outer[0]`) donne la profondeur en tout point
(`ExportView.depthOnPlane`) : de quoi trier ou calculer les parties cachées.

Ordre : celui des meshes de la ville (relief, bâtiments, routes, eau, végétation), **non
trié** par profondeur.

## Étapes

1. **Lecture** (`sources.ts`, `facetSourcesOf`) : meshes visibles qui portent une
   catégorie (un mesh dessiné par morceaux, `geometry.groups` et matériau en tableau : seuls
   ses morceaux visibles, comme à l'écran) ; positions passées dans la scène (matrice du mesh), géométrie dés-indexée si
   besoin, attributs `facetIndex` et `buildingIndex`, `buildingIds`, `modelNames`. Des
   tableaux simples, copiés : transférables à un Worker si un jour il le faut.
2. **Triangles vus** (`merge.ts`, `visibleTriangles`) : on écarte les triangles
   - **tournés vers l'arrière** selon la caméra du cadrage : en perspective, normale
     opposée au vecteur triangle → caméra ; en orthographique, normale opposée au
     regard. Une face vue par la tranche (cosinus < 10⁻⁶) part aussi ;
   - **hors du volume de vue** : entièrement d'un même côté d'un des six plans (gauche,
     droite, bas, haut du cadre, proche, lointain).
3. **Fusion en facettes** (`merge.ts`), après soudure des sommets identiques :
   - **bâtiments et monuments** : un polygone par `facetIndex` (un mur, un pan de toit, un
     côté de tourelle) ;
   - **terrain, routes, eau, végétation** (pas de numéro de facette) : croissance de
     région sur les triangles **adjacents** (arête commune) et **coplanaires** : normale à
     moins de **0,5°** et sommets à moins de **2 cm** du plan du triangle de départ
     (`DEFAULT_MERGE_TOLERANCES`, réglable : `options.tolerances`). Comparer au départ
     (et non au voisin) empêche une pente qui tourne doucement de devenir une seule
     facette gauche. 0,5° : même teinte à l'écran, pas de différence dans le bois ;
     2 cm : bien sous la surélévation des routes (30 cm) et de l'eau (20 cm), deux couches
     superposées ne fusionnent jamais.
   - **Contour** (`rings.ts`, `boundaryRings`) : les arêtes intérieures (parcourues dans
     les deux sens) disparaissent, les autres sont chaînées en anneaux ; en un sommet où
     deux morceaux se touchent, on tourne dans le sens horaire depuis l'arête d'arrivée :
     chaque anneau reste simple. Sommets alignés retirés, trous rattachés à leur contour.
   - **Jamais de polygone dégénéré** : un groupe dont le contour n'est pas propre (sommet
     posé sur l'arête d'un voisin, triangles superposés, pointe d'épaisseur nulle, aire
     des anneaux différente de celle des triangles) n'est pas fusionné ; chacun de ses
     triangles devient une facette (`stats.fallbackGroups`).
4. **Découpe et projection** (`project.ts`), avec `clipPolygonToBox` (Weiler-Atherton sur
   un rectangle, `src/scene/buildings/clip.ts`) : un polygone concave qui sort et rentre
   donne plusieurs morceaux **fermés**, sans arête aller-retour le long du bord ; un trou
   coupé par le bord devient une encoche.
   - plans **proche et lointain** : dans le plan de la facette, en coordonnées
     (profondeur, autre axe du plan), où ils sont deux droites ;
   - projection par la caméra de `cameraFromExportFrame` (`view.ts`, `ExportView`) ;
   - **bords du cadre** : sur le carré [−1, 1]² des coordonnées normalisées, puis passage
     en mm (`u = (x + 1) / 2 × largeur`, `v = (1 − y) / 2 × hauteur`).
   - Les miettes de découpe (moins de 10⁻⁶ mm²) sont ignorées.

## Mesures (27/11/2026, Node 26, données réelles d'Albi)

Zone de 3 km × 3 km centrée sur 2.1426, 43.9285 (16 672 bâtiments, relief 603 × 601
nœuds, OpenStreetMap) : ville de **469 097 triangles** (construite en 0,85 s). Cadrages
faits comme dans l'application (fenêtre 1 600 × 900, champ 50°, A3 paysage) : la vue
d'ensemble d'arrivée (`frameExtent`), et la cathédrale Sainte-Cécile vue du nord-ouest
(depuis le Tarn), 30° de plongée.

| Cadrage | Triangles vus | Polygones après fusion | Facettes (découpées) | Temps |
|---|---|---|---|---|
| Ensemble, perspective (1 cm ≈ 67 m) | 273 022 | 151 351 (86 replis) | 151 327 (1 442) | 0,97 s (fusion 0,64, projection 0,31) |
| Ensemble, orthographique | 260 752 | 141 018 (74 replis) | 141 005 (1 288) | 0,84 s |
| Cathédrale, perspective (1 cm ≈ 4,7 m) | 14 200 | 7 454 | 7 445 (985) | 0,11 s |
| Cathédrale, orthographique | 5 689 | 3 140 | 3 138 (479) | 0,07 s |

Vue d'ensemble en perspective, par catégorie : relief 49 865, végétation 24 921, eau 263,
route 30 607, maison 27 179, immeuble 17 765, monument 727. La fusion divise le nombre de
polygones par 1,8 environ : un mur (2 triangles) devient un quadrilatère, les toits plats
un seul polygone, l'eau quelques grands polygones ; le relief réel (RTIN, pente partout)
fusionne peu. Les replis (moins de 0,1 % des groupes) sont des jonctions en T des routes
et du terrain.

**Interface** : environ 1 s pour la plus grande vue, c'est sensible ; `collectFacetsAsync`
rend la main après chaque mesh et tous les 2 000 polygones projetés : **171 ms au plus**
sans rendre la main sur la vue d'ensemble (la fusion du plus gros mesh), 1,8 s au total.
Un Worker n'est pas nécessaire à ce stade ; les données lues (`FacetSourceMesh`) sont
déjà des tableaux transférables si la ville grandit (6 km : environ 3 fois plus de
triangles).

Vérifié aussi à l'œil : les facettes de la vue de la cathédrale, peintes dans l'ordre de
leur profondeur moyenne, redonnent la vue 3D (clocher, contreforts, toits ; parallèles
restées parallèles en orthographique).

Pour refaire les mesures (réseau : IGN et Overpass) :

```sh
GENTOWN_MESURES_ALBI=1 GENTOWN_CACHE_DIR=/tmp/gentown npx vitest run src/scene/export/collectFacets.albi.test.ts
```

## Bâtiments du mode Détaillé

Vérifié (`collectFacets.detail.test.ts`, ville synthétique avec rues et commerces, détail par
proximité autour d'un coin, donc presque tout le cadre complété pour l'export) : chaque fenêtre,
porte, vitrine (`ouverture`), cheminée, lucarne, balcon, bandeau de devanture, corniche et
soubassement donne des facettes **planes** (sommets à moins de 1 mm du plan) et **fermées**, de
la **catégorie du bâtiment**, avec leur sous-partie `part`. La fusion se fait par numéro de
facette (`facetIndex`) : le fond d'une fenêtre (en retrait de 15 cm) n'est jamais fusionné avec
le mur, qui garde ses trous.

Cadrage A4 paysage (perspective, 1 600 × 900, 35° de plongée, à 260 m) de la cathédrale
Sainte-Cécile et du bas de la rue Sainte-Cécile, Node 26, données réelles
(`src/scene/city/proximity.albi.test.ts`) :

| Zone | Mode | Facettes | Sous-parties | Extraction |
|---|---|---|---|---|
| 1 km | Simple | 6 227 | — | 0,10 s |
| | Détaillé | 22 661 | 10 394 ouvertures, 2 216 balcons, 321 devantures, 249 cheminées, 18 lucarnes | 0,42 s |
| 3 km | Simple | 6 305 | — | 0,16 s |
| | Détaillé, point visé au centre | 22 739 | idem | 0,59 s (dont 12 ms de préparation) |
| | Détaillé, point visé à 1,8 km (cadre hors des tuiles détaillées) | 22 739 (7 237 telles qu'affichées) | idem | 0,92 s, dont 0,50 s pour compléter 451 bâtiments |
| 6 km | Simple | 6 694 | — | 0,31 s |
| | Détaillé, point visé au centre | 23 128 | idem | 0,96 s |
| | Détaillé, point visé à 2,1 km | 23 128 (7 626 telles qu'affichées) | idem | 1,2 s, dont 0,39 s pour compléter 476 bâtiments |

Le Détaillé multiplie les facettes du cadre par 3,6 ; l'extraction reste sous 1,3 s (et
`collectFacetsAsync` rend la main pendant la construction des bâtiments, en tranches).

## Limites connues

- **Parties cachées** non traitées : une facette cachée derrière un bâtiment est rendue
  (étape suivante). Les volumes qui se recoupent (tourelle engagée dans un mur, bâtiments
  mitoyens) aussi.
- La fusion ne passe que par des arêtes communes **aux mêmes sommets** : deux triangles
  coplanaires séparés par une jonction en T restent deux facettes.
- Un polygone fusionné avec tolérance n'est pas rigoureusement plan (2 cm au plus) : sa
  projection reste exacte sommet par sommet ; la profondeur d'un sommet créé par découpe
  est celle du plan moyen.

## Fichiers

- `collectFacets.ts` : `collectFacets`, `collectFacetsWithStats`, `collectFacetsAsync`,
  type `ExportFacet`.
- `sources.ts` : `facetSourcesOf`, lecture des meshes de la ville.
- `merge.ts` : triangles vus, soudure, fusion en polygones plans, tolérances.
- `rings.ts` : contours d'une union de triangles, nettoyage des anneaux.
- `project.ts` : découpe (proche, lointain, cadre), projection en mm, profondeurs.
- `view.ts` : `ExportView`, la caméra du cadrage pour le calcul.
- `export.fixtures.ts` : cadrages et meshes de test (cube, grilles).
- `collectFacets.albi.test.ts` : mesures sur les données réelles (ignoré par défaut).
- `collectFacets.detail.test.ts` : facettes des bâtiments du mode Détaillé (sous-parties, plans, creux).
