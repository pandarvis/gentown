import { describe, expect, it } from 'vitest';
import { bridge, DECK, GROUND, rect, VIADUCT_DECK, WATER_LEVEL, worldInputs } from './navigation.fixtures';
import { WALK } from './settings';
import { createWalkSurface, deckAltitudeAt, projectOnAxis } from './walkSurface';

const surface = createWalkSurface(worldInputs());

describe('altitude du sol', () => {
  it('suit le relief sur la terre ferme', () => {
    expect(surface.groundAt({ x: -30, y: 0 })).toEqual({ altitude: GROUND, kind: 'sol' });
  });

  it('prend le niveau de l’eau dessinée sur une surface d’eau, où l’on ne peut pas se tenir', () => {
    const hit = surface.groundAt({ x: 50, y: 60 });
    expect(hit.kind).toBe('eau');
    expect(hit.altitude).toBe(WATER_LEVEL);
    expect(surface.canStand({ x: 50, y: 60 })).toBe(false);
  });

  it('pose sur le tablier d’un pont, au-dessus de l’eau', () => {
    const hit = surface.groundAt({ x: 1, y: 60 });
    expect(hit.kind).toBe('pont');
    expect(hit.altitude).toBeCloseTo(DECK);
    expect(hit.bridge?.name).toBe('Pont de test');
    expect(surface.canStand({ x: 1, y: 60 }, DECK)).toBe(true);
  });

  it('sous un pont haut, reste au sol si l’on y marche', () => {
    expect(surface.groundAt({ x: 0, y: -60 }, GROUND)).toMatchObject({ altitude: GROUND, kind: 'sol' });
    // Sans altitude actuelle (on se pose depuis le ciel) : sur le tablier.
    expect(surface.groundAt({ x: 0, y: -60 })).toMatchObject({ altitude: VIADUCT_DECK, kind: 'pont' });
  });

  it('prend l’altitude de repli là où le relief n’a pas de donnée', () => {
    const holes = createWalkSurface(worldInputs({ relief: { heightAt: () => NaN }, fallbackAltitude: 42 }));
    expect(holes.groundAt({ x: -30, y: 0 }).altitude).toBe(42);
  });
});

describe('tablier d’un pont', () => {
  it('projette un point sur l’axe (distance latérale, abscisse)', () => {
    const p = projectOnAxis({ x: 2, y: 45 }, bridge.axis)!;
    expect(p.distance).toBeCloseTo(2);
    expect(p.along).toBeCloseTo(15);
    expect(p.length).toBeCloseTo(60);
    expect(p.inside).toBe(true);
    expect(projectOnAxis({ x: 0, y: 95 }, bridge.axis)!.inside).toBe(false);
  });

  it('interpole l’altitude d’un bout à l’autre, et rien hors du tablier', () => {
    const sloped = { ...bridge, deckEnds: [100, 106] as const };
    expect(deckAltitudeAt({ x: 0, y: 30 }, sloped)).toBeCloseTo(100);
    expect(deckAltitudeAt({ x: 0, y: 60 }, sloped)).toBeCloseTo(103);
    expect(deckAltitudeAt({ x: 3.5, y: 60 }, sloped)).toBeNull();
    expect(deckAltitudeAt({ x: 0, y: 29 }, sloped)).toBeNull();
  });
});

