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
| `rotatedBox(part, center, angle, halfLength, halfWidth, bottom, top)` | prisme rectangulaire de biais (contrefort droit, pile d'arcade) |
| `wallAlong(part, a, b, thickness, bottom, top)` | mur droit dont un parement suit `a → b`, épais vers la **gauche** de `a → b` (rempart, mur de terrasse, parapet) |
| `hipRoof(part, minX, minY, maxX, maxY, eave, ridge)` | toit en croupe (en pavillon sur un carré) |
| `shedRoof(part, a, b, depth, low, high)` | toit en appentis : haut le long de `a → b`, pan qui descend sur `depth` m à gauche (bas-côté, galerie de cloître) |
| `ccw(ring)` | remet un anneau dans le sens trigonométrique |
| `mapSolid(solid, transform)` | transforme un volume (rotation, translation) |

### Monuments à flanc de pente : altitudes réelles (`levels.ts`)

Le sol du modèle (`z = 0`) est celui que `buildBuildings` calcule sous **l'enveloppe du
modèle** : l'altitude IGN du bâtiment si elle est à moins de 3 m du relief, sinon le point
le plus bas du relief. Pour la Berbie, dont les remparts descendent jusqu'à la berge du
Tarn, ce sol est la berge (≈ 141 m) et non le sol IGN du palais (156,5 m). Le constructeur
reçoit donc aussi `ground` (altitude NGF du sol du modèle, absente pour le seul calcul des
emprises), et `modelLevels(context, reference)` convertit des **altitudes NGF** en
hauteurs du modèle : `at(altitude) = altitude − ground` si `ground` est à moins de 25 m de
`reference` (le sol IGN du bâtiment), sinon `altitude − reference` (tests sans relief) ;
`top(altitude, from)` garde au moins 0,3 m au-dessus de `from`, pour qu'un mur bas reste un
volume valide si le relief réel est plus haut que prévu. Le sommet du donjon reste ainsi à
202,9 m quel que soit le relief. La cathédrale, sur un sol plat, garde ses hauteurs
au-dessus du sol.

Contrôles (`checks.ts`), pour les tests des modèles : `openEdges`/`isClosed` (chaque arête
a → b d'un triangle a son arête b → a), `signedVolume` (positif si les normales regardent
dehors), `facetPlanarityError`.

Les volumes d'un modèle peuvent se recouper (une tourelle engagée dans un mur) : chacun
reste fermé, la vue est juste ; l'export SVG devra masquer les facettes cachées, comme
pour deux bâtiments mitoyens.

## Ajouter un monument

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

## Mesurer les hauteurs : LiDAR HD de l'IGN

Les hauteurs publiées manquent souvent (tours arasées, clochers sans chiffre officiel).
Le service d'altimétrie de la Géoplateforme donne, point par point, le MNT (sol), le MNS
(surface : toits, arbres) et le MNH du LiDAR HD au pas de 50 cm :
`https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json?lon=…&lat=…&resource=ign_lidar_hd_mnx_multi_wld&measures=true`
(jusqu'à 150 points par requête, `lon` et `lat` séparés par `|`). Sur une grille de 0,5 à
2 m autour du monument, on lit les niveaux (médiane, 90e centile, maximum sur chaque partie).
Contrôle sur la cathédrale : arêtes des murs nord, ouest et est à moins de 1,2 m de
l'emprise BD TOPO, sommet du clocher mesuré à 247,1 m pour 248,6 m dans le modèle
(170,6 + 78 m publiés). Le MNS compte aussi la végétation (pergola du promenoir) : on retient
la valeur la plus franche et on le dit.

## Palais de la Berbie (`albi/berbie.ts`)

Bâtiment BD TOPO `BATIMENT0000000339387172` (nature « Château », 26,9 m, sol IGN 156,5 m,
emprise de 104,5 m × 85,3 m à 79 sommets, autour de la cour d'honneur) ; repli : 43,9292° N,
2,14306° E (Wikidata [W2]), 60 m, nature « Château », au moins 1 500 m². Absorbe le donjon
(`BATIMENT0000000339387171`, 34,7 m) et la tour de la Rivière (`BATIMENT0000000051926497`,
« Tour, donjon », 10,4 m), saisis à part. Axe `x` vers le nord (cap ≈ 10°, le Tarn), `y` vers
l'ouest.

Le palais est à flanc de pente (cour d'honneur 164,7 m, jardin 155,3 m, berge du Tarn
142 m) : niveaux en altitudes NGF, convertis par `modelLevels` (référence : sol IGN 156,5 m).

| Élément | Modèle | Origine |
| ------- | ------ | ------- |
| Plan des ailes (nord, est, sud), de la courtine et de l'aile en retour vers le Tarn | emprise du palais | BD TOPO |
| Aile nord (aile des Suffragants), entre cour et jardin | gouttière 183,4 m, faîtage 188,5 m ; deux tourelles rondes côté jardin (murs 182,5 m, cône 186 m) | gouttière : BD TOPO ; faîtage et tourelles : LiDAR ; cônes : estimés |
| Donjon, tour Mage (tours Saint-Michel et Sainte-Catherine) | 17 m × 26,5 m, contreforts cylindriques aux angles, murs 200,5 m, toit de tuile à 202,9 m | « énorme donjon carré aux angles munis de contreforts cylindriques », « près de 50 m » à l'origine, arasé, « toiture plate en tuile » [5] ; emprise BD TOPO ; hauteurs LiDAR (BD TOPO 200,2 à 202 m) |
| Aile est et son pavillon sud | 183,4 → 187,6 m ; pavillon en croupe 188,5 → 193,7 m | LiDAR |
| Aile sud de la cour | 180 → 182 m | toit LiDAR (181,6 m) ; gouttière estimée |
| Courtine du sud-est, vers le chevet de la cathédrale | crête 176 m | BD TOPO, LiDAR |
| Aile en retour vers le Tarn, tour ronde de l'angle nord-est (découronnée) | 177,7 m ; tour Ø 7,2 m, 170,1 m | BD TOPO, LiDAR ; « toutes les tours … découronnées » sauf celle de la Rivière [5] |
| Tour de la Rivière (angle nord-ouest) | octogone Ø 5,4 m, gouttière 166,9 m, pointe 172,6 m | « a conservé sa taille initiale », polygonale, « toit pointu, également en brique » [5] ; BD TOPO, LiDAR |
| Remparts nord sur le Tarn, devenus promenoir | 4 m d'épaisseur, chemin à 160 m, parapet à 161,1 m, parement sur l'enceinte du musée | promenoir [5][6] ; tracé OSM [9] ; niveaux LiDAR (159,9 à 161,9 m, pergola comprise) ; épaisseur estimée |
| Murs des terrasses du jardin | terrasse haute de l'est (159,5 m) : mur à 160,3 m ; terre-plein ouest (167,5 m) : mur à 168,3 m | « terrasse, contre-terrasse et jardin » [6], « deux terrasses reliées par des escaliers » [5] ; tracé OSM ; niveaux LiDAR ; parapets estimés |
| Éperon de l'ouest, arasé en belvédère | plate-forme ronde Ø 13 m à 169,3 m, parapet d'1 m | « tour ronde éperon à bec », barbacane arasée, belvédère [5] ; tracé OSM ; niveau LiDAR ; parapet estimé |

**Catégories du jardin.** Murs, remparts, terrasses et belvédère sont maçonnés : catégorie
`monument`, dans le modèle (mêmes conventions que la cathédrale). Le parterre lui-même
(0,5 ha, broderies de buis [6]) n'est **pas** un volume du modèle : c'est la surface OSM
`leisure=garden` (« Jardin du Palais de la Berbie », way 34627210), déjà construite par
`src/scene/ground` en catégorie `vegetation`, posée sur le relief à 155 m entre les murs du
modèle ; ses allées OSM y sont dessinées en `route`. Les catégories de bâtiments
(`maison`, `immeuble`, `monument`) ne permettent pas de mettre des facettes `vegetation`
dans un modèle ; les broderies de buis ne sont donc pas modélisées.

Sources (consultées le 27/11/2026) :

5. Wikipédia, « Palais de la Berbie » : <https://fr.wikipedia.org/wiki/Palais_de_la_Berbie>
   (campagnes de Durand de Beaucaire, Bernard de Combret et Bernard de Castanet ; tour
   Sainte-Catherine « de près de 50 m de hauteur », contreforts cylindriques, murs de 4,20 m
   à la base ; tour Mage ; tour de la Rivière ; éperon ; jardin et terrasses W et X ;
   courtines nord devenues promenoir ; toitures).
6. Inventaire général, notice Mérimée IA81000219 (jardin du palais de la Berbie) :
   <https://www.pop.culture.gouv.fr/notice/merimee/IA81000219> (0,5 ha, jardin régulier en
   terrasses, parterres de broderies, chemin de ronde transformé en promenoir, 1678-1687).
7. Musée Toulouse-Lautrec, « Le palais de la Berbie et ses jardins » :
   <https://www.musee-toulouse-lautrec.com/en/lieu-d-exception/palais-de-la-berbie-et-jardins/>.
8. IGN, LiDAR HD (MNT, MNS) par le service d'altimétrie de la Géoplateforme (voir plus haut) :
   niveaux mesurés le 27/11/2026.
9. OpenStreetMap : jardin (way 34627210), enceinte du musée (way 34627060), murs de
   soutènement, jardin du cloître Saint-Salvi (way 229152050).
4. BD TOPO (voir la cathédrale) : emprises, gouttières, sols.

W2. Wikidata Q3361047 (Berbie) et Q2984025 (Saint-Salvi) : coordonnées du repli.

## Collégiale Saint-Salvi (`albi/saintSalvi.ts`)

Bâtiment BD TOPO `BATIMENT0000000339387181` (nature « Eglise », 19 m, sol IGN 174,3 m,
emprise 62,2 m × 43 m à 147 sommets) ; repli : 43,92801° N, 2,1446° E (Wikidata [W2]), 60 m,
nature « Eglise », au moins 800 m². Absorbe le bas-côté nord, saisi à part
(`BATIMENT0000000339387178`, 14,1 m). Axe `x` de la façade ouest vers le chevet (cap ≈ 78°),
`y` vers le nord. Niveaux en altitudes NGF (référence : sol IGN 174,3 m).

| Élément | Modèle | Origine |
| ------- | ------ | ------- |
| Nef (vaisseau central) | 52 m jusqu'au chœur + abside ; 12 m de large ; gouttière 195 m, faîtage 197,3 m | longueur hors œuvre 59,5 m BD TOPO (53 m dans œuvre selon [11], 67 m selon [10]) ; « tuile creuse », « toit à longs pans » [11] ; niveaux LiDAR |
| Bas-côtés et absidioles du chœur, en appentis | 185 → 189,5 m | « nef de sept travées avec bas-côtés » [10], « deux absidioles greffées sur le transept » [11] ; emprises BD TOPO ; niveaux LiDAR (absidioles : estimés) |
| Transept, bras sud plus bas | toit 197,3 m ; bras sud 189 → 192 m | « plan en croix latine » [11] ; BD TOPO, LiDAR |
| Chevet | abside à cinq pans, rayon 7 m, gouttière 194 m, contreforts droits, toit en demi-cône | « chevet pentagonal » [11] ; BD TOPO, LiDAR |
| Clocher (tour nord, sur le bras nord du transept) | carré de 9,5 m ; base romane en pierre (→ 188,3 m), étage gothique en pierre (→ 193,3 m), étage de brique (→ 201 m), retraits de 20 cm | composition : [10] (« partie basse, en pierre … roman languedocien à bandes lombardes ; l'intermédiaire … gothique en pierre à arcatures brisées ; le sommet en brique rouges », étage rouge de 1382) et [11] (tour nord carrée) ; plan BD TOPO ; sommet LiDAR ; hauteurs des étages et retraits **estimés** |
| Tour de guet (« gachole ») | 3,6 m de côté, 209,3 m, pointe 210,1 m, sur l'angle sud-ouest du clocher | « une tourelle de guet surmonte l'ensemble » [10] ; LiDAR (aucune hauteur publiée ; les 45 m de pss-archi, « estimés », ne sont pas retenus : le LiDAR donne 35,8 m au-dessus du sol IGN) |
| Petite tour sud | 4 m de côté, 201,5 m, pointe 202,5 m | tour sud [11] ; LiDAR |
| Cloître | galerie sud seule : mur, 9 piles, linteau, appentis de 177,3 à 178,8 m, 4 m de profondeur, le long du côté sud du préau | « au sud … le cloître trapézoïdal » [11], « galerie sud du cloître, la seule conservée en totalité » [10], 1270 [13] ; préau OSM [9] ; niveaux LiDAR ; profondeur et arcade estimées |

Le préau est la surface OSM « Jardin du Cloître Saint-Salvi » (`vegetation`, construite par
`src/scene/ground`), comme le jardin de la Berbie.

Sources (consultées le 27/11/2026) :

10. Wikipédia, « Collégiale Saint-Salvi d'Albi » :
    <https://fr.wikipedia.org/wiki/Coll%C3%A9giale_Saint-Salvi_d%27Albi>.
11. Inventaire général, notice Mérimée IA81000391 : <https://pop.culture.gouv.fr/notice/merimee/IA81000391>
    (53 m × 18 m dans œuvre, croix latine, tour nord carrée et tour sud, chevet tripartite,
    cloître trapézoïdal au sud, tuile creuse ; hauteurs de voûte estimées à 16 m).
12. Monuments historiques, notice PA00095457 : <https://pop.culture.gouv.fr/notice/merimee/PA00095457>
    (galerie du cloître classée en 1922).
13. Office de tourisme d'Albi : <https://www.albi-tourisme.fr/fr/la-collegiale-saint-salvi-et-son-cloitre-albi.html>.
8, 9, 4. LiDAR HD, OpenStreetMap, BD TOPO (voir la Berbie).

### Vérification dans le navigateur (27/11/2026, Chromium, centre historique d'Albi)

Même zone que pour la cathédrale (2.1364, 43.924 → 2.1488, 43.933, 2 105 bâtiments) : trois
modèles construits, aucun au bord (`modelsAtEdge` 0), quatre bâtiments absorbés (baldaquin,
donjon, tour de la Rivière, bas-côté nord) ; Berbie 794 triangles, de 141,5 m (base, berge
du Tarn) à 202,9 m ; Saint-Salvi 430 triangles, sommet à 210,1 m ; cathédrale inchangée
(1 136 triangles, 248,6 m). Ville : 79 636 triangles en 0,25 s.

- **Berbie, reconnaissable** : vue du Tarn, la masse de brique fortifiée au bord de l'eau,
  les hauts remparts qui portent le jardin, le parterre vert entre ses murs avec ses allées,
  la tour pointue de la Rivière à l'angle, la tour ronde du nord-est, le donjon carré qui
  domine les ailes, et derrière, la cathédrale et son clocher : la composition des vues
  classiques depuis le Pont-Vieux.
- **Saint-Salvi, reconnaissable** : au milieu des maisons, la croix latine de brique, le
  clocher carré à étages en retrait coiffé de sa tour de guet, la petite tour sud, le chevet
  à pans et ses contreforts ; vu d'en haut, le préau vert et la galerie sud du cloître.
- **Ce qui manque ou est approximatif** : une seule couleur par monument (la base romane en
  pierre du clocher de Saint-Salvi et ses étages ne se distinguent que par les retraits ; la
  pierre blanche n'est pas rendue) ; pas de fenêtres, mâchicoulis, créneaux ni arcatures ;
  les broderies de buis du jardin ne sont pas en relief ; l'arcade du cloître est tournée
  vers le préau, peu visible ; le terrain au pas de 5 m adoucit le pied des remparts ;
  l'emprise BD TOPO du donjon est décalée de 2 à 3 m par rapport au LiDAR (la BD TOPO reste
  la référence de position) ; hauteurs des étages du clocher, cônes des tourelles,
  épaisseur des remparts et parapets estimés.

## Fichiers

- `types.ts` : `MonumentDefinition`, `MonumentIdentification`, `MonumentBuildContext`.
- `registry.ts` : `MONUMENTS`.
- `identify.ts` : `findMonumentBuilding`.
- `place.ts` : enveloppe convexe, rectangle orienté, direction des murs, pose.
- `monumentModels.ts` : `placeMonument`, `monumentModels` (option `models` de `buildBuildings`).
- `lowpoly.ts` : boîte à outils ; `checks.ts` : contrôles des volumes.
- `levels.ts` : `modelLevels`, altitudes réelles → hauteurs du modèle.
- `albi/sainteCecile.ts` : la cathédrale Sainte-Cécile.
- `albi/berbie.ts` : le palais de la Berbie ; `albi/saintSalvi.ts` : la collégiale Saint-Salvi.
- `albi/albi.fixtures.ts` : réponse BD TOPO enregistrée (Berbie, Saint-Salvi, voisins).
- `monuments.fixtures.ts` : bâtiments enregistrés du centre d'Albi, baldaquin, renommage.
