# src/scene/buildings

Bâtiments 3D low poly, posés sur le relief, à partir des bâtiments BD TOPO
(`src/data/buildings/`) et du relief RGE ALTI (`src/data/terrain/`).

```ts
import { buildBuildings } from './scene/buildings';

const { buildings } = zoneData.buildings!;
const group = buildBuildings(buildings, zoneData.terrain, {
  simplifyTolerance: 0.75,
  zoneBounds: localBounds(zoneData.frame), // découpe net sur la zone (comme le terrain)
  detail: 'detaille', // toits à pans, façades, petits volumes ; 'simple' (défaut) : toits plats, le rendu d'origine
  streets: roadLines, // axes des rues (portes, balcons et devantures côté rue), facultatif
  facadeFocus: { x: 0, y: 0 }, // façades et petits volumes autour de ce point (budget), facultatif
});
scene.add(group);
```

Pas à pas (pour rendre la main au navigateur entre deux bâtiments), même résultat :

```ts
const builder = createBuildingsBuilder(buildings, zoneData.terrain, options);
for (const building of buildings) builder.add(building); // découpable en tranches
const group = builder.finish();
```

Dans la ville, le mode Détaillé construit façades et petits volumes **par tuiles, autour du
point visé** (« Détail par proximité » plus bas, `src/scene/city/detailTiles.ts`).

Fonction pure : ni DOM ni WebGL, elle tourne dans Node (tests). Les bâtiments sont
assemblés dans la vue par `src/scene/city/`.

## Fichiers

- `buildBuildings.ts` : `buildBuildings`, `createBuildingsBuilder` (pas à pas), `resolveModels`,
  fusion par catégorie, `userData` des meshes.
- `proximity.ts` : détail par proximité, la règle (`PROXIMITY_SETTINGS`, `selectDetailTiles`,
  `detailTilesChange`, `sortByTile`).
- `visibility.ts` : masquer des bâtiments d'un mesh sans le reconstruire (`setHiddenBuildings`,
  `drawnTriangleRanges`, `drawnTriangleCount`).
- `simplify.ts` : Douglas-Peucker sur les emprises, contrôle de validité des anneaux.
- `clip.ts` : découpe des emprises par le rectangle de la zone (`clipFootprint`).
- `ground.ts` : altitude du sol et de la base de chaque bâtiment.
- `roof.ts` : triangulation (earcut de three.js) et toit plat `flatRoof`.
- `detail.ts` : niveau de détail `BuildingDetail` (`simple` / `detaille`), `detailBuilders`.
- `facadePlan.ts` : plan des façades d'un bâtiment (`createFacadePlanner`, `FACADE_SETTINGS`) :
  sorte de chaque mur, fenêtres, porte, coins des bandes.
- `facade.ts` : géométrie d'un mur en mode Détaillé (`facadeWall`, `createFacadeBuilder`).
- `facade.albi.test.ts` : mesures des façades et des petits volumes sur les vraies données
  d'Albi (réseau, ignoré par défaut).
- `extras.ts` : petits volumes du mode Détaillé (`createExtrasBuilder`, `EXTRAS_SETTINGS`) :
  cheminées, lucarnes, balcons, devantures.
- `extrasGeometry.ts` : géométrie des petits volumes (prismes, balcons, lucarnes), volumes fermés.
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
- **Détaillé** : `detailBuilders('detaille', { roofStats, facades, facadeStats, extras,
  extrasStats })` donne le toit `createDetailedRoof(stats)`, les façades
  `createFacadeBuilder(contexte)` (voir « Façades du mode Détaillé ») et les petits volumes
  `createExtrasBuilder(contexte)` (voir « Petits volumes du mode Détaillé ») ; `stats.detail`,
  `stats.roofs` (formes, raisons, acrotères repliés), `stats.facades` et `stats.extras` sont
  dans le groupe. `facades: false` garde les murs extrudés en Détaillé, sans petits volumes
  (tests des toits) ; `extras: false` retire seulement les petits volumes.

`DetailBuilders` (`detail.ts`) est l'endroit où ajouter un constructeur par famille de
détails, appelé par `buildBuildings` :

- **toit** (`roof`) : une fois par bâtiment extrudé ;
- **façades** (`facade`, ticket 2/4) : `facade.plan(...)` une fois par bâtiment (`null` :
  murs extrudés), puis `facade.wall({ plan, ring, index })` pour chaque mur (côté
  `ring.points[index] → ring.points[index + 1]`), qui renvoie **toutes** les facettes du
  mur à la place du mur extrudé ; le pignon au-dessus de la gouttière reste au toit ;
