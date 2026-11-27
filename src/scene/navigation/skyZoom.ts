/**
 * Zoom de la vue du ciel « à la SimCity » : crans de molette, glissement amorti,
 * inclinaison liée à la distance, point fixe sous la souris, quarts de tour.
 *
 * Orientation de la caméra en coordonnées sphériques autour de la cible, comme
 * OrbitControls (`Spherical` de three.js) : `theta` (azimut, radians) compté depuis +z
 * (le sud) vers +x (l'est), `phi` (radians) l'angle depuis la verticale. Décalage de la
 * cible vers la caméra : (sin φ sin θ, cos φ, sin φ cos θ). `theta = 0` : caméra au sud,
 * nord en haut de l'écran.
 *
 * Module pur : ni DOM ni WebGL. Coordonnées de la scène (`x` est, `y` haut, `z` sud).
 */
import type { ScenePoint } from '../../geo/sceneAxes';
import { SKY, SKY_ZOOM } from './settings';

const DEG = Math.PI / 180;
const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** Courbe d'inclinaison : angle depuis la verticale (degrés) selon la distance (m). */
export interface TiltCurve {
  readonly nearDistance: number;
  readonly nearPolarDeg: number;
  readonly farDistance: number;
  readonly farPolarDeg: number;
  /** Part de l'écart à la courbe gardée à chaque cran (0,5 : la moitié). */
  readonly returnPerNotch: number;
}

/** Point de l'écran en coordonnées normalisées : −1 à gauche (en bas), +1 à droite (en haut). */
export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

// --- Molette -----------------------------------------------------------------------

/** `WheelEvent.deltaMode` : pixels, lignes, pages. */
const LINE_PIXELS = SKY_ZOOM.pixelsPerNotch / 3;
const PAGE_PIXELS = 800;

/**
 * Nombre de crans d'un événement de molette (fractionnaire au pavé tactile et aux
 * molettes fines) : positif pour reculer (défiler vers le bas), négatif pour approcher.
 * `pinch` : pincer sur un pavé tactile (le navigateur envoie Ctrl + molette).
 */
export function wheelNotches(deltaY: number, deltaMode: number, pinch = false): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 0;
  const pixels = deltaY * (deltaMode === 1 ? LINE_PIXELS : deltaMode === 2 ? PAGE_PIXELS : 1) * (pinch ? SKY_ZOOM.pinchBoost : 1);
  const max = SKY_ZOOM.maxNotchesPerEvent;
  return clamp(pixels / SKY_ZOOM.pixelsPerNotch, -max, max);
}

/** Distance visée après `notches` crans : facteur constant par cran, bornée. */
export function zoomGoalDistance(
  distance: number,
  notches: number,
  minDistance: number,
  maxDistance: number,
  stepFactor: number = SKY_ZOOM.stepFactor,
): number {
  return clamp(distance * stepFactor ** notches, minDistance, Math.max(minDistance, maxDistance));
}

// --- Inclinaison -------------------------------------------------------------------

/** Angle depuis la verticale (degrés) que la courbe donne à `distance` m. */
export function tiltPolarDeg(distance: number, curve: TiltCurve = SKY_ZOOM.tilt): number {
  const span = Math.log(curve.farDistance) - Math.log(curve.nearDistance);
  const t = span > 0 && distance > 0 ? clamp((Math.log(distance) - Math.log(curve.nearDistance)) / span, 0, 1) : distance > curve.nearDistance ? 1 : 0;
  const s = t * t * (3 - 2 * t); // smoothstep : départ et arrivée en douceur
  return curve.nearPolarDeg + (curve.farPolarDeg - curve.nearPolarDeg) * s;
}

/**
 * Angle visé (degrés depuis la verticale) après un zoom de `fromDistance` à `toDistance`
 * (`notches` crans), en partant de `polarDeg`. Sur la courbe, on la suit. Hors de la
 * courbe (l'utilisatrice a incliné la vue, ou « Recentrer »), l'écart est réduit de
 * `returnPerNotch` par cran ; et la vue ne se redresse jamais en approchant, ne
 * s'abaisse jamais en reculant.
 */
export function tiltAfterZoom(
  polarDeg: number,
  fromDistance: number,
  toDistance: number,
  notches: number,
  curve: TiltCurve = SKY_ZOOM.tilt,
  maxPolarDeg: number = SKY.maxPolarDeg,
): number {
  const offset = (polarDeg - tiltPolarDeg(fromDistance, curve)) * curve.returnPerNotch ** Math.abs(notches);
  let next = tiltPolarDeg(toDistance, curve) + (Math.abs(offset) < 0.25 ? 0 : offset);
  if (toDistance < fromDistance) next = Math.max(next, polarDeg);
  else if (toDistance > fromDistance) next = Math.min(next, polarDeg);
  return clamp(next, 0, maxPolarDeg);
}

/**
 * Angle depuis la verticale (degrés) au-delà duquel le point de l'écran de hauteur
 * `ndcY` regarderait l'horizon (champ vertical `fovDeg`) : le point visé doit rester au
 * sol, à `marginDeg` sous l'horizon au moins.
 */
export function maxPolarForCursor(ndcY: number, fovDeg: number, marginDeg: number = SKY_ZOOM.horizonMarginDeg): number {
  const above = Math.atan(ndcY * Math.tan((fovDeg * DEG) / 2)) / DEG;
  return 90 - marginDeg - above;
}

// --- Glissement --------------------------------------------------------------------

/** Distance (m) et inclinaison (degrés depuis la verticale) de la vue du ciel. */
export interface ZoomPose {
  readonly distance: number;
  readonly polarDeg: number;
}

