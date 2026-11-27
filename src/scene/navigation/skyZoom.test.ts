import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { SKY, SKY_ZOOM } from './settings';
import {
  anchoredSkyPose,
  cursorRay,
  glideStep,
  maxPolarForCursor,
  orbitAngles,
  orbitOffset,
  quarterTurnGoal,
  tiltAfterZoom,
  tiltPolarDeg,
  wheelNotches,
  zoomGoalDistance,
  type ZoomPose,
} from './skyZoom';

const DEG = Math.PI / 180;
const curve = SKY_ZOOM.tilt;

/** Où un point de la scène apparaît à l'écran (coordonnées normalisées), selon three.js. */
function projectWithThree(
  camera: { x: number; y: number; z: number },
  target: { x: number; y: number; z: number },
  point: { x: number; y: number; z: number },
  fov: number,
  aspect: number,
): { x: number; y: number } {
  const cam = new PerspectiveCamera(fov, aspect, 0.1, 10000);
  cam.position.set(camera.x, camera.y, camera.z);
  cam.lookAt(target.x, target.y, target.z);
  cam.updateMatrixWorld();
  const p = new Vector3(point.x, point.y, point.z).project(cam);
  return { x: p.x, y: p.y };
}

describe('crans de molette', () => {
  it('un cran de molette ordinaire vaut 1 (pixels, Chrome) ou 3 lignes (Firefox)', () => {
    expect(wheelNotches(100, 0)).toBeCloseTo(1);
    expect(wheelNotches(-100, 0)).toBeCloseTo(-1);
    expect(wheelNotches(3, 1)).toBeCloseTo(1);
  });

  it('pavé tactile et molettes fines : des fractions de cran', () => {
    expect(wheelNotches(4, 0)).toBeCloseTo(0.04);
    expect(wheelNotches(-2.5, 0, true)).toBeCloseTo(-0.25); // pincer : Ctrl + molette, petits écarts
  });

  it('jamais plus de quelques crans d’un coup, rien pour un écart nul ou absurde', () => {
    expect(wheelNotches(1, 2)).toBe(SKY_ZOOM.maxNotchesPerEvent);
    expect(wheelNotches(-5000, 0)).toBe(-SKY_ZOOM.maxNotchesPerEvent);
    expect(wheelNotches(0, 0)).toBe(0);
    expect(wheelNotches(Number.NaN, 0)).toBe(0);
  });

  it('distance visée : facteur constant par cran, bornée par le zoom', () => {
    expect(zoomGoalDistance(500, -1, 8, 4000)).toBeCloseTo(500 / SKY_ZOOM.stepFactor);
    expect(zoomGoalDistance(500, 2, 8, 4000)).toBeCloseTo(500 * SKY_ZOOM.stepFactor ** 2);
    // Deux demi-crans font un cran.
    expect(zoomGoalDistance(zoomGoalDistance(500, -0.5, 8, 4000), -0.5, 8, 4000)).toBeCloseTo(500 / SKY_ZOOM.stepFactor);
    expect(zoomGoalDistance(9, -3, 8, 4000)).toBe(8);
    expect(zoomGoalDistance(3900, 3, 8, 4000)).toBe(4000);
  });
});

