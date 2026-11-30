# src/scene/export

Export de la vue cadrée (`appState.exportFrame`, voir `src/scene/exportFrame/README.md`) en
**fichier SVG** :

1. **facettes** (`collectFacets`) : les facettes de la ville visibles dans le cadre, chacune
   un polygone fermé projeté en **millimètres sur la pièce**, avec sa catégorie, son origine
   et sa profondeur ;
2. **parties cachées** (`removeHiddenParts`) : chaque facette découpée par celles qui sont
   devant elle, aucune forme n'en recouvre une autre ;
3. **fichier** (`writeSvg`, `exportSvg`) : un polygone fermé par morceau visible, rangé par
   catégorie, en mm (voir « Export SVG » plus bas). Bouton « Exporter en SVG » du panneau
   de cadrage.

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

## Export SVG

Le fichier SVG est la **sortie clé** : le programme de l'ébéniste l'ouvre et applique ses
couleurs selon les catégories et les formes.

```ts
import { exportSvg } from './scene/export/svgExport';   // chargé à la demande (Clipper)

const { svg, fileName, stats } = await exportSvg(city, appState.get().exportFrame!, {
  mode: 'visible',          // défaut ; 'empile' : facettes entières, de l'arrière vers l'avant
  colorPreview: false,      // aperçu en couleurs (palette de la vue 3D)
  strokeWidthMm: 0.1,       // épaisseur du trait
  minAreaMm2: 0.05,         // miettes supprimées
  commune: appState.get().commune,
  signal, onProgress,       // (fraction, étape) ; AbortError si annulé
});
// buildSvg(facets, frame, options) : la même chose, d'un seul tenant, à partir des facettes.
```

Étapes : facettes du cadre (`collectFacetsAsync`) → parties cachées
(`removeHiddenPartsAsync`, mode `visible`) ou tri de l'arrière vers l'avant (`empile`) →
écriture (`writeSvg`). Tout est pur (tests Vitest dans Node, sans WebGL ni DOM) ; le
téléchargement est dans `src/ui/svgExportSection.ts`.

### Parties cachées (`hidden.ts`)

**Aucune forme du fichier n'en recouvre une autre.** Chaque facette est découpée par
celles qui sont devant elle ; seules les parties visibles restent.

- **Devant ou derrière, point par point.** Pour une facette plane, la « proximité »
  `k(x, y)` de son plan est une fonction **affine** de la position sur la pièce
  (`ExportView.planeNearness`) : `−profondeur` en orthographique, `1 / profondeur` en
  perspective (l'inverse de la profondeur d'un plan est affine en coordonnées écran). Une
  facette `B` est donc devant `A` sur un **demi-plan** de la pièce, `k_B − k_A > 0`, dont
  la frontière est l'image de la droite d'intersection des deux plans.
- **Partie visible** de `A` = `A − ⋃ (B ∩ demi-plan où B est devant A)`, par opérations
  booléennes de polygones (Clipper). C'est exact pour des facettes qui **se traversent**
  (tourelle engagée dans un mur, toits mitoyens, pente du relief sous un pont) : pas
  d'ordre de tri global, pas d'erreur de l'« algorithme du peintre » (testé : deux plans
  en X, chacun visible exactement là où il est devant).
- **Élimination précoce** : grille sur la pièce (boîtes englobantes) ; une facette qui
  commence derrière la fin de `A` est ignorée ; sur la zone commune des deux boîtes, la
  différence `k_B − k_A` (affine) est testée aux quatre coins : `B` entièrement devant est
  prise telle quelle, entièrement derrière est ignorée, sinon coupée par la droite
  (Sutherland-Hodgman). Les facettes sont traitées de l'avant vers l'arrière ; la relation
  « devant » étant transitive point par point, une facette **entièrement cachée** ne sert
  plus d'occultant (ce qu'elle cacherait l'est déjà par ce qui la cache). Une facette plus
  petite que le seuil des miettes n'est pas découpée (il ne peut rien en rester), mais
  occulte toujours. (Essayé et écarté : ne faire occulter une facette traitée que par sa
  partie visible ; même résultat, mais 40 % plus lent sur Albi, les contours visibles étant
  plus compliqués.)
