# src/scene/navigation

Se promener dans la ville 3D, de deux façons : la **vue du ciel** (on tourne autour de la
ville) et la **vue à hauteur de piéton** (on marche dans les rues). Pensé pour quelqu'un
qui ne joue pas aux jeux vidéo : peu de commandes, mouvements doux, difficile de se perdre
(« Recentrer » ramène toujours à la vue d'ensemble).

```ts
const viewer = createViewer(container);   // crée la navigation (viewer.navigation)
viewer.showCity(city, city.userData.extent); // sol de marche lu dans city.userData.walk

viewer.navigation.toPedestrian();          // se poser au centre de l'écran
viewer.navigation.toSky();                 // remonter au-dessus de l'endroit quitté
viewer.navigation.recenter();              // vue d'ensemble, animée
viewer.navigation.state();                 // { mode: 'ciel' | 'pieton', transition, canWalk, fast }
viewer.navigation.pedestrian();            // position, altitude des pieds et des yeux, cap, inclinaison
viewer.navigation.goToView({ mode, position, target }); // rejoindre une vue enregistrée (animé)
viewer.navigation.centerDistance();        // distance à la ville au centre de l'écran (ou null)
```

Mode « Cadrer » (`src/scene/exportFrame/`) : la navigation reste active à travers le cadre ;
en orthographique, la vue rend avec une caméra orthographique recopiée de la caméra
perspective que la navigation déplace (option `pickCamera` : le double-clic vise ce qui est
affiché).

L'état courant est recopié dans `appState.navigation` (`src/main.ts`). Le panneau
(`src/ui/navigationPanel.ts`, en bas au centre) affiche « Vue du ciel » / « Vue piéton »,
« Recentrer », « Plus vite », la bascule « Bâtiments : Simple / Détaillé » (`appState.buildingDetail`,
voir `src/scene/buildings/README.md`), la flèche du nord et l'aide des commandes (masquable ;
aide et niveau de détail retenus dans `localStorage`).

## Commandes

| | Vue du ciel | Vue piéton |
|---|---|---|
| Tourner, incliner | glisser clic gauche ; flèches ← → | flèches ← → ; glisser la souris |
| Se déplacer | glisser clic droit (ou Maj + clic gauche) ; Z Q S D / W A S D, flèches ↑ ↓ | ↑ ↓ ou Z S (W S) ; pas de côté Q D (A D) |
| Zoomer / regarder | molette, vers le point visé (la vue s'incline en s'approchant) | glisser vers le haut ou le bas |
| Plus vite | Maj | Maj, ou « Plus vite » |
| Changer de vue | double-clic au sol, ou « Vue piéton » (centre de l'écran) | Échap, ou « Vue du ciel » ; double-clic au sol : y aller |
| Nord | clic sur la flèche du nord : regarder vers le nord | idem |

- **Claviers AZERTY et QWERTY** : les touches sont lues par leur **position**
  (`KeyboardEvent.code`) : la touche « Z » d'un AZERTY et « W » d'un QWERTY donnent toutes
  deux `KeyW`. Sans code connu, repli sur le caractère tapé (`keys.ts`).
- Le clavier n'est pris que si l'on ne tape pas dans un champ (recherche de commune) ni
  dans un autre panneau : il faut avoir cliqué dans la vue, ou sur le panneau de navigation.
- **Regard à la souris sans capture du pointeur** : on « attrape » le paysage en glissant,
  comme une photo panoramique (glisser à droite tourne la vue à gauche). Pas de verrouillage
  du pointeur (`requestPointerLock`) : la souris reste visible et libre.

## Vue du ciel (`sky.ts`)

OrbitControls, réglés dans `createViewer` puis bornés à chaque image :

- glisser déplace la ville à plat (`screenSpacePanning = false`) ; la molette zoome vers le
  point visé, « à la SimCity » (voir ci-dessous) ;
- zoom entre `minDistance` (8 m) et `maxDistance` (4 × la distance du cadrage d'ensemble) ;
- angle à 84° de la verticale au plus (`SKY.maxPolarDeg`) ;
- **cible gardée dans la zone** (et entre le plus bas et le plus haut de la ville) : la
  caméra suit du même déplacement, la vue ne tourne pas (`constrainSky`) ;
- **caméra au moins 4 m au-dessus du sol** (relief et tabliers) ;
- « Recentrer » revient au cadrage d'ensemble (`frameExtent`, nord en haut) en 0,9 s.

### Zoom « à la SimCity » (`skyZoom.ts`, réglages `SKY_ZOOM`)

La molette d'OrbitControls est remplacée (événement `wheel` écouté en capture sur la
fenêtre, dans `controller.ts`) ; le pincement à deux doigts d'un écran tactile reste celui
d'OrbitControls (sans la courbe d'inclinaison).

