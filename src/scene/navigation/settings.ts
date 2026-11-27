/**
 * Réglages et types communs de la navigation : vue du ciel et vue à hauteur de piéton.
 * Unité : le mètre ; angles en radians sauf mention « Deg ».
 */

/** Les deux façons de se déplacer dans la ville. */
export type NavigationMode = 'ciel' | 'pieton';

/** État courant de la navigation, publié dans `appState.navigation`. */
export interface NavigationState {
  /** Mode affiché (pendant une transition : le mode d'arrivée). */
  readonly mode: NavigationMode;
  /** Vrai pendant l'animation d'un mode à l'autre (ou du recentrage). */
  readonly transition: boolean;
  /** Vrai quand la vue piéton est possible (une ville est affichée). */
  readonly canWalk: boolean;
  /** Option « Plus vite » de la vue piéton. */
  readonly fast: boolean;
}

export const INITIAL_NAVIGATION: NavigationState = { mode: 'ciel', transition: false, canWalk: false, fast: false };

/** Réglages de la vue piéton. */
export const WALK = {
  /** Hauteur des yeux au-dessus du sol (m). */
  eyeHeight: 1.6,
  /** Vitesse de marche (m/s) : un pas tranquille. */
  speed: 1.4,
  /** Vitesse avec « Plus vite » ou Maj (m/s) : à vélo, en gros. */
  fastSpeed: 6,
  /** Vitesse de rotation aux flèches gauche et droite (degrés par seconde). */
  turnSpeedDeg: 70,
  /** Rayon du piéton pour les collisions avec les murs (m). */
  radius: 0.35,
  /** Plus haute marche franchie d'un pas (m) : au-delà, c'est un mur (bord d'un tablier vu d'en bas). */
  maxStepUp: 0.6,
  /** Plus haute descente d'un pas (m) : au-delà, on ne saute pas (bord d'un pont). */
  maxStepDown: 1.2,
  /** Longueur maximale d'un sous-pas de déplacement (m), pour ne rien traverser. */
  maxSubstep: 0.25,
  /** Pas de temps maximal pris en compte d'une image à l'autre (s), après un à-coup. */
  maxDt: 0.1,
  /** Distance gardée au bord de la zone (m). */
  boundsMargin: 1,
  /** Rotation du regard par pixel glissé (degrés). */
  lookDegPerPixel: 0.2,
  /** Regard vers le haut ou le bas, au plus (degrés). */
  maxPitchDeg: 80,
  /** Lissage de la hauteur des yeux (1/s) : plus grand = suit le sol plus vite. */
  eyeSmoothing: 12,
  /** Rayon de recherche d'un endroit où se poser autour du point visé (m). */
  landingSearchRadius: 40,
  /** Inclinaison du regard en arrivant (degrés, négatif : un peu vers le bas). */
  landingPitchDeg: -4,
} as const;

/** Réglages de la vue du ciel. */
export const SKY = {
  /** Hauteur minimale de la caméra au-dessus du sol (m). */
  groundClearance: 4,
  /** Angle maximal depuis la verticale (degrés) : jamais tout à fait à l'horizontale. */
  maxPolarDeg: 84,
  /** En revenant de la vue piéton : distance de la caméra au point quitté (m). */
  returnDistance: 160,
  /** En revenant de la vue piéton : hauteur de vue au-dessus de l'horizon (degrés). */
  returnElevationDeg: 40,
  /** Déplacement au clavier, en fraction de la distance à la cible par seconde. */
  keyPanRate: 0.6,
  /**
   * Rotation par quarts de tour (option, désactivée par défaut) : la vue ne tourne plus
   * librement ; deux boutons du panneau et les flèches ← → la font tourner de 90°, glisser
   * au clic gauche ne fait plus que l'incliner. Faux : rotation libre à la souris.
   */
  quarterTurns: false,
} as const;

/**
 * Zoom de la vue du ciel « à la SimCity » (`skyZoom.ts`) : la molette avance par crans,
 * la caméra glisse en douceur vers la distance visée en gardant fixe le point sous la
 * souris, et s'incline avec la distance (carte de loin, façades de près).
 */
export const SKY_ZOOM = {
  /** Facteur de distance par cran de molette (1,25 : un cran rapproche de 20 %). */
  stepFactor: 1.25,
  /** Défilement d'un cran de molette ordinaire (pixels ; 3 lignes sous Firefox). */
  pixelsPerNotch: 100,
  /** Au plus tant de crans par événement (défilement « par page », molettes libres). */
  maxNotchesPerEvent: 3,
  /** Pincer sur un pavé tactile (Ctrl + molette) donne de petits écarts : multipliés par ce facteur. */
  pinchBoost: 10,
  /**
   * Constante de temps du glissement (s) : la caméra parcourt 95 % du chemin en 3 × cette
   * durée, soit ~0,22 s. Amorti exponentiel : un nouveau cran en cours de route repart
   * sans à-coup.
   */
  glideTimeConstantS: 0.075,
  /** Le point visé reste fixe s'il est à moins de tant de pixels du précédent (pavé tactile). */
  reanchorPixels: 3,
  /** Le point visé reste au moins à tant de degrés sous l'horizon pendant l'inclinaison. */
  horizonMarginDeg: 5,
  /**
   * Courbe d'inclinaison : angle de la caméra depuis la verticale selon la distance à la
   * cible. `farPolarDeg` à `farDistance` m et au-delà (vue presque verticale, comme une
   * carte), `nearPolarDeg` à `nearDistance` m et en deçà (on voit les façades) ; entre les
   * deux, une courbe en S (smoothstep) sur le logarithme de la distance : chaque cran
   * incline à peu près autant, plus doucement aux deux bouts.
   *
   * Règle quand l'utilisatrice a incliné elle-même (glisser au clic gauche) ou après
   * « Recentrer » : son angle est gardé tant qu'elle ne zoome pas. Chaque cran réduit
   * ensuite l'écart à la courbe de `returnPerNotch` (moitié par cran), sans jamais
   * redresser la vue en approchant ni l'abaisser en reculant.
   */
  tilt: {
    farDistance: 1500,
    farPolarDeg: 20,
    nearDistance: 40,
    nearPolarDeg: 72,
    returnPerNotch: 0.5,
  },
} as const;

/** Durées des transitions (ms). Nulles si l'utilisatrice préfère réduire les animations. */
export const TRANSITION = {
  /** D'une vue à l'autre. */
  modeMs: 1400,
  /** Retour au cadrage d'ensemble, nord en haut. */
  recenterMs: 900,
  /** Un quart de tour (option `SKY.quarterTurns`). */
  quarterTurnMs: 450,
} as const;
