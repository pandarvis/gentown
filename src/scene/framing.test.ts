import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { SceneExtent } from './city/stats';
import { clipPlanes, extentSphere, FRAMING_DEFAULTS, frameExtent, sunRig, viewDirection } from './framing';

/** Centre d'Albi : 1 km × 1 km, relief de 140 à 190 m, cathédrale jusqu'à 250 m. */
const ALBI: SceneExtent = { min: { x: -500, y: 140, z: -500 }, max: { x: 500, y: 250, z: 500 } };

function corners(extent: SceneExtent): Vector3[] {
  const result: Vector3[] = [];
  for (const x of [extent.min.x, extent.max.x])
    for (const y of [extent.min.y, extent.max.y])
      for (const z of [extent.min.z, extent.max.z]) result.push(new Vector3(x, y, z));
  return result;
}

function cameraFor(framing: ReturnType<typeof frameExtent>, fov: number, aspect: number): PerspectiveCamera {
  const camera = new PerspectiveCamera(fov, aspect, framing.near, framing.far);
  camera.position.copy(framing.position);
  camera.lookAt(framing.target);
  camera.updateMatrixWorld(true);
  return camera;
}

describe('viewDirection', () => {
  it('pointe vers le sud (+z) à l’azimut 0 et vers le haut à 90°', () => {
    const south = viewDirection(0, 0);
    expect(south.z).toBeCloseTo(1);
    expect(viewDirection(90, 0).y).toBeCloseTo(1);
    expect(viewDirection(0, 90).x).toBeCloseTo(1); // est
    expect(viewDirection(42, 20).length()).toBeCloseTo(1);
  });
});

