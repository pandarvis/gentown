import { describe, expect, it } from 'vitest';
import { NO_MOVE, type MoveInput } from './keys';
import { DECK, GROUND, worldInputs } from './navigation.fixtures';
import {
  clampPitch,
  eyePosition,
  headingPitchOf,
  landPedestrian,
  lookBy,
  lookDirection,
  normalizeAngle,
  stepPedestrian,
  walkDelta,
  type PedestrianState,
} from './pedestrian';
import { WALK } from './settings';
import { createWalkSurface } from './walkSurface';

const surface = createWalkSurface(worldInputs());
const DEG = Math.PI / 180;

function walk(state: PedestrianState, input: MoveInput, seconds: number, dt = 1 / 60): PedestrianState {
  let s = state;
  for (let t = 0; t < seconds - 1e-9; t += dt) s = stepPedestrian(s, input, dt, surface);
  return s;
}

const forward: MoveInput = { ...NO_MOVE, forward: 1 };

describe('se poser', () => {
  it('les yeux à 1,6 m au-dessus du sol réel', () => {
    const p = landPedestrian(surface, { x: -30, y: 0 }, 0)!;
    expect(p.feet).toBe(GROUND);
    expect(p.eye).toBeCloseTo(GROUND + 1.6);
    expect(WALK.eyeHeight).toBe(1.6);
    expect(eyePosition(p)).toEqual({ x: -30, y: GROUND + 1.6, z: 0 });
  });

  it('sur le tablier d’un pont visé au-dessus de l’eau', () => {
    const p = landPedestrian(surface, { x: 0, y: 60 }, 0)!;
    expect(p.feet).toBeCloseTo(DECK);
    expect(p.eye).toBeCloseTo(DECK + 1.6);
  });

  it('regarde un peu vers le bas en arrivant, dans le cap demandé', () => {
    const p = landPedestrian(surface, { x: -30, y: 0 }, 3 * Math.PI)!;
    expect(p.heading).toBeCloseTo(Math.PI);
    expect(p.pitch).toBeCloseTo(WALK.landingPitchDeg * DEG);
  });
});

describe('marcher', () => {
  const start = landPedestrian(surface, { x: -50, y: -20 }, 0, 0)!;

  it('à 1,4 m/s, vers le nord quand le cap est 0', () => {
    const end = walk(start, forward, 1);
    expect(end.point.y - start.point.y).toBeCloseTo(WALK.speed, 1);
    expect(end.point.x).toBeCloseTo(start.point.x);
  });

  it('plus vite : 6 m/s', () => {
    const end = walk(start, { ...forward, fast: true }, 1);
    expect(end.point.y - start.point.y).toBeCloseTo(WALK.fastSpeed, 1);
  });

  it('en diagonale, pas plus vite que tout droit', () => {
    const d = walkDelta(0, { ...NO_MOVE, forward: 1, strafe: 1 }, 1);
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(WALK.speed);
    expect(d.x).toBeGreaterThan(0); // pas de côté à droite = vers l'est quand on regarde au nord
  });

  it('tourne aux flèches, à 70° par seconde', () => {
    const end = walk(start, { ...NO_MOVE, turn: 1 }, 1);
    expect(end.heading / DEG).toBeCloseTo(WALK.turnSpeedDeg, 0);
    expect(end.point).toEqual(start.point);
  });

  it('un à-coup (image lente) ne fait pas de bond', () => {
    const end = stepPedestrian(start, forward, 3, surface);
    expect(end.point.y - start.point.y).toBeCloseTo(WALK.speed * WALK.maxDt);
  });

  it('les yeux suivent en douceur le tablier d’un pont', () => {
    const before = landPedestrian(surface, { x: 0, y: 25 }, 0, 0)!;
    const onBridge = walk(before, forward, 10);
    expect(onBridge.feet).toBeCloseTo(DECK);
    expect(onBridge.eye).toBeCloseTo(DECK + 1.6, 2);
  });
});

describe('regarder', () => {
  const start = landPedestrian(surface, { x: -50, y: -20 }, 0, 0)!;

  it('glisser vers la droite tourne la vue vers la gauche (on attrape le paysage)', () => {
    const turned = lookBy(start, 100, 0);
    expect(turned.heading / DEG).toBeCloseTo(360 - 100 * WALK.lookDegPerPixel);
  });

  it('lever ou baisser les yeux, au plus de 80°', () => {
    expect(lookBy(start, 0, 100).pitch / DEG).toBeCloseTo(100 * WALK.lookDegPerPixel);
    expect(lookBy(start, 0, 10_000).pitch / DEG).toBeCloseTo(WALK.maxPitchDeg);
    expect(clampPitch(-Math.PI) / DEG).toBeCloseTo(-WALK.maxPitchDeg);
  });

  it('direction du regard dans la scène, et retour', () => {
    const east = lookDirection(Math.PI / 2, 0);
    expect(east.x).toBeCloseTo(1);
    expect(east.z).toBeCloseTo(0);
    const north = lookDirection(0, 0);
    expect(north.z).toBeCloseTo(-1);
    const back = headingPitchOf(lookDirection(1.2, -0.3));
    expect(back.heading).toBeCloseTo(1.2);
    expect(back.pitch).toBeCloseTo(-0.3);
    expect(normalizeAngle(-Math.PI / 2)).toBeCloseTo((3 * Math.PI) / 2);
  });
});
