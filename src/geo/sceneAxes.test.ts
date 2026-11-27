import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { localToScene, sceneToLocal } from './sceneAxes';

const toVector = (p: { x: number; y: number; z: number }) => new Vector3(p.x, p.y, p.z);

describe('localToScene', () => {
  it('envoie l’est sur +x, l’altitude sur +y et le nord sur −z', () => {
    expect(localToScene({ x: 10, y: 0 })).toEqual({ x: 10, y: 0, z: 0 });
    expect(localToScene({ x: 0, y: 0 }, 42)).toEqual({ x: 0, y: 42, z: 0 });
    expect(localToScene({ x: 0, y: 25 })).toEqual({ x: 0, y: 0, z: -25 });
    expect(localToScene({ x: -3, y: -7 }, 5)).toEqual({ x: -3, y: 5, z: 7 });
  });

  it('ne produit pas de −0', () => {
    expect(Object.is(localToScene({ x: 1, y: 0 }).z, 0)).toBe(true);
  });

  it('garde un repère direct : est × nord = haut (pas de ville en miroir)', () => {
    const east = toVector(localToScene({ x: 1, y: 0 }));
    const north = toVector(localToScene({ x: 0, y: 1 }));
    const up = toVector(localToScene({ x: 0, y: 0 }, 1));
    expect(east.clone().cross(north).distanceTo(up)).toBeLessThan(1e-12);
  });

  it('conserve les distances horizontales', () => {
    const a = toVector(localToScene({ x: 120, y: -45 }));
    const b = toVector(localToScene({ x: -30, y: 80 }));
    expect(a.distanceTo(b)).toBeCloseTo(Math.hypot(150, 125), 9);
  });
});

describe('sceneToLocal', () => {
  it('est l’inverse exact de localToScene', () => {
    const back = sceneToLocal(localToScene({ x: 123.4, y: -56.7 }, 189));
    expect(back).toEqual({ point: { x: 123.4, y: -56.7 }, altitude: 189 });
  });

  it('lit le nord sur −z', () => {
    expect(sceneToLocal({ x: 0, y: 0, z: -10 }).point.y).toBe(10);
  });
});