- **petits volumes** (`extras`, ticket 3/4) : `extras.build(...)` une fois par bâtiment,
  après `facade.plan` et avant les murs ; il renvoie le plan des façades à construire
  (modifié : vitrines, portes-fenêtres) et ses facettes, ajoutées après le toit. Il relit le
  plan du toit (`planRoofCached` : ailes, faîtages, pente ; `fieldHeight` : hauteur du toit
  en tout point). Façades et petits volumes partagent l'index des emprises et des rues
  (`facadeIndex`, même objet `FacadeContext`) ;
- **inventer de façon stable** : `buildingRandom(building.id, 'cheminee')` (une `salt` par
  usage, tirages indépendants) ; même bâtiment → mêmes détails.

Le mode Simple ne doit jamais changer : chaque ajout ne vaut que pour `'detaille'`.

## Façades du mode Détaillé

Plan (`facadePlan.ts`), puis géométrie (`facade.ts`), réglages et budget dans
`FACADE_SETTINGS`. Hasard stable par bâtiment (`buildingRandom`, une `salt` par famille) :
`fenetres` (largeur ± 8 %), `trame` (espacement ± 10 %), `porte` (travée de la porte).

### Ce que reçoit chaque mur (`WallKind`)

- `mitoyen` : le milieu du mur est à moins de `partyWallDistanceM` (0,5 m) d'une autre
  emprise (emprises d'origine de tous les bâtiments de la zone, grille de segments ; une
  autre partie du même bâtiment compte) → **mur nu** : ni fenêtre, ni bande ;
- `coupe` : côté posé sur le bord de la zone (section de la découpe) → mur nu ;
- `courte` : moins de `minWallLengthM` (2,5 m) → soubassement et corniche, sans ouverture ;
- `facade` : tout le reste → fenêtres (et peut-être la porte), soubassement, corniche.

Pas de façades du tout (murs extrudés) pour les constructions légères et la catégorie de
données `autre` (serres, silos, abris). Monuments extrudés (catégorie `monument` sans
modèle) : soubassement et corniche, sans ouverture. Monuments à modèle : inchangés.

### Fenêtres et porte

- **Étages** : `nombre_d_etages` BD TOPO, sinon hauteur ÷ `floorHeightM` (3 m), au moins 1 ;
  ramené pour garder au moins `minFloorHeightM` (2,2 m) par étage. **Une rangée par
  étage**, dans la hauteur de l'étage (appui à 60 % de la hauteur libre), entre le haut du
  soubassement et le bas de la corniche ; un étage sans place pour 60 cm de fenêtre n'en a pas.
- **Trame** : `n = longueur ÷ pas` travées égales (au plus `maxWindowsPerWall` = 12 par
  rangée), une fenêtre au milieu de chaque travée, au moins `cornerMarginM` (45 cm) de mur
  de chaque côté. Maison : 0,85 × 1,25 m (plus hautes que larges), pas 3,2 m ; immeuble :
  1,0 × 1,5 m, pas 2,6 m (trame plus serrée). Volets non modélisés.
- **Porte** : une par bâtiment (maison ou immeuble), au rez-de-chaussée d'un mur `facade`
  d'un contour (jamais sur une cour). Le mur choisi est celui dont le milieu est le plus
  près d'une rue **devant lui** (axes OSM `streets`, à moins de `streetSearchM` = 40 m, du
  côté extérieur du mur), sinon le plus long. Maison : 0,95 × 2,15 m dans une travée tirée
  au hasard ; immeuble : entrée de 1,5 × 2,5 m dans la travée du milieu. Seuil sur le
  haut du soubassement (une marche) ; les fenêtres du rez-de-chaussée qu'elle chevauche
  sont retirées. Pas de porte si aucun mur ne convient (maison entre deux mitoyennes et
  coupée par la zone) ou si le rez-de-chaussée est trop bas (`minDoorHeightM`).
- **Creux** : chaque ouverture est un trou dans la facette du mur, quatre faces de tableau
  (appui ou seuil, linteau, deux jambages) et un fond, en retrait de `windowDepthM` (15 cm)
  ou `doorDepthM` (20 cm). Fond et tableaux regardent l'air du creux (testé).

### Soubassement et corniche

