# src/scene/monuments

Monuments connus remplacés par un **modèle low poly détaillé**, pour qu'ils restent
reconnaissables : la BD TOPO ne donne qu'une emprise et une hauteur à la gouttière, et la
cathédrale Sainte-Cécile d'Albi n'y est qu'un bloc de 38 m, sans son clocher de 78 m.

```ts
import { buildBuildings } from './scene/buildings';
import { monumentModels } from './scene/monuments';

const group = buildBuildings(buildings, heightmap, {
  zoneBounds,
  models: monumentModels({ frame: zoneData.frame }), // registre MONUMENTS par défaut
});
```

`buildCity` le fait déjà (`src/scene/city/buildCity.ts`). Pour désactiver les modèles :
`buildCity(zoneData, { monuments: false })` (ou `buildings: { models: null }`). Autre
registre : `buildCity(zoneData, { monuments: { registry: [...] } })`.

Modules purs : ni DOM ni WebGL, ils tournent dans Node (tests).

## Le mécanisme

1. **Registre** (`registry.ts`, `MONUMENTS`) : une `MonumentDefinition` par monument :
   `key`, `name`, `identify` (comment reconnaître son bâtiment BD TOPO), `axisBearing`
   (sens de l'axe du modèle), `absorbIds` (bâtiments BD TOPO modélisés avec lui),
   `category` (`monument` par défaut) et `build` (constructeur paramétrique).
2. **Identification** (`identify.ts`, `findMonumentBuilding`) :
   - d'abord par **identifiant IGN** (`identify.ids`, `cleabs`, stable d'une édition de la
     BD TOPO à l'autre) ;
   - sinon, **repli par position** : le bâtiment le plus proche du point `near`
     (`lon`, `lat`, `radius` m, distance au centre de son rectangle englobant) qui a l'une
     des `natures` IGN (comparées sans accents ni casse) et au moins `minArea` m². Le repli
     exige `natures` ou `minArea`, pour ne jamais prendre une maison voisine.
   - Un monument prend au plus un bâtiment, un bâtiment au plus un monument (ordre du
     registre).
3. **Pose** (`place.ts`) : le modèle est construit dans son repère (`x` le long de l'axe,
   `y` à gauche, `z` hauteur au-dessus du sol), **centré** sur le centre du rectangle
   orienté de l'emprise BD TOPO. Ce rectangle est orienté selon la **direction dominante
   des murs** (`dominantWallAngle` : côtés parallèles ou perpendiculaires à 3° près,
   pondérés par leur longueur), plus juste que le rectangle de surface minimale quand des
   tours rondes et une abside débordent (1,4° d'écart sur la cathédrale, soit 1 m aux
   extrémités). Le grand côté porte l'axe `x` ; `axisBearing` (degrés depuis le nord, sens
   horaire, 90 = est) ne fait que choisir entre ses deux sens. **L'emprise BD TOPO reste
   la référence de position et d'orientation** ; les dimensions viennent du modèle.
4. **Absorption** (`placeMonument`) : le modèle remplace aussi les bâtiments `absorbIds`
   présents et ceux, plus petits que le monument, dont le centre tombe dans l'emprise d'un
   de ses volumes (un porche saisi à part dans la BD TOPO). Ils ne sont pas construits
   (`stats.absorbed`).
5. **Construction** (`buildBuildings`, option `models`) : un bâtiment reconnu est
   construit avec les facettes du modèle au lieu de l'extrusion et du toit, **dans le mesh
   de sa catégorie, sous son identifiant IGN**. Sol et base sont calculés comme pour les
   autres bâtiments (`buildingGround`), sous l'**enveloppe convexe du modèle** : altitude
   IGN `altitude_minimale_sol` si elle est cohérente avec le relief, base 1 m sous le point
   le plus bas du relief. Le modèle reçoit `bottom = base − sol` (négatif) : les volumes
   posés au sol descendent jusque-là, rien ne flotte sur la pente.

