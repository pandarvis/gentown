import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { applyFraming, CAMERA_DEFAULTS, computeAspect, createCamera, resizeCamera, updateClipPlanes } from './camera';
import { frameExtent } from './framing';

describe('computeAspect', () => {
  it('divise la largeur par la hauteur', () => {
    expect(computeAspect(1600, 900)).toBeCloseTo(16 / 9);
    expect(computeAspect(500, 1000)).toBe(0.5);
  });

  it.each([
    [800, 0],
    [0, 600],
    [-10, 600],
    [800, Number.NaN],
    [Number.POSITIVE_INFINITY, 600],
  ])('renvoie 1 pour une taille invalide (%s x %s)', (width, height) => {
    expect(computeAspect(width, height)).toBe(1);
  });
});

describe('createCamera', () => {
  it('crée une caméra perspective avec les réglages par défaut', () => {
    const camera = createCamera(1200, 600);

    expect(camera).toBeInstanceOf(PerspectiveCamera);
    expect(camera.fov).toBe(CAMERA_DEFAULTS.fov);
    expect(camera.near).toBe(CAMERA_DEFAULTS.near);
    expect(camera.far).toBe(CAMERA_DEFAULTS.far);
    expect(camera.aspect).toBe(2);
    expect(camera.position.equals(CAMERA_DEFAULTS.position)).toBe(true);
  });

  it('regarde vers le centre de la scène, depuis au-dessus du sol', () => {
    const camera = createCamera(800, 600);
    const direction = camera.getWorldDirection(camera.position.clone());
    const towardTarget = CAMERA_DEFAULTS.target.clone().sub(camera.position).normalize();

    expect(camera.position.y).toBeGreaterThan(0);
    expect(direction.angleTo(towardTarget)).toBeLessThan(1e-6);
  });
});

describe('resizeCamera', () => {
  it('met à jour le rapport et la matrice de projection', () => {
    const camera = createCamera(800, 800);
    const before = camera.projectionMatrix.clone();

    resizeCamera(camera, 1600, 800);

    expect(camera.aspect).toBe(2);
    expect(camera.projectionMatrix.equals(before)).toBe(false);
    expect(camera.projectionMatrix.elements.every(Number.isFinite)).toBe(true);
  });

  it("garde une projection valide quand la fenêtre a une hauteur nulle", () => {
    const camera = createCamera(800, 600);

    resizeCamera(camera, 800, 0);

    expect(camera.aspect).toBe(1);
    expect(camera.projectionMatrix.elements.every(Number.isFinite)).toBe(true);
  });
});

describe('applyFraming', () => {
  const extent = { min: { x: -500, y: 140, z: -500 }, max: { x: 500, y: 250, z: 500 } };

  it('place la caméra, la cible des contrôles, les plans de coupe et les limites du zoom', () => {
    const camera = createCamera(1600, 900);
    const controls = { target: new Vector3(), minDistance: 0, maxDistance: 0 };
    const framing = frameExtent(extent, { fov: camera.fov, aspect: camera.aspect });

    applyFraming(camera, controls, framing);

    expect(camera.position.toArray()).toEqual(framing.position.toArray());
    expect(controls.target.toArray()).toEqual(framing.target.toArray());
    expect(controls).toMatchObject({ minDistance: framing.minDistance, maxDistance: framing.maxDistance });
    expect(camera.near).toBe(framing.near);
    expect(camera.far).toBe(framing.far);
    // La caméra regarde la cible.
    const forward = new Vector3();
    camera.getWorldDirection(forward);
    const toTarget = framing.target.clone().sub(camera.position).normalize();
    expect(forward.dot(toTarget)).toBeCloseTo(1);
    // La projection a été recalculée.
    expect(camera.projectionMatrix.elements[14]).toBeCloseTo((-2 * framing.far * framing.near) / (framing.far - framing.near));
  });
});

describe('updateClipPlanes', () => {
  it('suit la distance à la cible et ne recalcule que si un plan change vraiment', () => {
    const camera = createCamera(800, 600);
    const target = new Vector3(0, 180, 0);
    camera.position.set(0, 1180, 1000);

    expect(updateClipPlanes(camera, target, 700)).toBe(true);
    const far = { near: camera.near, far: camera.far };
    expect(updateClipPlanes(camera, target, 700)).toBe(false);

    camera.position.set(0, 230, 50); // zoom sur la cathédrale
    expect(updateClipPlanes(camera, target, 700)).toBe(true);
    expect(camera.near).toBeLessThan(far.near);
    expect(camera.far).toBeLessThan(far.far);
  });
});
