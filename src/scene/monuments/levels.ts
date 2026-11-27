/**
 * Niveaux d'un monument décrit par des **altitudes réelles** (NGF, mesurées sur le LiDAR
 * HD ou la BD TOPO) plutôt que par des hauteurs au-dessus d'un sol unique : utile à flanc
 * de pente, où le sol du modèle (le plus bas du relief sous son emprise) peut être bien
 * plus bas que l'entrée du bâtiment.
 *
 * Module pur : ni DOM ni WebGL.
 */
import type { MonumentBuildContext } from './types';

/** Écart maximal (m) entre le sol reçu et l'altitude de référence pour s'y fier. */
export const MAX_GROUND_GAP_M = 25;

/** Hauteur minimale (m) d'un volume quand son altitude tombe sous la base (relief inattendu). */
export const MIN_VOLUME_HEIGHT_M = 0.3;

/** Conversion des altitudes réelles d'un monument en hauteurs dans son repère. */
export interface ModelLevels {
  /** Altitude NGF du sol `z = 0` retenue. */
  readonly ground: number;
  /** Hauteur dans le repère du modèle d'une altitude NGF. */
  at(altitude: number): number;
  /**
   * Haut d'un volume qui part de la hauteur `from` (repère du modèle) et monte jusqu'à
   * l'altitude NGF `altitude` : au moins `MIN_VOLUME_HEIGHT_M` au-dessus de `from`, pour
   * qu'un volume reste valide si le relief réel est plus haut que prévu.
   */
  top(altitude: number, from: number): number;
}

/**
 * Niveaux d'un modèle : `context.ground` (altitude du sol du modèle) s'il est connu et à
 * moins de `MAX_GROUND_GAP_M` de `reference`, sinon `reference` (le sol IGN du bâtiment,
 * `altitude_minimale_sol`) : sans relief (tests, sol par défaut à 0), le modèle garde ses
 * proportions.
 */
export function modelLevels(context: MonumentBuildContext, reference: number): ModelLevels {
  const { ground } = context;
  const z0 = ground !== undefined && Number.isFinite(ground) && Math.abs(ground - reference) <= MAX_GROUND_GAP_M ? ground : reference;
  return {
    ground: z0,
    at: (altitude) => altitude - z0,
    top: (altitude, from) => Math.max(altitude - z0, from + MIN_VOLUME_HEIGHT_M),
  };
}