describe('courbe d’inclinaison', () => {
  it('presque verticale de loin, vers l’horizon de près', () => {
    expect(tiltPolarDeg(curve.farDistance)).toBeCloseTo(curve.farPolarDeg);
    expect(tiltPolarDeg(10 * curve.farDistance)).toBeCloseTo(curve.farPolarDeg);
    expect(tiltPolarDeg(curve.nearDistance)).toBeCloseTo(curve.nearPolarDeg);
    expect(tiltPolarDeg(1)).toBeCloseTo(curve.nearPolarDeg);
    expect(curve.farPolarDeg).toBeLessThanOrEqual(25);
    expect(curve.nearPolarDeg).toBeGreaterThanOrEqual(70);
    expect(curve.nearPolarDeg).toBeLessThan(SKY.maxPolarDeg);
  });

  it('douce : décroissante, sans saut d’un cran à l’autre, à plat aux deux bouts', () => {
    let previous = tiltPolarDeg(5);
    for (let d = 5 * SKY_ZOOM.stepFactor; d < 5000; d *= SKY_ZOOM.stepFactor) {
      const current = tiltPolarDeg(d);
      expect(current).toBeLessThanOrEqual(previous + 1e-9);
      expect(previous - current).toBeLessThan(6); // moins de 6° par cran
      previous = current;
    }
    const nearSlope = tiltPolarDeg(curve.nearDistance) - tiltPolarDeg(curve.nearDistance * SKY_ZOOM.stepFactor);
    const midSlope =
      tiltPolarDeg(Math.sqrt(curve.nearDistance * curve.farDistance)) -
      tiltPolarDeg(Math.sqrt(curve.nearDistance * curve.farDistance) * SKY_ZOOM.stepFactor);
    expect(nearSlope).toBeLessThan(midSlope);
  });

  it('sur la courbe, le zoom la suit', () => {
    const from = 600;
    const to = from / SKY_ZOOM.stepFactor;
    expect(tiltAfterZoom(tiltPolarDeg(from), from, to, -1)).toBeCloseTo(tiltPolarDeg(to));
    expect(tiltAfterZoom(tiltPolarDeg(to), to, from, 1)).toBeCloseTo(tiltPolarDeg(from));
  });

  it('réglage de l’utilisatrice : l’écart à la courbe diminue de moitié à chaque cran', () => {
    const d = 200;
    const own = tiltPolarDeg(d) + 20; // elle a abaissé la vue de 20° vers l'horizon
    const out = d * SKY_ZOOM.stepFactor;
    expect(tiltAfterZoom(own, d, out, 1)).toBeCloseTo(tiltPolarDeg(out) + 10);
    // Un demi-cran (pavé tactile) : l'écart est multiplié par √0,5.
    expect(tiltAfterZoom(own, d, d * Math.sqrt(SKY_ZOOM.stepFactor), 0.5)).toBeCloseTo(
      tiltPolarDeg(d * Math.sqrt(SKY_ZOOM.stepFactor)) + 20 * Math.SQRT1_2,
    );
    // Plusieurs crans : rejoint la courbe.
    let polar = own;
    let distance = d;
    for (let i = 0; i < 6; i++) {
      const next = distance * SKY_ZOOM.stepFactor;
      polar = tiltAfterZoom(polar, distance, next, 1);
      distance = next;
    }
    expect(Math.abs(polar - tiltPolarDeg(distance))).toBeLessThan(0.5);
  });

  it('jamais redressée en approchant, jamais abaissée en reculant', () => {
    // Vue d'ensemble à 48° de la verticale, loin (la courbe y donne ~20°) : en approchant, on garde 48°.
    expect(tiltAfterZoom(48, 1500, 1200, -1)).toBe(48);
    // Inclinée à la main presque à l'horizontale, de loin : en reculant, elle se redresse vers la courbe.
    expect(tiltAfterZoom(80, 1500, 1875, 1)).toBeLessThan(80);
    // Redressée à la verticale, de près : en reculant, elle ne s'abaisse pas.
    expect(tiltAfterZoom(5, 100, 125, 1)).toBe(5);
    // En approchant, elle s'incline vers la courbe.
    expect(tiltAfterZoom(5, 100, 80, -1)).toBeGreaterThan(5);
  });

  it('jamais au-delà de l’angle maximal', () => {
    expect(tiltAfterZoom(90, 100, 80, -1)).toBe(SKY.maxPolarDeg);
  });

  it('le point visé reste sous l’horizon', () => {
    expect(maxPolarForCursor(0, 50)).toBeCloseTo(90 - SKY_ZOOM.horizonMarginDeg);
    expect(maxPolarForCursor(1, 50)).toBeCloseTo(90 - SKY_ZOOM.horizonMarginDeg - 25);
    expect(maxPolarForCursor(-1, 50)).toBeCloseTo(90 - SKY_ZOOM.horizonMarginDeg + 25);
  });
});