describe('frameExtent', () => {
  it.each([
    [16 / 9, 50],
    [1, 50],
    [0.6, 50],
    [2.4, 35],
  ])('fait tenir les huit coins de la ville dans le champ (aspect %s, fov %s)', (aspect, fov) => {
    const framing = frameExtent(ALBI, { fov, aspect });
    const camera = cameraFor(framing, fov, aspect);
    for (const corner of corners(ALBI)) {
      const ndc = corner.clone().project(camera);
      expect(Math.abs(ndc.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(ndc.y)).toBeLessThanOrEqual(1);
      expect(ndc.z).toBeGreaterThan(-1);
      expect(ndc.z).toBeLessThan(1);
    }
  });

  it('serre le cadre : au moins un coin touche presque le bord', () => {
    const framing = frameExtent(ALBI, { fov: 50, aspect: 16 / 9, margin: 1 });
    const camera = cameraFor(framing, 50, 16 / 9);
    const extremes = corners(ALBI).map((c) => {
      const ndc = c.clone().project(camera);
      return Math.max(Math.abs(ndc.x), Math.abs(ndc.y));
    });
    expect(Math.max(...extremes)).toBeGreaterThan(0.98);
  });

  it('centre la ville à l’écran malgré la perspective', () => {
    const framing = frameExtent(ALBI, { fov: 50, aspect: 16 / 9 });
    const camera = cameraFor(framing, 50, 16 / 9);
    const ndc = corners(ALBI).map((c) => c.clone().project(camera));
    const xs = ndc.map((p) => p.x);
    const ys = ndc.map((p) => p.y);
    expect(Math.max(...xs) + Math.min(...xs)).toBeCloseTo(0, 1);
    expect(Math.max(...ys) + Math.min(...ys)).toBeCloseTo(0, 1);
  });

  it('vise la ville en vue plongeante, depuis le sud (nord en haut de l’écran)', () => {
    const framing = frameExtent(ALBI, { fov: 50, aspect: 1.5 });
    // Cible dans la ville, près de son centre.
    const { center, radius } = extentSphere(ALBI);
    expect(framing.target.distanceTo(center)).toBeLessThan(radius / 2);
    const offset = framing.position.clone().sub(framing.target);
    const elevation = Math.asin(offset.y / offset.length()) * (180 / Math.PI);
    expect(elevation).toBeCloseTo(FRAMING_DEFAULTS.elevationDeg);
    expect(offset.z).toBeGreaterThan(0); // caméra au sud
    expect(offset.x).toBeGreaterThan(0); // un peu à l'est
    expect(offset.length()).toBeCloseTo(framing.distance);
  });

  it('règle near / far et les limites du zoom d’après l’emprise', () => {
    const framing = frameExtent(ALBI, { fov: 50, aspect: 1.5 });
    expect(framing.near).toBeGreaterThan(0);
    expect(framing.near).toBeLessThan(framing.distance / 50);
    expect(framing.far).toBeGreaterThan(framing.distance + framing.radius);
    expect(framing.far).toBeGreaterThan(framing.maxDistance + framing.radius);
    expect(framing.minDistance).toBeLessThan(framing.distance);
    expect(framing.maxDistance).toBeGreaterThan(framing.distance);
  });

  it('éloigne la caméra pour une zone plus grande', () => {
    const big: SceneExtent = { min: { x: -1500, y: 140, z: -1500 }, max: { x: 1500, y: 250, z: 1500 } };
    expect(frameExtent(big, { fov: 50, aspect: 1.5 }).distance).toBeGreaterThan(
      2.5 * frameExtent(ALBI, { fov: 50, aspect: 1.5 }).distance,
    );
  });

  it('reste valide pour une emprise réduite à un point ou un aspect invalide', () => {
    const point: SceneExtent = { min: { x: 3, y: 4, z: 5 }, max: { x: 3, y: 4, z: 5 } };
    const framing = frameExtent(point, { fov: 50, aspect: Number.NaN });
    expect(Number.isFinite(framing.distance)).toBe(true);
    expect(framing.distance).toBeGreaterThan(0);
    expect(framing.position.toArray().every(Number.isFinite)).toBe(true);
  });
});

describe('clipPlanes', () => {
  it('rapproche le plan proche quand la caméra s’approche, sans jamais passer sous 0,1 m', () => {
    const far = clipPlanes(2000, 700);
    const close = clipPlanes(50, 700);
    expect(close.near).toBeLessThan(far.near);
    expect(clipPlanes(1, 700).near).toBeCloseTo(0.1);
    expect(close.far).toBeGreaterThan(50 + 2 * 700);
    // Précision de profondeur : rapport far / near raisonnable vu de loin.
    expect(far.far / far.near).toBeLessThan(1000);
  });

  it('se rabat sur des valeurs sûres pour des entrées invalides', () => {
    const planes = clipPlanes(Number.NaN, -1);
    expect(planes.near).toBeGreaterThan(0);
    expect(planes.far).toBeGreaterThan(planes.near);
  });
});

describe('sunRig', () => {
  it('éclaire depuis le ciel et englobe toute la ville dans la caméra d’ombres', () => {
    const rig = sunRig(ALBI);
    const { center, radius } = extentSphere(ALBI);
    expect(rig.position.y).toBeGreaterThan(center.y);
    expect(rig.target.toArray()).toEqual(center.toArray());

    // Repère de la caméra d'ombres : axe de visée du soleil vers la cible.
    const forward = rig.target.clone().sub(rig.position).normalize();
    const right = new Vector3().crossVectors(forward, new Vector3(0, 1, 0)).normalize();
    const up = new Vector3().crossVectors(right, forward);
    for (const corner of corners(ALBI)) {
      const p = corner.clone().sub(rig.position);
      const depth = p.dot(forward);
      expect(depth).toBeGreaterThan(rig.shadow.near);
      expect(depth).toBeLessThan(rig.shadow.far);
      expect(Math.abs(p.dot(right))).toBeLessThanOrEqual(rig.shadow.right);
      expect(Math.abs(p.dot(up))).toBeLessThanOrEqual(rig.shadow.top);
    }
    expect(rig.shadow.right).toBeCloseTo(radius);
    expect(rig.shadow.normalBias).toBeCloseTo((2 * radius) / rig.shadow.mapSize);
  });
});
