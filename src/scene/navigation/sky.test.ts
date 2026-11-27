import { describe, expect, it } from 'vitest';
import { lookDirection } from './pedestrian';
import { SKY } from './settings';
import { constrainSky, sceneBoundsOf, skyPanDelta, skyPoseOver, type SkyLimits } from './sky';

const limits: SkyLimits = {
  bounds: sceneBoundsOf({ minX: -500, minY: -400, maxX: 500, maxY: 400 }),
  minTargetY: 140,
  maxTargetY: 220,
  groundY: (x) => (x > 0 ? 200 : 150),
  clearance: SKY.groundClearance,
};

describe('limites de la vue du ciel', () => {
  it('emprise de la scène : le nord local devient −z', () => {
    expect(sceneBoundsOf({ minX: -500, minY: -400, maxX: 500, maxY: 300 })).toEqual({
      minX: -500,
      maxX: 500,
      minZ: -300,
      maxZ: 400,
    });
  });

  it('ne corrige rien quand tout est en ordre', () => {
    expect(constrainSky({ x: -100, y: 600, z: 300 }, { x: -100, y: 160, z: 0 }, limits)).toBeNull();
  });

  it('ramène la cible dans la zone, la caméra suit (la vue ne tourne pas)', () => {
    const fixed = constrainSky({ x: -1200, y: 600, z: 300 }, { x: -900, y: 160, z: 0 }, limits)!;
    expect(fixed.target).toEqual({ x: -500, y: 160, z: 0 });
    expect(fixed.camera).toEqual({ x: -800, y: 600, z: 300 });
  });

  it('garde la cible entre le plus bas et le plus haut de la ville', () => {
    const fixed = constrainSky({ x: 0, y: 2000, z: 100 }, { x: 0, y: 1000, z: 0 }, limits)!;
    expect(fixed.target.y).toBe(220);
    expect(fixed.camera.y).toBe(1220);
  });

  it('ne passe jamais sous le sol', () => {
    const fixed = constrainSky({ x: 100, y: 190, z: 50 }, { x: 0, y: 160, z: 0 }, limits)!;
    expect(fixed.camera.y).toBe(200 + SKY.groundClearance);
    expect(fixed.target).toEqual({ x: 0, y: 160, z: 0 });
  });
});

describe('retour dans le ciel', () => {
  it('au-dessus du point quitté, dans le même cap, à 40° de hauteur', () => {
    const heading = Math.PI / 2; // on regardait vers l'est
    const { camera, target } = skyPoseOver({ x: 10, y: 150, z: -20 }, heading, 100, 40);
    expect(target).toEqual({ x: 10, y: 150, z: -20 });
    expect(camera.x).toBeLessThan(10); // la caméra est à l'ouest
    expect(Math.hypot(camera.x - 10, camera.y - 150, camera.z + 20)).toBeCloseTo(100);
    expect(Math.asin((camera.y - 150) / 100) * (180 / Math.PI)).toBeCloseTo(40);
    const d = lookDirection(heading, (-40 * Math.PI) / 180);
    expect(camera.x + d.x * 100).toBeCloseTo(10);
  });
});

describe('déplacement au clavier dans le ciel', () => {
  it('avance vers où regarde la caméra, proportionnellement à la distance', () => {
    const north = skyPanDelta(0, 1, 0, 500, 1, 0.5);
    expect(north.x).toBeCloseTo(0);
    expect(north.z).toBeCloseTo(-250);
    const right = skyPanDelta(0, 0, 1, 100, 1, 1);
    expect(right.x).toBeCloseTo(100);
    expect(skyPanDelta(0, 0, 0, 100, 1)).toEqual({ x: 0, z: 0 });
  });
});
