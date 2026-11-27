/**
 * Limites de la vue du ciel : la cible reste dans la zone, la caméra au-dessus du sol.
 * La distance (zoom) est bornée par les contrôles (`minDistance`, `maxDistance` du
 * cadrage, `src/scene/framing.ts`) et l'angle par `SKY.maxPolarDeg`.
 *
 * Module pur : ni DOM ni WebGL. Coordonnées de la scène (`x` est, `y` haut, `z` sud).
 */
import type { LocalBBox } from '../../geo/types';
import type { ScenePoint } from '../../geo/sceneAxes';
import { lookDirection } from './pedestrian';
import { SKY } from './settings';

/** Emprise horizontale dans la scène. */
export interface SceneBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Emprise locale (nord = `y`) → emprise de la scène (sud = `z`). */
export function sceneBoundsOf(bounds: LocalBBox): SceneBounds {
  return { minX: bounds.minX, maxX: bounds.maxX, minZ: 0 - bounds.maxY, maxZ: 0 - bounds.minY };
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** Ce que la vue du ciel doit respecter. */
export interface SkyLimits {
  /** La cible reste dans cette emprise. */
  readonly bounds: SceneBounds;
  /** Altitudes permises de la cible (m) : du plus bas au plus haut de la ville. */
  readonly minTargetY: number;
  readonly maxTargetY: number;
  /** Altitude du sol (scène) sous un point (`x`, `z`) de la scène. */
  groundY(x: number, z: number): number;
  /** Hauteur minimale de la caméra au-dessus du sol (m). */
  readonly clearance: number;
}

/**
 * Corrige caméra et cible : la cible ramenée dans la zone (la caméra suit du même
 * déplacement, la vue ne tourne pas), puis la caméra remontée au-dessus du sol.
 * Renvoie `null` si rien n'est à corriger.
 */
export function constrainSky(
  camera: ScenePoint,
  target: ScenePoint,
  limits: SkyLimits,
): { camera: ScenePoint; target: ScenePoint } | null {
  const { bounds } = limits;
  const t = {
    x: clamp(target.x, bounds.minX, bounds.maxX),
    y: clamp(target.y, limits.minTargetY, Math.max(limits.minTargetY, limits.maxTargetY)),
    z: clamp(target.z, bounds.minZ, bounds.maxZ),
  };
  const c = { x: camera.x + t.x - target.x, y: camera.y + t.y - target.y, z: camera.z + t.z - target.z };
  const ground = limits.groundY(c.x, c.z);
  if (Number.isFinite(ground)) c.y = Math.max(c.y, ground + limits.clearance);
  const moved = t.x !== target.x || t.y !== target.y || t.z !== target.z || c.y !== camera.y + t.y - target.y;
  return moved ? { camera: c, target: t } : null;
}

/**
 * Caméra de la vue du ciel au-dessus d'un point quitté à pied : à `distance` m, à
 * `elevationDeg` au-dessus de l'horizon, regardant dans le même cap que le piéton.
 */
export function skyPoseOver(
  point: ScenePoint,
  heading: number,
  distance: number = SKY.returnDistance,
  elevationDeg: number = SKY.returnElevationDeg,
): { camera: ScenePoint; target: ScenePoint } {
  const forward = lookDirection(heading, (-elevationDeg * Math.PI) / 180);
  return {
    camera: { x: point.x - forward.x * distance, y: point.y - forward.y * distance, z: point.z - forward.z * distance },
    target: { ...point },
  };
}

/**
 * Déplacement de la cible au clavier (vue du ciel), dans le plan horizontal : `forward`
 * vers où regarde la caméra, `strafe` vers sa droite, à `rate` × distance par seconde.
 */
export function skyPanDelta(
  heading: number,
  forward: number,
  strafe: number,
  distance: number,
  dt: number,
  rate: number = SKY.keyPanRate,
): { x: number; z: number } {
  const length = Math.hypot(forward, strafe);
  if (length < 1e-9) return { x: 0, z: 0 };
  const step = (rate * distance * dt) / length;
  // Avant : (sin h, −cos h) dans la scène ; droite : (cos h, sin h).
  return {
    x: (Math.sin(heading) * forward + Math.cos(heading) * strafe) * step,
    z: (-Math.cos(heading) * forward + Math.sin(heading) * strafe) * step,
  };
}