describe('glissement amorti', () => {
  const start: ZoomPose = { distance: 1000, polarDeg: 20 };
  const goal: ZoomPose = { distance: 800, polarDeg: 25 };

  it('arrive en ~0,2–0,3 s, sans dépasser', () => {
    let pose: ZoomPose & { done?: boolean } = start;
    let t = 0;
    const dt = 1 / 60;
    while (t < 0.15) {
      pose = glideStep(pose, goal, dt);
      t += dt;
      expect(pose.distance).toBeGreaterThanOrEqual(goal.distance);
      expect(pose.polarDeg).toBeLessThanOrEqual(goal.polarDeg);
    }
    expect(pose.distance).toBeGreaterThan(goal.distance * 1.005); // pas encore arrivé : pas de saut sec
    while (t < 0.3) {
      pose = glideStep(pose, goal, dt);
      t += dt;
    }
    // 95 % du chemin (en logarithme) parcouru.
    expect(Math.log(start.distance / pose.distance) / Math.log(start.distance / goal.distance)).toBeGreaterThan(0.95);
  });

  it('même mouvement quelle que soit la cadence des images', () => {
    const at60 = Array.from({ length: 12 }).reduce<ZoomPose>((p) => glideStep(p, goal, 1 / 60), start);
    const at30 = Array.from({ length: 6 }).reduce<ZoomPose>((p) => glideStep(p, goal, 1 / 30), start);
    expect(at60.distance).toBeCloseTo(at30.distance, 6);
    expect(at60.polarDeg).toBeCloseTo(at30.polarDeg, 6);
  });

  it('finit exactement à la pose visée ; tout de suite sans animation', () => {
    let pose = glideStep(start, goal, 1 / 60);
    for (let i = 0; i < 200 && !pose.done; i++) pose = glideStep(pose, goal, 1 / 60);
    expect(pose).toEqual({ ...goal, done: true });
    expect(glideStep(start, goal, 0.016, 0)).toEqual({ ...goal, done: true });
  });
});

