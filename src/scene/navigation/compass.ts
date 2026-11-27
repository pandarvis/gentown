/**
 * Indicateur du nord : le cap de la vue, et la rotation de la flèche « N » à l'écran.
 *
 * Module pur : ni DOM ni WebGL. Axes de la scène : `x` est, `y` haut, `z` sud.
 */
import type { ScenePoint } from '../../geo/sceneAxes';

/**
 * Cap de la vue en degrés (0 = l'écran regarde vers le nord, 90 = vers l'est), d'après la
 * direction du regard `forward` et le haut de l'écran `up` (tous deux dans la scène).
 * Regard presque vertical (vue de dessus) : c'est le haut de l'écran qui donne le cap.
 */
export function compassHeading(forward: ScenePoint, up: ScenePoint): number {
  const flat = Math.hypot(forward.x, forward.z);
  const [x, z] = flat > 0.1 ? [forward.x, forward.z] : [up.x, up.z];
  if (Math.hypot(x, z) < 1e-9) return 0;
  const degrees = (Math.atan2(x, -z) * 180) / Math.PI;
  return ((degrees % 360) + 360) % 360;
}

/** Rotation de la flèche du nord à l'écran (degrés, sens horaire) pour un cap donné. */
export function northArrowRotation(headingDeg: number): number {
  const r = -headingDeg;
  const normalized = ((r % 360) + 360) % 360;
  return normalized > 180 ? normalized - 360 : normalized;
}

/** Point cardinal le plus proche du cap, en français (« nord », « nord-est »…). */
export function cardinalOf(headingDeg: number): string {
  const names = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
  const index = Math.round((((headingDeg % 360) + 360) % 360) / 45) % 8;
  return names[index]!;
}