Un mur `facade` ou `courte` a trois bandes, chacune un plan vertical décalé du nu du mur :
**soubassement** (de la base enterrée à 35 cm au-dessus du sol, saillie 5 cm), **mur** (nu,
percé des ouvertures), **corniche** (30 cm sous la gouttière, débord 18 cm). Faces
horizontales des ressauts : dessus du soubassement (vers le ciel), dessous et dessus de la
corniche. Pas de bandes sous `minBandsHeightM` (2,2 m de haut).

- **Coins à onglet** : la bande de deux murs voisins se rejoint à l'intersection des deux
  murs décalés (`bandCorner`). Un mur nu entre deux murs à bandes suit leurs ressauts à
  ses deux bouts : son contour a des redents (un seul plan, une facette).
- **Angles trop aigus** : un coin plus loin que `maxMiterRatio` (2,5) × le débord, des murs
  alignés de débords différents, ou un mur décalé qui se retourne (trop court entre deux
  angles rentrants) retirent les bandes des murs concernés (`stats.facades.bandFallbacks`).

### Facettes

- Chaque élément est une facette plane avec son `facetIndex` : plan du soubassement, nu du
  mur (avec ses trous), corniche, chaque face de ressaut, fond et tableaux de chaque
  ouverture. **Catégorie inchangée** : celle du bâtiment (`maison`, `immeuble`) ; pas de
  catégorie « fenêtre ».
- **Sous-partie `ouverture`** (attribut à part, `Facet.part`) : fond et tableaux des
  fenêtres et portes. Dans le mesh : `userData.facetParts` (`Uint8Array`, un code par
  facette, `FACET_PARTS` : 0 aucune, 1 `ouverture`, puis les petits volumes : 2 `cheminee`,
  3 `lucarne`, 4 `balcon`, 5 `devanture`), absent en Simple ; à l'export :
  `ExportFacet.part` (graver les creux autrement, par exemple).
- **Triangulation** des plans verticaux : contour et trous sont rectilignes dans le plan du
  mur ; on les découpe sur la grille de leurs abscisses et altitudes (deux triangles par
  case pleine). Conforme (aucun sommet au milieu du côté d'un triangle de la facette) et
  linéaire : earcut reliait des fenêtres alignées par des côtés passant sur leurs coins,
  et l'export soudait alors les trous d'une rangée en un seul.
- **Volumes fermés** : aucune arête ouverte hors du dessous (`openEdgeCount`), vérifié sur
  la ville synthétique, une cour, les données d'Albi des fixtures, découpe comprise.

### Budget (`FACADE_SETTINGS`)

`minWallLengthM`, `maxWindowsPerWall` (par rangée), et `maxDistanceM` (750 m, budget de
`buildBuildings` seul : la ville utilise désormais le détail par proximité, plus bas) : seuls les
bâtiments dont le centre d'emprise est à moins de cette distance du **point de vue**
(`options.facadeFocus`, repère local) ont des façades ; les autres gardent les murs
extrudés et leur toit détaillé (`stats.facades.beyondDistance`). Sans `facadeFocus`, pas de
limite. Dans l'application, le point de vue est le centre de la zone à la construction, puis
le point visé par la vue (`bindCityView`, `src/scene/city/`) : une zone de 1 km de côté a
ses façades partout, une zone de 3 km autour de l'endroit regardé. (C'était le budget de la
ville avant le détail par proximité ; `buildCity` ne passe plus de `facadeFocus` ici.)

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

## Petits volumes du mode Détaillé

`extras.ts` (plan), `extrasGeometry.ts` (géométrie), réglages et budget dans
`EXTRAS_SETTINGS`. Seulement en Détaillé, pour les maisons et immeubles extrudés (ni
monuments, ni catégorie `autre`, ni constructions légères), à moins de `maxDistanceM`
(750 m, comme les façades) du point de vue (`stats.extras.beyondDistance`). Hasard stable
par bâtiment, une `salt` par famille : `cheminees`, `cheminee-<n>-…`, `lucarnes`,
`lucarnes-forme`, `lucarnes-cotes`, `balcons`, `balcons-motif`, `balcons-etage-<k>`…

- **Cheminées** : maisons et petits immeubles (gouttière à 16 m au plus) à toit à pans ;
  aucune sous 35 m² d'emprise, 1 jusqu'à 140 m², 2 au-delà, une de moins une fois sur
  quatre. Prisme de 0,6 × 0,5 m (maison) ou 0,9 × 0,6 m (immeuble), ± 15 %, sur l'aile
  principale, à 0,2–0,9 m du faîtage, à 0,4 m au moins des murs, jamais sous une autre aile
  plus haute ni sur une lucarne. **Base enfoncée** de 0,3 m sous le point le plus bas du pan
  sous sa section (la « tente » de l'aile est concave : son minimum sur la section est à un
  coin) : aucun vide visible ; haut à 0,5–0,9 m **au-dessus du faîtage**.
