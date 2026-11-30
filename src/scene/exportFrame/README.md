# src/scene/exportFrame

Cadrer la vue à fabriquer en bois, et décrire **sans ambiguïté** ce qui sera exporté.
L'objet `exportFrame` (dans `appState.exportFrame`) est l'**entrée de l'export SVG** :
chaque facette visible dans ce cadre deviendra un polygone fermé portant sa catégorie.

```ts
import { cameraFromExportFrame, parseExportFrame } from './scene/exportFrame';

const frame = appState.get().exportFrame;          // null tant que rien n'est validé
const camera = cameraFromExportFrame(frame!);      // PerspectiveCamera ou OrthographicCamera
// camera.projectionMatrix × camera.matrixWorldInverse : coordonnées normalisées
// x, y ∈ [−1, 1] = exactement le cadre ; x = −1 bord gauche, y = +1 bord haut.
// Position sur la pièce (mm, origine en haut à gauche) :
//   u = (x + 1) / 2 × frame.format.widthMm,   v = (1 − y) / 2 × frame.format.heightMm
```

## Le mode « Cadrer » (interface)

- Bouton **« Cadrer la vue »** dans la barre de navigation (actif quand la ville est
  construite). Un cadre au format choisi s'affiche par-dessus la vue, hors du cadre
  assombri ; la navigation (vue du ciel ou piéton) continue **à travers** le cadre
  (`pointer-events: none`).
- Le cadre est **centré** dans la vue et **toujours entièrement dans la fenêtre** : le plus
  grand rectangle au rapport du format, moins des marges (`frameRect`, `frameMarginsFor`) :
  96 px en haut et en bas, ou plus si la barre de navigation passe sur deux lignes ; 360 px
  de chaque côté sur une fenêtre d'au moins 1 000 px (panneau à gauche, données de la
  zone à droite), 16 px sinon. Les marges cèdent sur une fenêtre minuscule.
- Panneau à gauche (`src/ui/framingPanel.ts`) : format, projection, rappel de l'échelle,
  « Valider le cadrage », « Exporter en SVG » (`src/ui/svgExportSection.ts`, voir
  `src/scene/export/README.md`), vues enregistrées. « × » ou le bouton de la barre : terminer.
  Pendant le cadrage, l'aide des commandes est masquée et les panneaux des coins
  s'estompent (opaques au survol) pour laisser voir les bords du cadre.

### Formats (`formats.ts`)

| Choix | Largeur × hauteur (mm) |
|---|---|
| A4 paysage / portrait | 297 × 210 / 210 × 297 |
| A3 paysage / portrait | 420 × 297 / 297 × 420 |
| Carré | 300 × 300 |
| Dimensions de la pièce | saisies en cm (« 42 », « 29,7 »), de 1 à 500 cm |

### Projection (`projection.ts`)

- **Perspective** : la vue telle qu'on la voit.
- **Orthographique** : sans point de fuite (maquette, axonométrie).

La navigation déplace toujours la caméra **perspective**. En orthographique, la vue
(`createViewer`, `setProjection`) rend avec une `OrthographicCamera` recopiée à chaque
image : **même position, même regard, mêmes plans de coupe**, et **même taille au point
visé** : demi-hauteur = `d × tan(champ / 2)`, où `d` est la distance du point visé au
centre de l'écran (la cible en vue du ciel ; en vue piéton, la ville touchée au centre,
mesurée au plus deux fois par seconde, 60 m si rien n'est touché). Basculer ne fait donc
pas bouger le point de vue, ni le centre, ni l'échelle au centre ; zoomer (molette)
continue de rapprocher la caméra, et la vue orthographique grandit d'autant.

### Échelle