### Convention commune, face → monument

Les facettes du modèle sont dans le mesh `buildings-monument` (`userData.category =
'monument'`, `userData.source = 'batiments'`, `MeshStandardMaterial` `flatShading`, couleur
`PALETTE.monument` de `src/scene/palette.ts`), avec les attributs `buildingIndex` et
`facetIndex` habituels : chaque facette du modèle est un polygone plan (un mur, un pan,
un côté de tourelle), un polygone fermé à l'export SVG. En plus :

- `mesh.userData.modelNames` : identifiant IGN → nom du modèle
  (`{ BATIMENT0000000339387174: "Cathédrale Sainte-Cécile d'Albi" }`) ;
- `buildingModelNameAtFace(mesh, faceIndex)` (`src/scene/buildings/faces.ts`) et
  `monumentAtFace(mesh, faceIndex)` → `{ id, name }` ou `null` ; `buildingIdAtFace` et
  `buildingTriangles` marchent comme pour tout bâtiment.
- `group.userData.stats` : `models` (bâtiments construits avec un modèle, comptés dans
  `built` et `byCategory`), `modelsAtEdge`, `absorbed`.

### Monument coupé par le bord de la zone

Un modèle n'est **jamais découpé**. Si l'emprise BD TOPO du bâtiment **ou** l'emprise du
modèle sort du rectangle de la zone (`zoneBounds`, celui de `buildCity`), le modèle n'est
pas construit : le bâtiment garde **le traitement actuel** (extrusion de l'emprise
découpée net sur le bord, toit plat), les bâtiments qu'il aurait absorbés sont construits
normalement, et `stats.modelsAtEdge` le compte. Le bloc de la ville reste net au bord ;
pour voir le modèle, il suffit d'élargir la zone. Sans découpe (`clipToZone: false` ou
pas de `zoneBounds`), le modèle est toujours construit.

## Boîte à outils low poly (`lowpoly.ts`)

Tous les volumes sont **fermés** (dessous compris), à **facettes planes**, normales vers
l'extérieur ; ce sont des `Solid` (`part`, `facets`, `footprint` : contour au sol). Les
anneaux au sol sont dans le sens trigonométrique.

