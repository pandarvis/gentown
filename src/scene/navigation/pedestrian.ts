/**
 * La vue à hauteur de piéton : position, regard et pas, sur le sol de `walkSurface.ts`.
 *
 * Cap (`heading`) : angle **géographique** du regard, en radians, compté depuis le nord
 * vers l'est (0 = nord, π/2 = est), comme une boussole. Inclinaison (`pitch`) : positive
 * vers le haut.
 *
 * Module pur : ni DOM ni WebGL.
 */
import type { LocalPoint } from '../../geo/types';
import type { ScenePoint } from '../../geo/sceneAxes';
import type { MoveInput } from './keys';
import { WALK } from './settings';
import type { Footing, WalkSurface } from './walkSurface';

export interface PedestrianState {
  /** Position des pieds (repère local). */
  readonly point: LocalPoint;
  /** Altitude du sol sous les pieds (scène, m). */
  readonly feet: number;
  /** Altitude des yeux (scène, m) : suit `feet + eyeHeight` avec un léger lissage. */
  readonly eye: number;
  /** Cap du regard (radians, 0 = nord, π/2 = est). */
  readonly heading: number;
  /** Inclinaison du regard (radians, positive vers le haut). */
  readonly pitch: number;
}

const DEG = Math.PI / 180;

/** Angle ramené dans [0, 2π[. */
export function normalizeAngle(angle: number): number {
  const full = 2 * Math.PI;
  return ((angle % full) + full) % full;
}

/** Inclinaison bornée à ±`WALK.maxPitchDeg`. */
export function clampPitch(pitch: number): number {
  const max = WALK.maxPitchDeg * DEG;
  return Math.min(max, Math.max(-max, pitch));
}

/** Direction du regard dans la scène (`x` est, `y` haut, `z` sud), vecteur unitaire. */
export function lookDirection(heading: number, pitch: number): ScenePoint {
  const horizontal = Math.cos(pitch);
  return { x: Math.sin(heading) * horizontal, y: Math.sin(pitch), z: -Math.cos(heading) * horizontal };
}

/** Cap et inclinaison d'une direction de la scène (inverse de `lookDirection`). */
export function headingPitchOf(direction: ScenePoint): { heading: number; pitch: number } {
  const horizontal = Math.hypot(direction.x, direction.z);
  return {
    heading: horizontal > 1e-9 ? normalizeAngle(Math.atan2(direction.x, -direction.z)) : 0,
    pitch: Math.atan2(direction.y, horizontal),
  };
}

/** Position des yeux dans la scène. */
export function eyePosition(state: PedestrianState): ScenePoint {
  return { x: state.point.x, y: state.eye, z: 0 - state.point.y };
}

/**
 * Se pose près de `target` (repère local) : l'endroit libre le plus proche, les yeux à
 * `eyeHeight` au-dessus du sol. `null` s'il n'y a nulle part où se tenir.
 */
export function landPedestrian(
  surface: WalkSurface,
  target: LocalPoint,
  heading: number,
  pitch: number = WALK.landingPitchDeg * DEG,
): PedestrianState | null {
  const spot = surface.findStandingSpot(target);
  if (!spot) return null;
  return {
    point: spot.point,
    feet: spot.altitude,
    eye: spot.altitude + WALK.eyeHeight,
    heading: normalizeAngle(heading),
    pitch: clampPitch(pitch),
  };
}

/** Tourne le regard de `dx`, `dy` pixels glissés (on « attrape » la vue, comme une photo panoramique). */
export function lookBy(state: PedestrianState, dx: number, dy: number, degPerPixel: number = WALK.lookDegPerPixel): PedestrianState {
  return {
    ...state,
    heading: normalizeAngle(state.heading - dx * degPerPixel * DEG),
    pitch: clampPitch(state.pitch + dy * degPerPixel * DEG),
  };
}

/** Déplacement voulu (repère local, m) pendant `dt` secondes, à vitesse de marche. */
export function walkDelta(heading: number, input: MoveInput, dt: number): LocalPoint {
  const forward = { x: Math.sin(heading), y: Math.cos(heading) };
  const right = { x: Math.cos(heading), y: -Math.sin(heading) };
  let x = forward.x * input.forward + right.x * input.strafe;
  let y = forward.y * input.forward + right.y * input.strafe;
  const length = Math.hypot(x, y);
  if (length < 1e-9) return { x: 0, y: 0 };
  // En diagonale, pas plus vite que tout droit.
  const distance = (input.fast ? WALK.fastSpeed : WALK.speed) * dt;
  x = (x / length) * distance;
  y = (y / length) * distance;
  return { x, y };
}

/**
 * Une image de marche : rotation aux flèches, pas sur le sol (murs, eau, bord de la zone),
 * hauteur des yeux qui suit le sol en douceur.
 */
export function stepPedestrian(state: PedestrianState, input: MoveInput, dt: number, surface: WalkSurface): PedestrianState {
  const t = Math.min(Math.max(dt, 0), WALK.maxDt);
  const heading = normalizeAngle(state.heading + input.turn * WALK.turnSpeedDeg * DEG * t);
  const from: Footing = { point: state.point, altitude: state.feet };
  const moved = surface.move(from, walkDelta(heading, input, t));
  const target = moved.altitude + WALK.eyeHeight;
  const blend = 1 - Math.exp(-WALK.eyeSmoothing * t);
  // Jamais les yeux sous 1 m au-dessus du sol (marche montée d'un coup).
  const eye = Math.max(state.eye + (target - state.eye) * blend, moved.altitude + 1);
  return { point: moved.point, feet: moved.altitude, eye, heading, pitch: state.pitch };
}