describe('point fixe sous la souris', () => {
  const fov = 45;
  const aspect = 16 / 9;

  it('orientation sphérique comme OrbitControls', () => {
    const offset = orbitOffset(0.3, 0.7);
    const angles = orbitAngles({ x: 10 + offset.x * 50, y: 5 + offset.y * 50, z: -3 + offset.z * 50 }, { x: 10, y: 5, z: -3 });
    expect(angles.theta).toBeCloseTo(0.3);
    expect(angles.phi).toBeCloseTo(0.7);
    expect(angles.distance).toBeCloseTo(50);
  });

  it('rayon de l’écran identique à celui de three.js', () => {
    const theta = 0.8;
    const phi = 50 * DEG;
    const target = { x: 0, y: 0, z: 0 };
    const o = orbitOffset(theta, phi);
    const camera = { x: o.x * 300, y: o.y * 300, z: o.z * 300 };
    const ndc = { x: 0.4, y: -0.3 };
    const ray = cursorRay(theta, phi, ndc, fov, aspect);
    const point = { x: camera.x + ray.x * 200, y: camera.y + ray.y * 200, z: camera.z + ray.z * 200 };
    const seen = projectWithThree(camera, target, point, fov, aspect);
    expect(seen.x).toBeCloseTo(ndc.x, 6);
    expect(seen.y).toBeCloseTo(ndc.y, 6);
    // Au centre de l'écran, le rayon va vers la cible.
    const center = cursorRay(theta, phi, { x: 0, y: 0 }, fov, aspect);
    expect(center.x).toBeCloseTo(-o.x);
    expect(center.y).toBeCloseTo(-o.y);
    expect(center.z).toBeCloseTo(-o.z);
  });

  it('le point visé reste au même endroit de l’écran, quels que soient distance et inclinaison', () => {
    const anchor = { x: 120, y: 160, z: -40 }; // parvis à 160 m d'altitude
    const ndc = { x: -0.35, y: 0.2 };
    for (const [distance, polarDeg] of [
      [1500, 20],
      [400, 40],
      [60, 68],
      [10, 72],
    ] as const) {
      const along = distance * 1.3;
      const pose = anchoredSkyPose({ anchor, ndc, theta: -0.6, phi: polarDeg * DEG, distance, along, fovDeg: fov, aspect })!;
      expect(pose).not.toBeNull();
      const seen = projectWithThree(pose.camera, pose.target, anchor, fov, aspect);
      expect(seen.x).toBeCloseTo(ndc.x, 6);
      expect(seen.y).toBeCloseTo(ndc.y, 6);
      // Caméra à `along` du point visé, cible à `distance`, sous l'angle voulu.
      expect(Math.hypot(pose.camera.x - anchor.x, pose.camera.y - anchor.y, pose.camera.z - anchor.z)).toBeCloseTo(along, 6);
      const angles = orbitAngles(pose.camera, pose.target);
      expect(angles.distance).toBeCloseTo(distance, 6);
      expect(angles.phi / DEG).toBeCloseTo(polarDeg, 6);
      expect(angles.theta).toBeCloseTo(-0.6, 6);
    }
  });

  it('repart de la caméra actuelle sans la déplacer ; à inclinaison égale, homothétie de centre le point visé', () => {
    const target = { x: 0, y: 150, z: 0 }; // vue d'ensemble à 1 400 m, 48° de la verticale
    const theta = 0.35;
    const phi = 48 * DEG;
    const o = orbitOffset(theta, phi);
    const camera = { x: target.x + o.x * 1400, y: target.y + o.y * 1400, z: target.z + o.z * 1400 };
    const ndc = { x: 0.5, y: -0.4 };
    const ray = cursorRay(theta, phi, ndc, fov, aspect);
    // Un toit (y = 175) sous la souris.
    const t = (175 - camera.y) / ray.y;
    const anchor = { x: camera.x + ray.x * t, y: 175, z: camera.z + ray.z * t };
    const along = Math.hypot(anchor.x - camera.x, anchor.y - camera.y, anchor.z - camera.z);
    const same = anchoredSkyPose({ anchor, ndc, theta, phi, distance: 1400, along, fovDeg: fov, aspect })!;
    for (const key of ['x', 'y', 'z'] as const) {
      expect(same.camera[key]).toBeCloseTo(camera[key], 6);
      expect(same.target[key]).toBeCloseTo(target[key], 6);
    }
    // Un cran : caméra et cible se rapprochent du point visé dans le même rapport.
    const k = 1 / SKY_ZOOM.stepFactor;
    const closer = anchoredSkyPose({ anchor, ndc, theta, phi, distance: 1400 * k, along: along * k, fovDeg: fov, aspect })!;
    for (const key of ['x', 'y', 'z'] as const) {
      expect(closer.camera[key]).toBeCloseTo(anchor[key] + (camera[key] - anchor[key]) * k, 6);
      expect(closer.target[key]).toBeCloseTo(anchor[key] + (target[key] - anchor[key]) * k, 6);
    }
  });

  it('refuse une distance nulle', () => {
    const base = { anchor: { x: 0, y: 0, z: 0 }, ndc: { x: 0, y: 0 }, theta: 0, phi: 0.5, fovDeg: fov, aspect };
    expect(anchoredSkyPose({ ...base, distance: 0, along: 10 })).toBeNull();
    expect(anchoredSkyPose({ ...base, distance: 10, along: 0 })).toBeNull();
  });
});

describe('quarts de tour', () => {
  it('± 90° autour de la cible, « droite » comme la flèche →', () => {
    expect(quarterTurnGoal(0, 'gauche')).toBeCloseTo(Math.PI / 2);
    expect(quarterTurnGoal(0, 'droite')).toBeCloseTo(-Math.PI / 2);
    expect(quarterTurnGoal(quarterTurnGoal(0.2, 'droite'), 'droite')).toBeCloseTo(0.2 - Math.PI);
  });
});
