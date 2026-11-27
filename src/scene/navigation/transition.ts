/**
 * Transitions douces de la caméra : d'une vue à l'autre, et retour au cadrage d'ensemble.
 *
 * Une pose est une position et un regard (cap, inclinaison) : jamais de roulis, la ville
 * reste droite pendant l'animation. En descendant vers le sol, on glisse d'abord au-dessus
 * du point visé puis on s'y pose ; en remontant, on s'élève d'abord. Durée nulle si
 * l'utilisatrice préfère réduire les animations (`prefers-reduced-motion`).
 *
 * Module pur : ni DOM ni WebGL.
 */
import type { ScenePoint } from '../../geo/sceneAxes';
import { headingPitchOf, normalizeAngle } from './pedestrian';
import { TRANSITION } from './settings';

export interface CameraPose {
  readonly position: ScenePoint;
  /** Cap du regard (radians, 0 = nord, π/2 = est). */
  readonly heading: number;
  /** Inclinaison du regard (radians, positive vers le haut). */
  readonly pitch: number;
}

/** Pose d'une caméra placée en `position` qui regarde `target`. */
export function poseLookingAt(position: ScenePoint, target: ScenePoint): CameraPose {
  const { heading, pitch } = headingPitchOf({ x: target.x - position.x, y: target.y - position.y, z: target.z - position.z });
  return { position: { ...position }, heading, pitch };
}

/** Accélère puis ralentit, de 0 à 1. */
export function easeInOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/** Écart d'angle le plus court de `from` à `to` (radians, dans ]−π, π]). */
export function shortestAngle(from: number, to: number): number {
  const d = normalizeAngle(to - from);
  return d > Math.PI ? d - 2 * Math.PI : d;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Pose à l'instant `t` (0 → 1) d'une transition de `a` à `b`. Le déplacement horizontal
 * et la montée (ou la descente) sont décalés : on descend après avoir glissé, on monte
 * avant de glisser, pour ne pas traverser les toits.
 */
export function interpolatePose(a: CameraPose, b: CameraPose, t: number): CameraPose {
  const x = Math.min(1, Math.max(0, t));
  const early = easeInOutCubic(x / 0.75);
  const late = easeInOutCubic((x - 0.25) / 0.75);
  const descending = b.position.y < a.position.y;
  const horizontal = descending ? early : late;
  const vertical = descending ? late : early;
  const turn = easeInOutCubic(x);
  return {
    position: {
      x: lerp(a.position.x, b.position.x, horizontal),
      y: lerp(a.position.y, b.position.y, vertical),
      z: lerp(a.position.z, b.position.z, horizontal),
    },
    heading: normalizeAngle(a.heading + shortestAngle(a.heading, b.heading) * turn),
    pitch: lerp(a.pitch, b.pitch, turn),
  };
}

/** Durée d'une transition (ms) : nulle si l'utilisatrice préfère réduire les animations. */
export function transitionDuration(kind: 'mode' | 'recentrer', reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  return kind === 'mode' ? TRANSITION.modeMs : TRANSITION.recenterMs;
}

/** Une transition en cours. */
export interface Transition {
  readonly from: CameraPose;
  readonly to: CameraPose;
  readonly durationMs: number;
  /** Temps écoulé (ms). */
  readonly elapsedMs: number;
}

/** Avance une transition de `dtMs` : la pose courante, et vrai quand elle est finie. */
export function advanceTransition(transition: Transition, dtMs: number): { transition: Transition; pose: CameraPose; done: boolean } {
  const elapsedMs = transition.elapsedMs + Math.max(0, dtMs);
  const done = transition.durationMs <= 0 || elapsedMs >= transition.durationMs;
  const pose = done ? transition.to : interpolatePose(transition.from, transition.to, elapsedMs / transition.durationMs);
  return { transition: { ...transition, elapsedMs }, pose, done };
}
