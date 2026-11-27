import { PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_DEFAULTS, computeAspect, createCamera, resizeCamera } from './camera';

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