| Fonction | Volume |
| -------- | ------ |
| `prism(part, ring, bottom, top)` | prisme droit sur un polygone (concave possible, sans trou) : la brique de base |
| `box(part, minX, minY, maxX, maxY, bottom, top)` | prisme rectangulaire aligné sur les axes |
| `gableRoof(part, a, b, halfWidth, eave, ridge)` | toit à deux pans, faîtage de `a` à `b`, pignons compris |
| `squareTower(part, center, halfSide, bottom, top, angle?)` | tour carrée |
| `roundTower(part, center, radius, sides, bottom, top)` | tour ronde à N côtés (un côté face à l'axe `x`) |
| `spire(part, center, radius, sides, bottom, top)` | flèche ou toit pyramidal à N côtés |
| `pyramid(part, ring, bottom, apex)` | pyramide sur un anneau quelconque vu « en étoile » depuis le sommet (toit en demi-cône d'une abside : sommet sur le diamètre) |
| `halfCylinder(part, center, radius, sides, facing, bottom, top)` | demi-cylindre à N côtés courbes (abside, chevet), bombé vers `facing` |
| `buttress(part, at, facing, radius, bottom, top, sides?)` | contrefort semi-circulaire contre un mur, enfoncé de 10 cm |
| `buttressRow(part, a, b, count, radius, bottom, top, sides?)` | rangée de contreforts régulière de `a` à `b`, bombés à droite de `a → b` (l'extérieur d'un contour trigonométrique) |
| `regularPolygon`, `halfDisk` | anneaux : polygone régulier, demi-disque |
| `mapSolid(solid, transform)` | transforme un volume (rotation, translation) |

Contrôles (`checks.ts`), pour les tests des modèles : `openEdges`/`isClosed` (chaque arête
a → b d'un triangle a son arête b → a), `signedVolume` (positif si les normales regardent
dehors), `facetPlanarityError`.

Les volumes d'un modèle peuvent se recouper (une tourelle engagée dans un mur) : chacun
reste fermé, la vue est juste ; l'export SVG devra masquer les facettes cachées, comme
pour deux bâtiments mitoyens.

## Ajouter un monument (Palais de la Berbie, collégiale Saint-Salvi…)

1. Repérer son bâtiment BD TOPO : identifiant `cleabs`, nature, emprise (dans la console
   du navigateur en développement : `gentown.appState.get().zoneData.buildings.buildings`),
   et les bâtiments voisins qui en font partie (porche, tour saisis à part).
2. Créer `src/scene/monuments/<ville>/<monument>.ts` sur le modèle de `albi/sainteCecile.ts` :
   - un objet de dimensions commenté, chaque chiffre marqué **source** (avec la référence
     dans ce README), **BD TOPO** (mesuré sur l'emprise) ou **estimé** ;
   - `build({ bottom })` : volumes de la boîte à outils dans le repère du modèle, **centré
     sur le centre du rectangle orienté de l'emprise BD TOPO**, `x` le long du grand côté ;
     les volumes posés au sol partent de `bottom` ;
   - la `MonumentDefinition` : `ids`, repli `near` + `natures` + `minArea`, `axisBearing`,
     `absorbIds`.
3. L'ajouter à `MONUMENTS` (`registry.ts`).
4. Tests (voir `sainteCecile.test.ts`) : volumes fermés, hauteurs clés, emprise du modèle
   proche de l'emprise BD TOPO (échantillonnage), identification sans faux positif,
   face → monument.
5. Vérifier dans le navigateur, sous plusieurs angles.

## Cathédrale Sainte-Cécile d'Albi (`albi/sainteCecile.ts`)

Bâtiment BD TOPO `BATIMENT0000000339387174` (nature « Eglise », hauteur 38,3 m, sol IGN
170,6 m, emprise 113,8 m × 35,5 m à 53 sommets) ; repli : 43°55′43″ N, 2°08′34″ E, 80 m,
nature « Eglise », au moins 2 000 m². Absorbe le baldaquin, saisi à part
(`BATIMENT0000000339384977`, 10 m × 9 m, 17,9 m).

| Élément | Valeur du modèle | Origine |
| ------- | ---------------- | ------- |
| Longueur hors œuvre | 113,5 m | source [1][2] (BD TOPO : 113,8 m) |
| Largeur totale, contreforts compris | 35 m (31,8 m entre parements + 2 × 1,6 m) | source [1][2] ; parements : BD TOPO |
| Hauteur des murs | 40 m | source [1][3] (BD TOPO, sol → gouttière : 38,3 m) |
| Clocher-donjon | 78 m | source [1][2][3] |
| Étages du clocher | base carrée à tourelles d'angle cylindriques (0 → 48 m, tourelles 50 m), étage carré en retrait (→ 58 m, tourelles 60,5 m), trois octogones de plus en plus petits (→ 65,5 / 72 / 78 m) | composition : source [2] (« stacked square sections … cylindrical corners » ; « three octagonal sections, growing smaller », 1492) ; hauteurs de chaque étage : **estimées** |
| Plan du clocher | corps de 17 m, tourelles de 3,8 m de rayon, face ouest à 1,2 m de l'extrémité | BD TOPO (arcs de l'emprise) |
| Grosses tours rondes aux angles ouest de la nef | rayon 5 m, 41 m | BD TOPO (arcs de l'emprise) ; hauteur estimée |
| Chevet | demi-cercle à 8 pans de 15,9 m de rayon, 7 contreforts rayonnants | forme : source [2][3] ; rayon : BD TOPO |
| Contreforts semi-cylindriques | 11 par flanc, rayon 1,6 m, jusqu'à 40,5 m | principe : source [2][3] (« semicircular buttresses … rising up to the roof ») ; nombre : estimé (travées 1 à 11 de [3]) |
| Toit | deux pans en tuile creuse, pente 30 % (faîtage 44,8 m), demi-cône sur le chevet | tuile creuse : source [3] ; pente : estimée |
| Baldaquin (porche sud) | 10 m × 9 m, gouttière 15 m, toit à 17,9 m, 4 pinacles à flèche (21 m) | emprise et hauteur : BD TOPO ; forme : simplifiée |

Sources (consultées le 27/11/2026) :

1. Wikipédia, « Cathédrale Sainte-Cécile d'Albi » :
   <https://fr.wikipedia.org/wiki/Cath%C3%A9drale_Sainte-C%C3%A9cile_d%27Albi>
   (longueur totale 113,5 m, largeur totale 35 m, hauteur des murs 40 m, voûtes 30 m,
   clocher-donjon 78 m ; mêmes chiffres sur
   <https://www.techno-science.net/fr/definitions/cathedrale-sainte-cecile-d-albi>).
2. Wikipedia, « Albi Cathedral » : <https://en.wikipedia.org/wiki/Albi_Cathedral>
   (113,5 m × 35 m, tour de 78 m, étages carrés à angles cylindriques, trois étages
   octogonaux de 1492, contreforts semi-circulaires, porche sud).
3. Inventaire général du patrimoine culturel, notice Mérimée IA81000300 :
   <https://www.pop.culture.gouv.fr/notice/merimee/IA81000300> (chronologie des travées 1
   à 11 et de l'abside, clocher-donjon, « puissants contreforts maçonnés … en saillie à
   l'extérieur », baldaquin flamboyant de l'entrée sud, couverture en tuile creuse).
4. BD TOPO de l'IGN (couche `BDTOPO_V3:batiment`, service WFS de la Géoplateforme) :
   emprises et hauteurs mesurées.

### Vérification dans le navigateur (27/11/2026, Chrome, centre historique d'Albi)

Zone 2.1364, 43.924 → 2.1488, 43.933 (2 105 bâtiments) : la cathédrale est reconnue par
son identifiant, le baldaquin absorbé, 1 136 triangles ; sommet du clocher à 248,6 m
(170,6 + 78), base à 167,4 m. Vue de la ville : 78 768 triangles en 0,26 s.

- **Reconnaissable** : la silhouette de forteresse (long vaisseau de brique massif, plus
  haut que tout le quartier), le rythme serré des contreforts semi-cylindriques sur les
  flancs et autour du chevet arrondi, le clocher-donjon à l'ouest qui domine de près du
  double, avec ses étages en retrait et ses tourelles d'angle ; vu du Tarn (nord-ouest),
  le clocher à droite de la nef, comme sur les vues classiques.
- **Ce qui manque ou est approximatif** : une seule couleur pour tout le monument (le
  baldaquin de pierre blanche n'est pas distingué) ; pas de fenêtres, d'arcatures ni de
  balustrades ; le baldaquin est un bloc à pinacles, sans son ajour ni l'escalier et la
  porte Dominique de Florence ; les hauteurs des étages du clocher et la pente du toit sont
  estimées ; le talus (glacis) du pied des murs n'est pas modélisé.

## Fichiers

- `types.ts` : `MonumentDefinition`, `MonumentIdentification`, `MonumentBuildContext`.
- `registry.ts` : `MONUMENTS`.
- `identify.ts` : `findMonumentBuilding`.
- `place.ts` : enveloppe convexe, rectangle orienté, direction des murs, pose.
- `monumentModels.ts` : `placeMonument`, `monumentModels` (option `models` de `buildBuildings`).
- `lowpoly.ts` : boîte à outils ; `checks.ts` : contrôles des volumes.
- `albi/sainteCecile.ts` : la cathédrale Sainte-Cécile.
- `monuments.fixtures.ts` : bâtiments enregistrés du centre d'Albi, baldaquin, renommage.