describe('déplacement', () => {
  it('traverse la rivière par le pont, sans jamais être arrêté', () => {
    const end = surface.move({ point: { x: 0, y: 20 }, altitude: GROUND }, { x: 0, y: 75 });
    expect(end.blocked).toBe(false);
    expect(end.point.y).toBeCloseTo(95);
    expect(end.altitude).toBe(GROUND);
    const middle = surface.move({ point: { x: 0, y: 20 }, altitude: GROUND }, { x: 0, y: 40 });
    expect(middle.altitude).toBeCloseTo(DECK);
  });

  it('ne tombe pas du pont dans la rivière', () => {
    const end = surface.move({ point: { x: 0, y: 60 }, altitude: DECK }, { x: 10, y: 0 });
    expect(end.blocked).toBe(true);
    expect(end.point.x).toBeLessThanOrEqual(bridge.halfWidth);
    expect(end.altitude).toBeCloseTo(DECK);
  });

  it('n’entre pas dans l’eau depuis la berge', () => {
    const end = surface.move({ point: { x: 50, y: 30 }, altitude: GROUND }, { x: 0, y: 20 });
    expect(end.blocked).toBe(true);
    expect(end.point.y).toBeLessThanOrEqual(40);
  });

  it('ne saute pas du haut d’un viaduc, mais marche dessous', () => {
    const top = surface.move({ point: { x: 0, y: -60 }, altitude: VIADUCT_DECK }, { x: 0, y: 10 });
    expect(top.blocked).toBe(true);
    expect(top.point.y).toBeLessThanOrEqual(-56);
    expect(top.altitude).toBe(VIADUCT_DECK);
    const below = surface.move({ point: { x: 0, y: -80 }, altitude: GROUND }, { x: 0, y: 40 });
    expect(below.blocked).toBe(false);
    expect(below.altitude).toBe(GROUND);
  });

  it('s’arrête contre un mur, à un rayon de distance', () => {
    const end = surface.move({ point: { x: 5, y: 0 }, altitude: GROUND }, { x: 20, y: 0 });
    expect(end.blocked).toBe(true);
    expect(end.point.x).toBeLessThanOrEqual(15 - WALK.radius + 1e-9);
    expect(end.point.x).toBeGreaterThan(14);
  });

  it('glisse le long d’un mur abordé en biais', () => {
    const end = surface.move({ point: { x: 13, y: 0 }, altitude: GROUND }, { x: 6, y: 3 });
    expect(end.point.x).toBeLessThanOrEqual(15 - WALK.radius + 1e-9);
    expect(end.point.y).toBeGreaterThan(2);
  });

  it('reste dans la zone, à la marge près', () => {
    const end = surface.move({ point: { x: -90, y: 0 }, altitude: GROUND }, { x: -30, y: 0 });
    expect(end.blocked).toBe(true);
    expect(end.point.x).toBeGreaterThanOrEqual(-100 + WALK.boundsMargin);
  });

  it('laisse sortir celle qui s’est retrouvée dans un mur', () => {
    const end = surface.move({ point: { x: 20, y: 0 }, altitude: GROUND }, { x: 0, y: 10 });
    expect(end.point.y).toBeCloseTo(10);
    expect(end.blocked).toBe(false);
  });

  it('ne bouge pas sans déplacement demandé', () => {
    const from = { point: { x: 1, y: 2 }, altitude: GROUND };
    expect(surface.move(from, { x: 0, y: 0 })).toEqual({ ...from, blocked: false });
  });
});

describe('endroit où se poser', () => {
  it('se pose au point visé s’il est libre', () => {
    expect(surface.findStandingSpot({ x: -30, y: 10 })).toEqual({ point: { x: -30, y: 10 }, altitude: GROUND });
  });

  it('visé sur un toit : le plus proche endroit libre, hors du bâtiment', () => {
    const spot = surface.findStandingSpot({ x: 20, y: 0 })!;
    expect(spot).not.toBeNull();
    expect(surface.canStand(spot.point)).toBe(true);
    expect(Math.hypot(spot.point.x - 20, spot.point.y)).toBeLessThanOrEqual(5 + WALK.radius + 1.5);
  });

  it('visé dans l’eau : sur la berge ou le pont le plus proche', () => {
    const spot = surface.findStandingSpot({ x: 30, y: 45 })!;
    expect(spot.point.y).toBeLessThanOrEqual(40);
    expect(spot.altitude).toBe(GROUND);
  });

  it('hors de la zone : ramené dedans', () => {
    const spot = surface.findStandingSpot({ x: 500, y: 0 })!;
    expect(spot.point.x).toBeLessThanOrEqual(100 - WALK.boundsMargin);
  });

  it('nulle part où se tenir : null', () => {
    const covered = createWalkSurface(worldInputs({ buildings: [{ outer: rect(-200, -200, 200, 200), holes: [] }] }));
    expect(covered.findStandingSpot({ x: 0, y: 0 }, 5)).toBeNull();
  });
});