/**
 * Un pas du glissement amorti vers `goal` en `dt` s (constante de temps `tau` s) : la
 * distance suit son logarithme (chaque cran dure autant, de près comme de loin).
 * `done` quand l'écart ne se voit plus (la pose est alors exactement `goal`).
 */
export function glideStep(
  current: ZoomPose,
  goal: ZoomPose,
  dt: number,
  tau: number = SKY_ZOOM.glideTimeConstantS,
): ZoomPose & { readonly done: boolean } {
  const a = tau > 0 ? 1 - Math.exp(-Math.max(0, dt) / tau) : 1;
  const logD = Math.log(current.distance) + (Math.log(goal.distance) - Math.log(current.distance)) * a;
  const polarDeg = current.polarDeg + (goal.polarDeg - current.polarDeg) * a;
  const done = Math.abs(logD - Math.log(goal.distance)) < 1e-3 && Math.abs(polarDeg - goal.polarDeg) < 0.02;
  return done ? { ...goal, done } : { distance: Math.exp(logD), polarDeg, done };
}

// --- Point fixe sous la souris -----------------------------------------------------

/** Vecteur unitaire de la cible vers la caméra (azimut `theta`, `phi` depuis la verticale). */
export function orbitOffset(theta: number, phi: number): ScenePoint {
  return { x: Math.sin(phi) * Math.sin(theta), y: Math.cos(phi), z: Math.sin(phi) * Math.cos(theta) };
}

/** Azimut et angle depuis la verticale d'une caméra en `camera` qui vise `target`. */
export function orbitAngles(camera: ScenePoint, target: ScenePoint): { theta: number; phi: number; distance: number } {
  const dx = camera.x - target.x;
  const dy = camera.y - target.y;
  const dz = camera.z - target.z;
  const distance = Math.hypot(dx, dy, dz);
  return { theta: Math.atan2(dx, dz), phi: distance > 0 ? Math.acos(clamp(dy / distance, -1, 1)) : 0, distance };
}

/**
 * Direction (unitaire) du rayon qui part de la caméra et passe par le point `ndc` de
 * l'écran, pour une caméra orientée (`theta`, `phi`) sans roulis, de champ vertical
 * `fovDeg` et de rapport `aspect` (comme `camera.lookAt` de three.js).
 */
export function cursorRay(theta: number, phi: number, ndc: ScreenPoint, fovDeg: number, aspect: number): ScenePoint {
  const back = orbitOffset(theta, phi);
  const right = { x: Math.cos(theta), y: 0, z: -Math.sin(theta) };
  // Haut de l'écran = arrière × droite.
  const up = {
    x: back.y * right.z - back.z * right.y,
    y: back.z * right.x - back.x * right.z,
    z: back.x * right.y - back.y * right.x,
  };
  const tanV = Math.tan((fovDeg * DEG) / 2);
  const sx = ndc.x * tanV * aspect;
  const sy = ndc.y * tanV;
  const d = {
    x: right.x * sx + up.x * sy - back.x,
    y: right.y * sx + up.y * sy - back.y,
    z: right.z * sx + up.z * sy - back.z,
  };
  const n = Math.hypot(d.x, d.y, d.z);
  return { x: d.x / n, y: d.y / n, z: d.z / n };
}

/**
 * Ce qu'il faut pour placer la caméra en gardant le point visé sous la souris. Le zoom
 * est une homothétie de centre le point visé : distance à la cible (`distance`) et
 * distance au point visé (`along`) changent dans le même rapport.
 */
export interface AnchoredZoom {
  /** Point de la ville sous la souris (scène). */
  readonly anchor: ScenePoint;
  /** Où il est à l'écran (coordonnées normalisées). */
  readonly ndc: ScreenPoint;
  readonly theta: number;
  readonly phi: number;
  /** Distance de la caméra à la cible (m) : le niveau de zoom (bornes, courbe d'inclinaison). */
  readonly distance: number;
  /** Distance de la caméra au point visé (m). */
  readonly along: number;
  readonly fovDeg: number;
  readonly aspect: number;
}

/**
 * Caméra et cible telles que `anchor` reste au point `ndc` de l'écran : la caméra est
 * sur le rayon de ce point, à `along` m du point visé, orientée (`theta`, `phi`), sa
 * cible à `distance` m devant elle. `null` si une distance n'est pas positive.
 */
export function anchoredSkyPose(zoom: AnchoredZoom): { camera: ScenePoint; target: ScenePoint } | null {
  const { anchor, theta, phi, distance, along } = zoom;
  if (!(distance > 0) || !(along > 0)) return null;
  const ray = cursorRay(theta, phi, zoom.ndc, zoom.fovDeg, zoom.aspect);
  const camera = { x: anchor.x - ray.x * along, y: anchor.y - ray.y * along, z: anchor.z - ray.z * along };
  const back = orbitOffset(theta, phi);
  const target = { x: camera.x - back.x * distance, y: camera.y - back.y * distance, z: camera.z - back.z * distance };
  return { camera, target };
}

// --- Quarts de tour ----------------------------------------------------------------

/** Sens d'un quart de tour, comme les flèches ← → (« droite » : la ville tourne vers la gauche). */
export type TurnDirection = 'gauche' | 'droite';

/** Azimut après un quart de tour (radians) : `theta` ± 90°. */
export function quarterTurnGoal(theta: number, direction: TurnDirection): number {
  return theta + (direction === 'droite' ? -Math.PI / 2 : Math.PI / 2);
}