« 1 cm ≈ 25 m (1:2 500) » : mètres de la ville par centimètre de la pièce, **au centre du
cadre**, perpendiculairement au regard (`metersPerCm` : hauteur vue à la distance `d`,
divisée par la hauteur de la pièce). Exacte partout en orthographique (« à la même échelle
dans toute la profondeur ») ; approchée en perspective, en vue du ciel. Non chiffrée en vue
piéton en perspective, où elle change du tout au tout entre le premier plan et l'horizon.
Arrondie à deux chiffres significatifs.

### Vues enregistrées (`savedViews.ts`)

« Enregistrer cette vue » (nom facultatif : « Vue 1 », « Vue 2 »… ; un nom déjà pris est
remplacé) garde le mode (ciel ou piéton), la position de la caméra, le point visé, la
projection et le format. Cliquer une vue y revient (animé, `navigation.goToView`), avec
son format et sa projection ; « × » la supprime.

Stockage : `localStorage`, une clé **par zone** :
`gentown.vues-enregistrees.<ouest>,<sud>,<est>,<nord>` (degrés à 5 décimales), valeur
`{ "version": 1, "views": [...] }`, 50 vues au plus. Une vue abîmée est ignorée ; un
stockage refusé (navigation privée) est signalé dans le panneau.

## Contrat `exportFrame` (version 1)

Objet JSON simple (aucune instance three.js), produit par `buildExportFrame` au clic sur
« Valider le cadrage », relu et vérifié par `parseExportFrame` (lève `ExportFrameError`).
Effacé (`null`) quand la zone ou la commune change. Les nombres sont arrondis au dixième
de millimètre (positions) ou à 10⁻⁸ (vecteurs unitaires).

**Repère** : la scène three.js, en **mètres** : `x` = est, `y` = haut (altitude NGF),
`z` = **sud** (`src/geo/sceneAxes.ts`). Origine `x = 0, z = 0` : centre de la zone
(`zone.origin`), axes alignés sur le nord vrai.