- **Lucarnes** : sur l'aile principale d'un toit à pans dont le faîtage monte d'au moins
  1,6 m et mesure au moins 6 m de long, six fois sur dix, sur un pan ou les deux. Face avant
  verticale (1,3 m de large ± 10 %, 1,05 m au-dessus du pan) en retrait de 0,6 m de l'égout,
  percée d'une fenêtre en creux ; petit toit **à deux pans** (35°) ou **en appentis** (pente
  de 40 % de celle du pan). Le corps s'enfonce dans le pan (dessous à 0,3 m sous le pan,
  arrière là où le petit toit passe 0,15 m sous le pan) sans dépasser le faîtage (arrière à
  0,35 m au moins du faîtage, 4,5 m de profondeur au plus) : sur les toits bas d'Albi (17°),
  peu de lucarnes, ce qui est fidèle. **Dans l'axe des fenêtres** du mur sous le pan
  (parallèle au faîtage, du côté du pan, à l'égout), sinon tous les 3,5 m ; 1,2 m au moins
  entre deux lucarnes, 3 par pan et 6 par bâtiment au plus. Chaque lucarne reste sur son
  pan : emprise à 0,3 m des murs, et le toit y est ce pan (ni croupe, ni autre aile).
- **Balcons** : immeubles (catégorie de données et de scène) d'au moins deux étages,
  55 % d'entre eux ; murs `facade` de contour **côté rue** (une rue à moins de 25 m devant
  le mur ; sans rues connues, tous) : jamais mitoyens, coupés ni sur cour. Étages tirés
  (chacun 45 %, au moins un), motif tiré : devant **toutes** les fenêtres, **une sur deux**,
  ou **filant** sur la rangée ; pas au premier étage au-dessus d'une devanture. Dalle de
  18 cm (dessus à 10 cm au-dessus du plancher), **garde-corps plein** de 1 m et 8 cm
  d'épaisseur, saillie de **0,8 à 1,2 m** (tirée par bâtiment), 35 cm de chaque côté de la
  fenêtre, qui devient une **porte-fenêtre** (elle descend jusqu'à la dalle). Refusé s'il
  touche une autre ouverture, un autre bâtiment (emprises d'origine), un autre mur du
  bâtiment, ou sort de la zone ; 16 par bâtiment au plus.
- **Devantures** : bâtiments dont l'usage BD TOPO (`usage_1` ou `usage_2`, donc aussi les
  usages mixtes) est « Commercial et services », murs `facade` de contour côté rue d'au
  moins 3 m. Chaque fenêtre du rez-de-chaussée devient une **vitrine** en creux de 25 cm,
  plus large (sa travée moins un trumeau de 40 cm, 3,2 m au plus, 1,2 m au moins, à 0,3 m
  de la porte) et plus haute (de 0,3 m au-dessus du soubassement jusque sous l'enseigne).
  **Bandeau d'enseigne** de 45 cm en saillie de 8 cm, 12 cm au-dessus des vitrines, 15 cm
  sous les fenêtres du premier étage et sous la corniche ; d'un seul tenant, coupé à la
  porte si elle monte jusqu'à lui. La porte reste. Les commerces OSM (`shop=*`) ne sont pas
  chargés : la BD TOPO suffit (le centre d'Albi a beaucoup d'usages mixtes).

Cohérence avec les façades : vitrines et portes-fenêtres remplacent des fenêtres du plan
(aucun chevauchement d'ouvertures, testé) ; balcons entre le haut des fenêtres du dessous
et le haut des leurs ; bandeau sous la corniche. `stats.facades.windows` compte les fenêtres
du plan avant les petits volumes (une vitrine remplace une fenêtre, `stats.extras.vitrines`).

### Facettes et volumes

- Chaque volume est **fermé** (toutes ses faces, y compris celles enfoncées dans le pan ou
  collées au mur, tournées vers l'intérieur, jamais vues) : aucune arête ouverte
  (`openEdgeCount`, testé sur les données d'Albi des fixtures et la ville synthétique,
  découpe comprise). Faces planes, triangulées sans sommet au milieu d'un côté dans une
  facette (contours en U du balcon : grille, comme les murs ; pignon de la lucarne :
  éventail sur les sommets du haut de la face avant).
- **Catégorie inchangée** (celle du bâtiment) ; sous-partie (`Facet.part`,
  `userData.facetParts`, `ExportFacet.part`) : `cheminee` (code 2), `lucarne` (3), `balcon`
  (4), `devanture` (5, le bandeau) ; le creux des vitrines et de la fenêtre d'une lucarne
  est une `ouverture` (1).
- Coût : cheminée et bandeau 6 facettes, 12 triangles ; balcon 10 facettes, une trentaine
  de triangles ; lucarne 7 facettes et le creux de sa fenêtre, une trentaine de triangles.

## Détail par proximité (mode Détaillé, grandes zones)

Façades et petits volumes coûtent cher (1,25 million de triangles par km² au centre d'Albi) :
sur une zone de 6 km, la ville entière en Détaillé complet dépasserait 15 millions de
triangles et une quinzaine de secondes de construction sans rendre la main (3 km : 7 millions,
7,8 s). Dans la ville (`buildCity`), le mode Détaillé est
donc construit en deux niveaux :

- **partout, version légère** : murs extrudés et **toits détaillés** (pans, croupes, acrotères ;
  `facades: false`). Les toits restent partout : c'est ce qu'on voit de loin, et ils coûtent
  peu (environ deux fois les triangles du mode Simple) ;
- **près du point visé, version complète** : façades (fenêtres, portes, soubassements,
  corniches) et petits volumes (cheminées, lucarnes, balcons, devantures).

### La règle (`proximity.ts`, `PROXIMITY_SETTINGS`)

- La zone est découpée en **tuiles carrées de `tileSizeM` = 200 m** (repère local, origine au
  centre de la zone). Un bâtiment appartient à la tuile du **centre de son emprise** entière
  (milieu de son rectangle englobant, avant découpe).
- Une tuile est **détaillée** si son point le plus proche du **point visé** est à moins de
  `radiusM` = **500 m** : tout bâtiment dont le centre est à moins de 500 m du point visé est
  complet ; aucun ne l'est au-delà de 500 m + la diagonale d'une tuile (783 m).
- **Hystérésis** de `hysteresisM` = 150 m : une tuile déjà détaillée le reste jusqu'à 650 m.
  Un va-et-vient de moins de 150 m ne construit ni ne retire rien (testé).
- Le **point visé** est celui de la vue : la cible en vue du ciel, l'œil en vue piéton
  (`CityDisplay.viewFocus`), relevé toutes les 500 ms (`FOCUS_WATCH_MS`, `bindCityView`).
  Une nouvelle zone part du centre de la zone ; passer en Détaillé part du point visé.
- Les **monuments à modèle** (cathédrale) ne sont jamais en tuile : ils sont pareils dans les
  deux niveaux.
- Réglable : `buildCity(zoneData, { proximity: { radiusM: 800 } })` ; `proximity: false` ou
  `facadeFocus: null` : toute la ville en Détaillé complet, d'un bloc (le rendu d'avant).

### Mise à jour quand on se déplace (`src/scene/city/detailTiles.ts`)

- La version légère est construite une fois, **bâtiments triés par tuile** (`sortByTile`) : les
  triangles d'une tuile sont contigus dans chaque mesh.
- Une tuile détaillée est un petit groupe de meshes à part (`buildings-tile-<ix>,<iy>`), dans le
  groupe `buildings-details`. Ses bâtiments sont **masqués dans la version légère** sans rien
  reconstruire : `setHiddenBuildings` range les triangles gardés en morceaux contigus
  (`geometry.groups`, matériau en tableau). three.js ne dessine, n'ombre et ne touche au lancer
  de rayons que ces morceaux ; l'export (`facetSourcesOf`) et les comptes (`cityStats`) aussi.
- Une mise à jour construit **la tuile la plus proche d'abord**, une à la fois, **en tranches
  de 8 ms** (`DETAIL_SLICE_MS`, `createBuildingsBuilder` : un bâtiment à la fois) en rendant la
  main au navigateur entre deux (une image) ; la tuile n'apparaît, et ses bâtiments ne
  disparaissent de la version légère, que quand elle est **finie, d'un bloc** : jamais de trou.
  Les tuiles trop loin sont retirées et libérées. Une seule mise à jour à la fois ; si le point
  visé bouge pendant ce temps, elle reprend le nouveau (une tuile devenue inutile en cours de
  construction est abandonnée).
- Un bâtiment d'une tuile détaillée est **exactement** celui d'une construction complète d'un
  bloc (mêmes voisins pour les murs mitoyens et les balcons, mêmes rues, même hasard ; testé) :
  le contexte des façades (`facadeContext`, index des emprises et des rues) est partagé par
  toutes les tuiles. Les normales sont calculées au fil de la construction (bit pour bit celles
  de `computeVertexNormals`, testé) : la fin d'une tuile ne fait plus que ranger les tableaux.
- La ville n'est jamais reconstruite en entier pour suivre la vue ; seul le changement de
  niveau (Simple / Détaillé) la reconstruit.

Export : le détail par proximité n'appauvrit jamais l'export, voir « Export du cadre » dans
`src/scene/city/README.md`. Mesures (1, 3, 6 km, Node et navigateur) : même fichier.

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

## Mesures des petits volumes (28/11/2026)

`facade.albi.test.ts` (`buildCity`, Node 26, mêmes données que les mesures des façades,
centre 2.1426, 43.9285), comparé au ticket 2/4 (façades seules) :

| Zone | Mode | Ville (triangles) | Bâtiments | Construction | Petits volumes |
| ---- | ---- | ----------------- | --------- | ------------ | -------------- |
| 1 km × 1 km | Simple | 81 018 (inchangé) | 33 591 (inchangé) | 169 ms | — |
| | Détaillé | 1 299 620 (1 093 222 avant, + 19 %) | 1 252 193 (1 045 795, + 20 %) | 1,6 s (1,2 s) | 1 176 bâtiments : 790 cheminées, 140 lucarnes, 2 043 balcons, 1 162 murs à devanture, 3 636 vitrines |
| 3 km × 3 km | Simple | 469 097 (inchangé) | 231 060 (inchangé) | 0,8 s | — |
| | Détaillé (à 750 m du centre) | 2 635 523 (2 330 767, + 13 %) | 2 397 486 (2 092 730, + 15 %) | 3,9 s (3,2 s) | 1 954 bâtiments : 1 518 cheminées, 270 lucarnes, 3 010 balcons, 1 634 devantures ; 10 464 bâtiments trop loin |
| | Détaillé, partout (`facadeFocus: null`) | 7 030 825 (6 409 659) | 6 792 788 | 7,8 s (6,9 s) | 7 511 bâtiments, 7 353 cheminées, 871 lucarnes, 5 954 balcons |

Environ la moitié du surcoût vient des volumes eux-mêmes (balcons surtout), l'autre de la
grille des murs : une vitrine ou une porte-fenêtre ajoute des altitudes à la triangulation
du mur qui la porte. Dans le navigateur (Chrome, 1 400 × 850) : 60 images/s en vue
d'ensemble, en rotation, en vue piéton, à 1 km comme à 3 km (`src/scene/city/README.md`).

## Mesures des façades (28/11/2026)

`facade.albi.test.ts` (`buildCity`, Node 26, données réelles centrées sur 2.1426, 43.9285) :

| Zone | Mode | Ville (triangles) | Bâtiments | Construction | Façades |
| ---- | ---- | ----------------- | --------- | ------------ | ------- |
| 1 km × 1 km (2 115 bâtiments) | Simple | 81 018 | 33 591 | 175 ms | — |
| | Détaillé | 1 093 222 | 1 045 795 | 1,2 s | 1 839 bâtiments, 41 553 fenêtres, 1 776 portes ; murs : 5 565 façades, 693 courts, 4 483 mitoyens, 92 coupes |
| 3 km × 3 km (16 672 bâtiments) | Simple | 469 097 | 231 060 | 0,72 s | — |
| | Détaillé (façades à 750 m du centre) | 2 330 767 | 2 092 730 | 3,2 s | 3 247 bâtiments, 70 035 fenêtres, 10 468 bâtiments trop loin |
| | Détaillé, façades partout (`facadeFocus: null`) | 6 409 659 | 6 171 622 | 6,9 s | 13 715 bâtiments, 223 489 fenêtres |

Une fenêtre coûte environ 16 triangles (10 pour le creux, 6 à 7 dans le mur percé), un mur à
bandes 10 de plus qu'un mur extrudé. Façades partout sur 3 km : 6 millions de triangles,
environ 600 Mo de sommets et 7 s de construction sans rendre la main ; d'où `maxDistanceM`.

Dans le navigateur (Chrome, `npm run dev`, RTX 2080, fenêtre 1 400 × 850), vue d'ensemble
puis vues rapprochées : voir `src/scene/city/README.md`.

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