- **Par lots** : `A − (lot 1) − (lot 2)…` (3 000 sommets d'occultants par lot) : même
  résultat, mais chaque opération reste courte, on s'arrête dès que tout est caché, et les
  occultants qui ne touchent plus la boîte du reste sont sautés. La surface du Tarn, derrière
  9 800 occultants, passait de 0,7 s d'un bloc à des étapes de moins de 80 ms.
- **Tranches** (`removeHiddenPartsAsync`) : pause toutes les 25 ms (entre deux facettes ou
  deux lots), annulable, avancement. Pas de Web Worker : les tranches suffisent (mesures
  ci-dessous) et les facettes viennent de la ville three.js, sur le fil principal.

**Tolérances** (`DEFAULT_HIDDEN_PARTS_OPTIONS`) :

- **grille de calcul : 0,01 mm** (`CLIPPER_SCALE = 100` unités par mm), la précision du
  fichier. Clipper calcule en **entiers** : pas de cas dégénéré « presque colinéaire ». Un
  sommet créé par une découpe est arrondi au centième : deux morceaux voisins peuvent
  s'écarter de 0,005 mm le long de leur bord commun (recouvrement ou jour de moins de
  0,01 mm × la longueur du bord, testé) ;
- **égalité de profondeur : 1 mm** (`depthToleranceM`) : deux plans plus proches que cela
  sont départagés par l'ordre d'entrée (la facette venue plus tard est devant : routes et
  eau sur le relief, comme à l'écran) ;
- **miettes : 0,05 mm²** (`minAreaMm2`, réglable) : morceaux visibles et trous plus petits
  supprimés. Un trou supprimé est bouché par sa facette : rien ne se recouvre pour autant,
  ce qu'on voyait par lui étant lui-même une miette.

### Fichier SVG (`svg.ts`)

Écriture volontairement simple et regroupée (`writeSvgDocument`) pour l'adapter au
programme de l'ébéniste quand on aura un exemple de fichier qu'il lit. Même entrée → même
fichier, octet pour octet (testé).

```xml
<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="297mm" height="210mm" viewBox="0 0 297 210">
<title>gentown – Albi – A4 paysage</title>
<desc>Commune : Albi (INSEE 81004)
Zone (WGS84, ouest, sud, est, nord) : …
Date de l’export : 2026-11-30T12:00:00.000Z
Format : A4 paysage (297 × 210 mm)
Projection : orthographique
Niveau de détail : Simple
Échelle : 1 cm ≈ 8,6 m (1:860)
Contenu : parties visibles seulement, aucune forme n’en recouvre une autre
Données : Bâtiments et relief : © IGN – BD TOPO®, RGE ALTI® (…) ; Rues, eau, végétation : © les contributeurs d’OpenStreetMap, ODbL (…)</desc>
<metadata>
<gentown:export xmlns:gentown="urn:gentown:export-svg:1" version="1" commune="Albi" code-insee="81004"
  zone="2.13640,43.92400,2.14880,43.93300" date="…" cadrage="…" format="A4 paysage" largeur-mm="297"
  hauteur-mm="210" projection="orthographique" detail="simple" echelle="1 cm ≈ 8,6 m (1:860)"
  mode="visible" unites="mm" attributions="…"/>
</metadata>
<g id="dessin" fill="none" stroke="#000000" stroke-width="0.1" stroke-linejoin="round" stroke-linecap="round">
<g id="relief" data-categorie="relief">
<polygon class="relief" data-categorie="relief" data-type="terrain" data-facette="12" points="0,183.6 4.12,180.05 …"/>
…
</g>
<g id="vegetation" data-categorie="vegetation">…</g>
<g id="eau" data-categorie="eau">…</g>
<g id="route" data-categorie="route">…</g>
<g id="maison" data-categorie="maison">…</g>
<g id="immeuble" data-categorie="immeuble">…</g>
<g id="monument" data-categorie="monument">
<polygon class="monument" data-categorie="monument" data-type="toit" data-id="BATIMENT0000000…" data-nom="Cathédrale Sainte-Cécile d&apos;Albi" data-facette="4711" points="…"/>
</g>
</g>
</svg>
```

- **Unités** : `width`/`height` en mm au format de la pièce, `viewBox` en mm (origine en
  haut à gauche, y vers le bas) : une unité = 1 mm. Coordonnées **arrondies au centième de
  mm**, sans zéros inutiles (`12`, `12.5`, `12.34`).
- **Formes** : un élément par **morceau visible** ; une facette visible en plusieurs
  morceaux donne plusieurs éléments (même `data-facette`). Contour seul : `<polygon>`
  (fermé implicitement, premier point non répété). Morceau **à trous** : `<path
  fill-rule="evenodd" d="M… L… Z M… L… Z">`, contour puis trous, chaque sous-chemin fermé par
  `Z`. Choix : un élément = une surface d'un seul tenant, que le programme peut colorer ou
  découper telle quelle ; `<polygon>` dès que possible (le plus simple à lire). Contour dans
  le sens trigonométrique tel qu'on le voit, trous dans l'autre sens (inutile avec
  `evenodd`, mais cohérent avec `ExportFacet`).
- **Catégories** : un `<g id="…" data-categorie="…">` par catégorie, **toujours tous
  présents** (éventuellement vides), dans l'ordre fixe `relief`, `vegetation`, `eau`,
  `route`, `maison`, `immeuble`, `monument` (`SVG_CATEGORY_ORDER` = `SCENE_CATEGORIES`).
  Sur chaque élément : `class` et `data-categorie` (la catégorie), `data-type` (sous-type),
  `data-id` (identifiant IGN du bâtiment ou du monument) et `data-nom` (nom du monument)
  quand ils existent, `data-facette` (numéro de la facette 3D d'origine).
- **`data-type`** (`facetType.ts`, en français sans accents) : bâtiments et monuments `mur`,
  `toit`, `dessous` (selon la normale), ou leur sous-partie du mode Détaillé `ouverture`
  (fond et tableaux d'une fenêtre, d'une porte ou d'une vitrine : la géométrie ne dit pas
  laquelle), `cheminee`, `lucarne`, `balcon`, `devanture` ; `terrain` ; `route`, `pont`
  (dont le Pont-Vieux, catégorie `monument`) ; `plan-d-eau`, `cours-d-eau` ;
  `espace-vert`, `arbre`, `tronc`.
- **Pas de couleur imposée** : `fill="none"`, trait noir `stroke-width="0.1"` (mm,
  réglable), `stroke-linejoin="round"`, posés **une fois** sur `<g id="dessin">` et hérités
  (fichier plus léger). Si le programme ne gère pas l'héritage, c'est dans
  `writeSvgDocument` qu'il faut les recopier sur chaque élément.
- **Aperçu en couleurs** (option, désactivée par défaut) : `fill` de la palette
  (`src/scene/palette.ts`) sur chaque groupe de catégorie, celle du sous-type sur l'élément
  (troncs).
- **Métadonnées** : `<title>`, `<desc>` lisible, et `<metadata>` avec un élément
  `gentown:export` dont les attributs reprennent chaque valeur (espace de noms
  `urn:gentown:export-svg:1`).
- **Nom du fichier** : `gentown-<commune>-<date>-<format>.svg`, par exemple
  `gentown-albi-2026-11-30-a4-paysage.svg` ; pièce sur mesure : `…-600x400mm.svg`.

**Option « Facettes empilées »** (`mode: 'empile'`) : facettes **entières**, sans découpe,
triées de l'arrière vers l'avant (profondeur moyenne décroissante, puis profondeur
maximale, puis rang) : le dessin est juste à l'écran par l'ordre du peintre, mais les
parties cachées restent dans le fichier (et l'ordre moyen peut se tromper sur des facettes
qui se traversent). Même balisage par élément, mais **un seul groupe**
`<g id="facettes-empilees" data-ordre="arriere-vers-avant">` : regrouper par catégorie
casserait l'ordre du peintre. Plus rapide (pas de calcul de parties cachées).

### Interface (`src/ui/svgExportSection.ts`)

Section « Export SVG » du panneau de cadrage, sous « Valider le cadrage » : contenu
« Visible seulement (recommandé) » / « Facettes empilées », case « Aperçu en couleurs »,
bouton **« Exporter en SVG »** (actif quand un cadrage est validé et la ville prête), barre
de progression avec l'étape en cours et bouton « Annuler », puis compte rendu (« … :
9 354 polygones, 13 720 facettes entièrement cachées retirées, 2,0 Mo, en 4,9 s. ») et
téléchargement. Le module d'export et Clipper sont **chargés à la demande** (morceau à part
du build). Changer de cadrage, de ville ou quitter le cadrage annule l'export en cours.
Textes et état d'affichage purs, testés : `svgExportModel.ts`.