- **Crans** : chaque cran de molette multiplie la distance visée par 1,25 (`stepFactor`) ;
  un cran = 100 px de défilement, ou 3 lignes (Firefox). Pavé tactile et molettes fines
  donnent des fractions de cran ; pincer sur un pavé tactile (Ctrl + molette) est
  amplifié (× 10). Au plus 3 crans par événement.
- **Glissement amorti** : la caméra rejoint la distance visée par un amorti exponentiel
  (constante de temps 0,075 s : 95 % du chemin en ~0,22 s), sur le logarithme de la
  distance. Un cran de plus en cours de route repart de la distance *visée* : les crans
  s'additionnent, sans à-coup ni tremblement.
- **Point fixe sous la souris** : le point de la ville sous la souris (lancer de rayon, ou
  plan de la cible) reste au même pixel : caméra et cible se rapprochent de lui dans le
  même rapport (homothétie), la caméra restant sur le rayon de ce pixel même quand
  l'inclinaison change (`anchoredSkyPose`). Tant que la souris ne bouge pas de plus de
  3 px, le même point est gardé (pas de nouveau lancer de rayon à chaque événement du
  pavé tactile). Hors de la ville et au-dessus de l'horizon : zoom vers le centre.
- **Inclinaison liée au zoom** : angle depuis la verticale de 20° à 1 500 m et au-delà
  (comme une carte) à 72° à 40 m et en deçà (on voit les façades), courbe en S sur le
  logarithme de la distance (`SKY_ZOOM.tilt`, `tiltPolarDeg`). Le point visé reste au
  moins 5° sous l'horizon.
- **Règle quand l'utilisatrice incline elle-même** (glisser au clic gauche), ou après
  « Recentrer » (48° de la verticale) : son angle est gardé tant qu'elle ne zoome pas.
  Ensuite, chaque cran divise par deux l'écart à la courbe ; et le zoom ne redresse jamais
  la vue en approchant, ne l'abaisse jamais en reculant. Depuis la vue d'ensemble, la vue
  reste donc à 48° jusqu'à ~230 m, puis s'abaisse vers les façades ; en reculant, elle
  rejoint la courbe et redevient une carte.
- **Glisser, se déplacer au clavier, changer de vue, « Recentrer »** arrêtent le zoom en
  cours. **Sans animation** si le système demande de réduire les animations
  (`prefers-reduced-motion`) : chaque cran est appliqué tout de suite.
- Les bornes restent celles d'avant : distances `minDistance` / `maxDistance`, 84° au
  plus, cible dans la zone, caméra 4 m au-dessus du sol (`constrainSky`, après le zoom).

### Quarts de tour (option, désactivée)

`SKY.quarterTurns` (ou l'option `quarterTurns` de `createNavigation`) : faux par défaut,
la rotation reste libre à la souris. Vrai : deux boutons ↺ ↻ apparaissent dans le
panneau (vue du ciel), les flèches ← → tournent d'un quart de tour (0,45 s, deux appuis
rapprochés : un demi-tour), et glisser au clic gauche n'incline plus que la vue (l'azimut
est tenu).

## Vue piéton (`pedestrian.ts`, `walkSurface.ts`)