| Champ | Type | Sens |
|---|---|---|
| `version` | `1` | version du contrat |
| `createdAt` | ISO 8601 (UTC) | date de validation |
| `axes` | texte | rappel du repère ci-dessus |
| `zone.bbox` | `{ west, south, east, north }` | emprise de la zone, WGS84 (degrés) |
| `zone.origin` | `{ lon, lat }` | origine de la scène (centre de l'emprise) |
| `zone.extent` | `{ min, max }` ou `null` | boîte englobante de la ville dans la scène (m) |
| `format.id` | `a4-paysage`, `a4-portrait`, `a3-paysage`, `a3-portrait`, `carre`, `sur-mesure` | format choisi |
| `format.label` | texte | « A4 paysage », « 60 × 40 cm » |
| `format.widthMm`, `format.heightMm` | mm | **dimensions physiques** de la pièce, déjà orientées |
| `format.orientation` | `paysage`, `portrait`, `carre` | |
| `aspect` | nombre | largeur / hauteur = `widthMm / heightMm` = rapport du cadre |
| `camera.projection` | `perspective` ou `orthographique` | |
| `camera.position` | `{ x, y, z }` | position de la caméra (m) |
| `camera.target` | `{ x, y, z }` | point visé au centre du cadre, à `view.referenceDistance` m |
| `camera.direction` | unitaire | regard = `normalize(target − position)` |
| `camera.up` | unitaire, ⟂ `direction` | haut du cadre (pas de roulis : le haut est vertical vu de face) |
| `camera.fovDeg` | degrés ou `null` | perspective : champ **vertical** du cadre ; `null` en orthographique |
| `camera.halfWidth`, `camera.halfHeight` | m ou `null` | orthographique : demi-largeur et demi-hauteur du cadre ; `null` en perspective |
| `camera.near`, `camera.far` | m | plans de coupe, le long du regard depuis `position` |
| `view.mode` | `ciel` ou `pieton` | comment la vue a été obtenue |
| `view.referenceDistance` | m | distance caméra → point visé au centre |
| `scale.metersPerCm` | m/cm | échelle au centre du cadre |
| `scale.ratio`, `scale.label` | nombre, texte | 1700, « 1 cm ≈ 17 m » |
| `screen.viewport`, `screen.frame` | px CSS | pour information : fenêtre et cadre à l'écran |
| `detail` | `simple` ou `detaille`, **facultatif** | niveau de détail des bâtiments choisi à la validation (`appState.buildingDetail`) ; absent des cadrages validés avant lui |

Règles :

- **Le cadre est exactement le volume de vue de cette caméra**, au rapport `aspect` :
  perspective `PerspectiveCamera(fovDeg, aspect, near, far)` ; orthographique
  `OrthographicCamera(−halfWidth, halfWidth, halfHeight, −halfHeight, near, far)` ; placée en
  `position`, `up` = `camera.up`, `lookAt(target)` (`cameraFromExportFrame`). Tout ce qui se
  projette dans `[−1, 1]²` (et entre `near` et `far`) est dans la pièce, rien d'autre.
- En orthographique aussi, la caméra est en `position` : ce qui est **derrière** elle (ou
  plus près que `near`) n'est pas exporté, comme à l'écran.
- Le cadre à l'écran étant centré, la caméra de l'export a le même axe que celle de la vue :
  seuls le champ (perspective) ou la demi-hauteur (orthographique) sont réduits, dans le
  rapport hauteur du cadre / hauteur de la vue (`exportCamera`).
- Une même vue validée en perspective puis en orthographique donne la même `position`, la
  même `target`, le même `up` et la même échelle au centre.
- **Niveau de détail** (`detail`, ajouté sans changer de version : champ facultatif, donc
  compatible) : en `detaille`, tous les bâtiments vus dans le cadre sont exportés au niveau
  Détaillé **complet** (façades, petits volumes), quelle que soit leur distance au point visé ;
  le détail par proximité de la vue n'appauvrit jamais l'export (`buildExportCity`,
  `src/scene/city/README.md`). Absent (ancien cadrage) : le niveau de la ville affichée.
  `parseExportFrame` relit les cadrages avec ou sans ce champ et refuse une autre valeur.
- Pour changer le contrat : augmenter `EXPORT_FRAME_VERSION` et adapter `parseExportFrame`.

Exemple (cathédrale Sainte-Cécile et Pont-Vieux, A4 paysage, orthographique) :

```json
{
  "version": 1,
  "createdAt": "2026-11-27T21:24:00.000Z",
  "axes": "scène three.js, en mètres : x = est, y = haut (altitude NGF), z = sud",
  "zone": {
    "bbox": { "west": 2.1364, "south": 43.924, "east": 2.1488, "north": 43.933 },
    "origin": { "lon": 2.1426, "lat": 43.9285 },
    "extent": { "min": { "x": …, "y": …, "z": … }, "max": { "x": …, "y": …, "z": … } }
  },
  "format": { "id": "a4-paysage", "label": "A4 paysage", "widthMm": 297, "heightMm": 210, "orientation": "paysage" },
  "aspect": 1.4142857142857144,
  "camera": {
    "projection": "orthographique",
    "position": { "x": 193.6968, "y": 630.9813, "z": 177.915 },
    "target": { "x": 79.269, "y": 182.091, "z": -136.4728 },
    "direction": { "x": -0.20438886, "y": -0.80179956, "z": -0.56155378 },
    "up": { "x": -0.2742316, "y": 0.59759305, "z": -0.75344513 },
    "fovDeg": null,
    "halfWidth": 255.2625,
    "halfHeight": 180.4887,
    "near": 2.6958,
    "far": 2354.8752
  },
  "view": { "mode": "ciel", "referenceDistance": 559.8535 },
  "scale": { "metersPerCm": 17.1894, "ratio": 1700, "label": "1 cm ≈ 17 m" },
  "screen": { "viewport": { "width": 1600, "height": 900 }, "frame": { "left": 360, "top": 138.9, "width": 880, "height": 622.2 } },
  "detail": "detaille"
}
```

(Valeurs relevées dans le navigateur ; `zone.extent` abrégé, secondes de `createdAt` arrondies.)

## Limites connues

- **Vue piéton en orthographique** : c'est une élévation centrée sur les yeux. En regardant
  à l'horizontale, la moitié basse de l'image est sous le sol et reste vide ; baisser le
  regard ou cadrer depuis le ciel.
- **Molette en orthographique** : le zoom garde fixe le point sous la souris *dans la vue
  perspective* (invisible) ; en orthographique, ce point peut glisser un peu quand la vue
  s'incline. Le double-clic (se poser) vise bien ce qui est affiché.
- **Petite fenêtre** (moins de ~1 000 × 650 px) : les panneaux des coins peuvent couvrir
  un bord du cadre (ils s'estompent pendant le cadrage) ; le cadre reste entièrement dans
  la fenêtre.
- L'échelle est celle du centre : en perspective, le premier plan est plus grand.

## Fichiers

- `formats.ts` : formats, dimensions saisies, libellés.
- `projection.ts` : cadre à l'écran, perspective ↔ orthographique, caméra de l'export, échelle.
- `exportFrame.ts` : le contrat, `buildExportFrame`, `serializeExportFrame`,
  `parseExportFrame`, `cameraFromExportFrame`.
- `savedViews.ts` : vues enregistrées, stockage par zone.
- `settings.ts` : état du mode « Cadrer » (`appState.framing`), marges du cadre.
- `exportFrame.fixtures.ts` : vues de test (Albi), stockage en mémoire.

Tout est pur et testé avec Vitest, sans WebGL (`*.test.ts`). Le branchement DOM est dans
`src/ui/framingPanel.ts` (textes et état d'affichage purs : `framingPanelModel.ts`) ; le
rendu orthographique dans `src/scene/viewer.ts`.

## Vérification (27/11/2026, Chromium, `npm run dev`, centre historique d'Albi)

Zone 2.1364, 43.924 → 2.1488, 43.933 (2 105 bâtiments), fenêtre 1 600 × 900.

- « Cadrer la vue » : cadre A4 paysage 880 × 622 px, centré, hors-cadre assombri ;
  vue d'ensemble : 1 cm ≈ 34 m.
- Molette vers la cathédrale, un cran en arrière, décalage au clavier (D, Z) : cathédrale
  Sainte-Cécile, palais de la Berbie et Pont-Vieux dans le cadre ; 1 cm ≈ 17 m (1:1 700).
- « Valider » en perspective : champ du cadre 35,7° (vue : 50°). Points de la ville vus à
  2 px des coins du cadre, projetés par `cameraFromExportFrame` (après aller-retour JSON) :
  (−0,995 ; 0,994) et (0,995 ; −0,994), centre (0 ; 0) : le cadre exporté est exactement
  celui affiché.
- « Orthographique » : caméra de navigation inchangée, même centre, même échelle
  (1 cm ≈ 17 m, « à la même échelle dans toute la profondeur ») ; validé : demi-largeur
  255,3 m, demi-hauteur 180,5 m ; mêmes coins (±0,995).
- Dimensions 60 × « abc » : message d'erreur, « Valider » inactif ; 60 × 25 cm : cadre au
  rapport 2,40. A4 portrait : 500 × 708 px. Vue piéton en orthographique : 1 cm ≈ 2,9 m ;
  en perspective : « Échelle variable en vue piéton… ».
- Deux vues enregistrées ; après rechargement de la page et de la zone : toutes deux
  listées ; « Cathédrale et Pont-Vieux » revient à la même position (au centimètre), en
  A4 paysage orthographique ; la vue piéton se repose au même endroit ; suppression
  conservée dans `localStorage`. « Terminer » : retour en perspective.
- Fenêtre 900 × 600, vue piéton (barre de navigation sur deux lignes) : le cadre
  s'arrête au-dessus de la barre.
