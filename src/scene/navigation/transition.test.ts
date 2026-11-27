import { describe, expect, it } from 'vitest';
import { cardinalOf, compassHeading, northArrowRotation } from './compass';
import { TRANSITION } from './settings';
import {
  advanceTransition,
  easeInOutCubic,
  interpolatePose,
  poseLookingAt,
  shortestAngle,
  transitionDuration,
  type CameraPose,
} from './transition';

const sky: CameraPose = { position: { x: 0, y: 800, z: 600 }, heading: 0, pitch: -0.7 };
const ground: CameraPose = { position: { x: 100, y: 151.6, z: -50 }, heading: 0.3, pitch: -0.07 };

describe('transitions', () => {
  it('courbe douce de 0 à 1', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(-1)).toBe(0);
    expect(easeInOutCubic(0.25)).toBeLessThan(0.25);
  });

  it('tourne par le plus court chemin', () => {
    expect(shortestAngle(0.1, 2 * Math.PI - 0.1)).toBeCloseTo(-0.2);
    expect(shortestAngle(2 * Math.PI - 0.1, 0.1)).toBeCloseTo(0.2);
  });

  it('part de la première pose et arrive à la seconde', () => {
    expect(interpolatePose(sky, ground, 0)).toEqual(sky);
    const end = interpolatePose(sky, ground, 1);
    expect(end.position.x).toBeCloseTo(ground.position.x);
    expect(end.position.y).toBeCloseTo(ground.position.y);
    expect(end.position.z).toBeCloseTo(ground.position.z);
    expect(end.heading).toBeCloseTo(ground.heading);
    expect(end.pitch).toBeCloseTo(ground.pitch);
  });

  it('en descendant, glisse d’abord puis se pose (ne traverse pas les toits)', () => {
    const quarter = interpolatePose(sky, ground, 0.25);
    expect(quarter.position.y).toBeCloseTo(sky.position.y);
    expect(quarter.position.x).toBeGreaterThan(5);
    const late = interpolatePose(sky, ground, 0.75);
    expect(late.position.x).toBeCloseTo(ground.position.x);
    expect(late.position.y).toBeGreaterThan(ground.position.y + 10);
  });

  it('en montant, s’élève d’abord', () => {
    const quarter = interpolatePose(ground, sky, 0.25);
    expect(quarter.position.x).toBeCloseTo(ground.position.x);
    expect(quarter.position.y).toBeGreaterThan(ground.position.y + 50);
  });

  it('aucune animation si l’utilisatrice préfère réduire les animations', () => {
    expect(transitionDuration('mode', true)).toBe(0);
    expect(transitionDuration('recentrer', true)).toBe(0);
    expect(transitionDuration('mode', false)).toBe(TRANSITION.modeMs);
    expect(transitionDuration('recentrer', false)).toBe(TRANSITION.recenterMs);
    const instant = advanceTransition({ from: sky, to: ground, durationMs: 0, elapsedMs: 0 }, 0);
    expect(instant.done).toBe(true);
    expect(instant.pose).toEqual(ground);
  });

  it('avance image par image jusqu’à la fin', () => {
    let step = advanceTransition({ from: sky, to: ground, durationMs: 100, elapsedMs: 0 }, 40);
    expect(step.done).toBe(false);
    expect(step.pose.position.y).toBeLessThanOrEqual(sky.position.y);
    step = advanceTransition(step.transition, 70);
    expect(step.done).toBe(true);
    expect(step.pose).toEqual(ground);
  });

  it('pose d’une caméra qui regarde un point', () => {
    const pose = poseLookingAt({ x: 0, y: 100, z: 100 }, { x: 0, y: 0, z: 0 });
    expect(pose.heading).toBeCloseTo(0); // vers le nord (−z)
    expect(pose.pitch).toBeCloseTo(-Math.PI / 4);
  });
});

describe('indicateur du nord', () => {
  const up = { x: 0, y: 1, z: 0 };

  it('cap de la vue d’après la direction du regard', () => {
    expect(compassHeading({ x: 0, y: -0.5, z: -1 }, up)).toBeCloseTo(0);
    expect(compassHeading({ x: 1, y: 0, z: 0 }, up)).toBeCloseTo(90);
    expect(compassHeading({ x: 0, y: 0, z: 1 }, up)).toBeCloseTo(180);
    expect(compassHeading({ x: -1, y: -1, z: 0 }, up)).toBeCloseTo(270);
  });

  it('vue de dessus : le haut de l’écran donne le cap', () => {
    expect(compassHeading({ x: 0, y: -1, z: 0 }, { x: 1, y: 0, z: 0 })).toBeCloseTo(90);
  });

  it('la flèche tourne à l’inverse du cap', () => {
    expect(northArrowRotation(0)).toBeCloseTo(0);
    expect(northArrowRotation(90)).toBeCloseTo(-90);
    expect(northArrowRotation(270)).toBeCloseTo(90);
  });

  it('point cardinal en français', () => {
    expect(cardinalOf(0)).toBe('nord');
    expect(cardinalOf(44)).toBe('nord-est');
    expect(cardinalOf(181)).toBe('sud');
    expect(cardinalOf(-90)).toBe('ouest');
    expect(cardinalOf(350)).toBe('nord');
  });
});