- **Yeux à 1,6 m** au-dessus du sol : le relief RGE ALTI (`Heightmap.heightAt`, altitudes
  NGF = `y` de la scène) ou le **tablier des ponts** (`userData.bridgeList` du groupe
  « routes », dessus droit d'un bout à l'autre, comme `addBridge` le construit). La hauteur
  des yeux suit le sol avec un léger lissage (jamais moins d'1 m au-dessus des pieds).
- **Vitesse** : 1,4 m/s (marche), 6 m/s avec « Plus vite » ou Maj ; rotation 70°/s aux
  flèches. Une image lente (> 0,1 s) ne fait pas faire de bond.
- **Collisions avec les bâtiments** : un disque de 0,35 m contre les emprises BD TOPO
  (index spatial en grille, `polygonIndex.ts`). Un pas bloqué est retenté en biais (±30°,
  ±60°) : on glisse le long des murs au lieu de s'y coller.
- **Eau** : on ne marche pas dans les surfaces d'eau (le Tarn), sauf sur un pont.
- **Ponts** : on monte sur le tablier par ses bouts (raccordés au relief + 0,3 m) ; on n'en
  saute pas (descente de plus de 1,2 m d'un pas refusée) ; sous un pont, sur un quai, on
  reste en bas (le tablier est hors de portée d'un pas, 0,6 m).
- **Zone** : on reste à 1 m du bord.
- **Se poser** : au point visé (double-clic au sol en vue du ciel, ou centre de l'écran) ;
  sur un toit, dans l'eau ou hors de la zone, à l'endroit libre le plus proche (40 m au
  plus), sinon un message « Impossible de se poser ici… ». Le regard garde le cap de la vue
  du ciel, un peu vers le bas.

## Transitions (`transition.ts`)

1,4 s d'une vue à l'autre, 0,9 s pour « Recentrer » et le nord. On glisse d'abord au-dessus
du point visé puis on s'y pose (on s'élève d'abord en remontant), sans roulis. **Aucune
animation** si le système demande de réduire les animations (`prefers-reduced-motion`) :
le changement est immédiat.

## Limites connues

- **Collisions sur l'emprise BD TOPO, pas sur le mesh dessiné** : les murs dessinés sont
  simplifiés (Douglas-Peucker 0,75 m) ; on peut s'arrêter jusqu'à ~0,75 m avant un mur ou
  l'effleurer de près. Les **monuments détaillés** (cathédrale…) sont arrêtés à leur emprise
  BD TOPO : une partie du modèle qui la déborde peut être traversée.
- Les piles, parapets et arbres ne bloquent pas (le tablier borne déjà la marche sur un
  pont : on s'arrête au bord, entre les parapets).
- Le sol de marche suit le relief interpolé (`heightAt`), pas le maillage simplifié du
  terrain : l'écart reste de quelques dizaines de centimètres (mesuré : 0,3 m sur la berge
  du Tarn).
- Pas de marche au toucher (tablette) en vue piéton : clavier nécessaire (regarder en
  glissant fonctionne, non vérifié sur un écran tactile).

## Fichiers

- `settings.ts` : modes, état, réglages (`WALK`, `SKY`, `TRANSITION`).
- `keys.ts` : touches → actions (AZERTY, QWERTY), champs de saisie.
- `walkSurface.ts` : sol de marche (altitude, ponts, eau, murs, glissement, endroit où se poser).
- `polygonIndex.ts` : index spatial et tests point / disque dans un polygone.
- `pedestrian.ts` : piéton (se poser, regarder, marcher).
- `sky.ts` : limites de la vue du ciel, retour au-dessus du piéton, déplacement au clavier.
- `skyZoom.ts` : zoom de la vue du ciel (crans, glissement, inclinaison, point fixe), quarts de tour.
- `transition.ts` : poses, interpolation, durées.
- `compass.ts` : cap de la vue et flèche du nord.
- `controller.ts` : branchement sur la caméra, OrbitControls, clavier et souris (seul
  fichier qui touche au DOM et à WebGL, non testé dans Node).
- `navigation.fixtures.ts` : petit monde de test (rivière, pont, viaduc, bâtiment).

Tout le reste est pur et testé avec Vitest, sans WebGL.

## Vérification (27/11/2026, Chrome, `npm run dev`, centre historique d'Albi)

Zone 2.1364, 43.924 → 2.1488, 43.933 : 2 105 bâtiments, 4 surfaces d'eau, 7 ponts.

- Double-clic sur le Pont-Vieux : posé sur le tablier à 148,3 m, yeux à 149,9 m ; 10 s
  « plus vite » vers le nord : 60 m le long du pont en glissant contre le parapet, pieds de
  148,3 à 147,75 m (pente du tablier), jamais dans l'eau.
- Échap : remontée à 160 m au-dessus du bout du pont, même cap ; « Recentrer » : vue
  d'ensemble.
- Berge nord (rive droite) face à la cathédrale et au palais de la Berbie, de l'autre côté
  du Tarn ; marche le long de la rivière (Z, D, Q).
- Marche droit sur une façade : arrêt à 0,35 m du mur, jamais à l'intérieur.
- Vue du ciel : cible arrêtée au bord de la zone, zoom arrière borné, caméra toujours au-dessus
  du sol ; `prefers-reduced-motion: reduce` : changements de vue immédiats.

### Zoom « à la SimCity » (27/11/2026, Chromium, `npm run dev`, même zone)

- Molette (16 crans, souris fixe sur le parvis de la cathédrale Sainte-Cécile) : distance
  1 094 → 31 m, × 0,8 par cran ; inclinaison 48° (vue d'ensemble) gardée jusqu'à 287 m,
  puis 50° à 230 m, 61° à 118 m, 70° à 60 m, 72° à 39 m ; le point visé n'a pas bougé de
  plus de 6 px à l'écran.
- En reculant (20 crans) : 72° à 38 m, 61° à 117 m, 38° à 358 m, 21° à 1 092 m, 20° au-delà :
  la ville redevient une carte.
- Pavé tactile simulé (60 petits défilements de 4 à 6 px) : la distance ne fait que
  décroître, au plus 0,4 % d'une image à l'autre.
- Vue redressée à la main (0°) puis un cran : 28°, puis 45°, 55°, 62° (retour à la courbe) ;
  vue abaissée à la main (84°) : gardée en approchant.
- `prefers-reduced-motion: reduce` : le cran est appliqué dans l'événement même. Vue
  piéton : la molette ne bouge rien.
- Option quarts de tour activée pour l'essai : ↻ (20° → −70°, animé), ← (retour), ← ←
  (demi-tour) ; glisser en biais ne change que l'inclinaison.