### Dépendance : Clipper (`clipper-lib`)

`clipper-lib` 6.4.2 : la traduction JavaScript de **Clipper** d'Angus Johnson, la
bibliothèque de référence des opérations booléennes de polygones (très utilisée en CAO et
en découpe). Choisie parce qu'elle calcule en **coordonnées entières** (robuste : pas
d'échec sur les cas presque dégénérés qu'on rencontre forcément sur 50 000 facettes) ; sans
dépendance, licence Boost (libre), environ 200 000 téléchargements par semaine ; environ 125 Ko (37 Ko compressé, avec le code de l'export)
minifié, chargé seulement au moment d'exporter. Les bibliothèques en virgule flottante
(`polygon-clipping`, `martinez-polygon-clipping`) ont des échecs connus sur les cas limites.
Types : `@types/clipper-lib` (développement). Accès : `clipper.ts` (le paquet est en
CommonJS).

### Mesures (30/11/2026, Node 26, données réelles d'Albi)

Zone de 1 km × 1 km centrée sur 2.1426, 43.9285 (2 115 bâtiments). Cadrage A4 paysage relevé
dans le navigateur (cathédrale, palais de la Berbie, Pont-Vieux, du sud-est,
`svgExport.albi.test.ts`), et le même rapproché 2,5 fois. « Facettes » : sortie de
`collectFacets` ; « Tranche max » : plus longue durée sans rendre la main de
`removeHiddenPartsAsync`.

| Cadrage | Facettes (collecte) | Visibles / cachées | Parties cachées | Tranche max | Éléments, taille | Empilées : éléments, taille |
|---|---|---|---|---|---|---|
| Simple, perspective, 1 cm ≈ 17 m | 11 852 (0,15 s) | 7 292 / 4 560 | 1,1 s | 46 ms | 7 852, 1,41 Mo | 11 574, 1,78 Mo |
| Simple, perspective, 1 cm ≈ 6,9 m | 3 454 (0,05 s) | 1 839 / 1 615 | 0,32 s | 59 ms | 2 001, 0,35 Mo | 3 406, 0,51 Mo |
| Simple, orthographique, 1 cm ≈ 17 m | 10 753 (0,09 s) | 6 788 / 3 965 | 0,97 s | 50 ms | 7 332, 1,31 Mo | 10 578, 1,65 Mo |
| Simple, orthographique, 1 cm ≈ 6,9 m | 2 850 (0,03 s) | 1 626 / 1 224 | 0,21 s | 25 ms | 1 735, 0,30 Mo | 2 824, 0,42 Mo |
| Détaillé, perspective, 1 cm ≈ 17 m | 52 532 (0,66 s) | 16 641 / 35 891 | 8,8 s | 95 ms | 17 434, 3,84 Mo | 31 897, 6,09 Mo |
| Détaillé, perspective, 1 cm ≈ 6,9 m | 8 676 (0,30 s) | 3 561 / 5 115 | 1,8 s | 39 ms | 3 799, 0,77 Mo | 8 360, 1,52 Mo |
| Détaillé, orthographique, 1 cm ≈ 17 m | 49 999 (0,53 s) | 14 924 / 35 075 | 7,5 s | 113 ms | 15 659, 3,39 Mo | 27 699, 5,35 Mo |
| Détaillé, orthographique, 1 cm ≈ 6,9 m | 9 017 (0,26 s) | 3 606 / 5 411 | 1,7 s | 42 ms | 3 812, 0,79 Mo | 8 617, 1,61 Mo |

Les opérations booléennes font 85 à 90 % du calcul ; l'écriture du fichier, moins de 0,13 s.
En Détaillé sur une vue large, deux facettes sur trois sont entièrement cachées (façades
arrière, cours) et les fenêtres lointaines sont des miettes : le fichier « visible » a moins
d'éléments que l'« empilé » et pèse 40 % de moins. Avant le traitement par lots et
l'abandon des facettes plus petites que le seuil, le pire cas prenait 18 s, dont 0,7 s d'un
bloc.

Vérifié dans le navigateur (`npm run dev`, Chromium, Albi 1 km, A4 paysage, perspective,
cadrage cathédrale – Berbie – Pont-Vieux, 1 cm ≈ 12 m) : Simple, 4 317 polygones, 749 Ko,
1,0 s ; Détaillé, 9 354 polygones, 2,0 Mo, 4,9 s, **57 ms au plus entre deux images**
pendant le calcul ; « Annuler » à 35 % : « Export annulé. », aucun fichier. Le SVG,
superposé au cadre, redonne exactement la vue (Tarn, île, Pont-Vieux, palais de la Berbie,
cathédrale, rues) ; perspective et orthographique, Simple et Détaillé (fenêtres, balcons,
arches du Pont-Vieux), en contours seuls et en aperçu couleurs. Un trait qui traverse l'eau
est la limite de deux surfaces d'eau de niveaux différents (deux facettes) : c'est la
géométrie.

Fichier d'exemple réel : `docs/exemples/` (voir son `README.md`).

Pour refaire les mesures (réseau : IGN et Overpass ; `GENTOWN_SVG_SORTIE=<dossier>` garde
les fichiers, `GENTOWN_SVG_CAS=detaille-perspective-x1` un seul cas) :

```sh
GENTOWN_MESURES_ALBI=1 GENTOWN_CACHE_DIR=/tmp/gentown npx vitest run src/scene/export/svgExport.albi.test.ts
```

## Limites connues

- **Format du programme de l'ébéniste** inconnu : le format écrit est celui recommandé
  (catégories en groupes et en attributs, `fill="none"`) ; à adapter dans
  `writeSvgDocument` quand on aura un fichier qu'il lit (styles recopiés sur chaque
  élément, `<path>` partout, autre nom d'attribut…).
- **Parties cachées** : à 0,01 mm près le long des bords communs (grille de calcul) ; deux
  plans à moins de 1 mm de profondeur l'un de l'autre sont départagés par l'ordre des
  meshes. Une facette fusionnée avec tolérance (2 cm au plus hors de son plan) est traitée
  comme plane (son plan moyen).
- Le **calcul des parties cachées** dure jusqu'à une dizaine de secondes sur une vue large
  en Détaillé (50 000 facettes), sans figer l'interface. Pas de Web Worker ; si la ville
  grandit, les facettes (des tableaux simples) pourraient lui être confiées.
- `data-type` `ouverture` ne distingue pas fenêtre, porte et vitrine (la géométrie
  exportée ne le dit pas).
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
- `hidden.ts` : parties cachées (`removeHiddenParts`, `removeHiddenPartsAsync`), tolérances.
- `clipper.ts` : accès à Clipper (`clipper-lib`).
- `facetType.ts` : sous-type d'une facette (`data-type`).
- `svg.ts` : écriture du fichier SVG (`writeSvg`, `writeSvgDocument`), format des nombres.
- `svgExport.ts` : export complet (`exportSvg`, `buildSvg`), facettes empilées, métadonnées,
  nom du fichier.
- `hidden.test.ts`, `svgExport.test.ts` : parties cachées et fichier (Vitest, sans WebGL).
- `svgExport.albi.test.ts` : mesures de l'export sur Albi (ignoré par défaut).
- `svgExample.albi.test.ts` : refait le fichier d'exemple de `docs/exemples/` (ignoré par défaut).
