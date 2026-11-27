/**
 * État et réglages du mode « Cadrer » : actif ou non, format choisi, projection.
 * Logique pure.
 */
import { DEFAULT_FORMAT_CHOICE, type FormatChoice } from './formats';
import type { FrameMargins, Projection, Viewport } from './projection';

/** Mode « Cadrer », publié dans `appState.framing`. */
export interface FramingState {
  /** Vrai pendant le cadrage : cadre affiché, panneau ouvert, projection appliquée à la vue. */
  readonly active: boolean;
  readonly format: FormatChoice;
  readonly projection: Projection;
}

export const INITIAL_FRAMING: FramingState = { active: false, format: DEFAULT_FORMAT_CHOICE, projection: 'perspective' };

/** Réglages de l'affichage du cadre. */
export const FRAMING_LAYOUT = {
  /** Marge verticale, en haut comme en bas (px) : laisse voir la barre de navigation. */
  marginY: 96,
  /** Marge horizontale minimale (px). */
  marginX: 16,
  /**
   * Largeur réservée de chaque côté sur une fenêtre large (px) : le panneau « Cadrer » à
   * gauche, le panneau des données de la zone à droite, marges comprises.
   */
  panelReserve: 360,
  /** En deçà de cette largeur de fenêtre, le panneau passe par-dessus le cadre. */
  panelReserveMinWidth: 1000,
  /** Distance du point visé en vue piéton quand rien n'est touché au centre de l'écran (m). */
  pedestrianReferenceDistance: 60,
} as const;

/**
 * Marges du cadre pour une fenêtre : de quoi laisser la barre de navigation en bas et le
 * panneau à gauche (sur une fenêtre assez large). Symétriques : le cadre reste centré.
 * `bottomReserve` : hauteur occupée en bas par la barre de navigation (px), quand elle
 * dépasse `marginY` (fenêtre étroite : la barre passe sur deux lignes).
 */
export function frameMarginsFor(viewport: Viewport, bottomReserve = 0): FrameMargins {
  const x = viewport.width >= FRAMING_LAYOUT.panelReserveMinWidth ? FRAMING_LAYOUT.panelReserve : FRAMING_LAYOUT.marginX;
  const y = Math.max(FRAMING_LAYOUT.marginY, Number.isFinite(bottomReserve) ? bottomReserve : 0);
  return { x, y };
}
