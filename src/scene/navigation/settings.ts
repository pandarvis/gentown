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
} as const;

/** Durées des transitions (ms). Nulles si l'utilisatrice préfère réduire les animations. */
export const TRANSITION = {
  /** D'une vue à l'autre. */
  modeMs: 1400,
  /** Retour au cadrage d'ensemble, nord en haut. */
  recenterMs: 900,
} as const;
