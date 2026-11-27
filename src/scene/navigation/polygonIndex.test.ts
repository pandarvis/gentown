import { describe, expect, it } from 'vitest';
import { rect } from './navigation.fixtures';
import { createPolygonIndex, discHitsPolygon, distanceToSegment, pointInPolygon } from './polygonIndex';

const courtyard = { outer: rect(0, 0, 20, 20), holes: [[...rect(8, 8, 12, 12)].reverse()] };

describe('polygones', () => {
  it('point dans le contour, hors des cours', () => {
    expect(pointInPolygon({ x: 2, y: 2 }, courtyard)).toBe(true);
    expect(pointInPolygon({ x: 10, y: 10 }, courtyard)).toBe(false);
    expect(pointInPolygon({ x: 30, y: 2 }, courtyard)).toBe(false);
  });

  it('disque qui touche un mur', () => {
    expect(discHitsPolygon({ x: -0.2, y: 5 }, 0.35, courtyard)).toBe(true);
    expect(discHitsPolygon({ x: -0.5, y: 5 }, 0.35, courtyard)).toBe(false);
    expect(discHitsPolygon({ x: 10, y: 10 }, 0.35, courtyard)).toBe(false);
    expect(discHitsPolygon({ x: 10, y: 11.8 }, 0.35, courtyard)).toBe(true);
  });

  it('distance à un segment', () => {
    expect(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(3);
    expect(distanceToSegment({ x: -3, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(5);
  });
});

describe('index spatial', () => {
  it('ne rend que les polygones proches', () => {
    const items = Array.from({ length: 100 }, (_, i) => ({
      polygon: { outer: rect((i % 10) * 50, Math.floor(i / 10) * 50, (i % 10) * 50 + 10, Math.floor(i / 10) * 50 + 10), holes: [] },
      value: i,
    }));
    const index = createPolygonIndex(items, 20);
    expect(index.size).toBe(100);
    expect([...index.near({ x: 5, y: 5 }, 1)].map((e) => e.value)).toEqual([0]);
    expect([...index.near({ x: 105, y: 55 }, 1)].map((e) => e.value)).toEqual([12]);
    expect([...index.near({ x: 30, y: 30 }, 1)]).toEqual([]);
    expect([...index.near({ x: 30, y: 30 }, 25)].map((e) => e.value).sort((a, b) => a - b)).toEqual([0, 1, 10, 11]);
  });

  it('ignore les polygones dégénérés et rend un grand polygone une seule fois', () => {
    const index = createPolygonIndex(
      [
        { polygon: { outer: rect(-500, -500, 500, 500), holes: [] }, value: 'grand' },
        { polygon: { outer: [{ x: 0, y: 0 }], holes: [] }, value: 'point' },
      ],
      20,
    );
    expect(index.size).toBe(1);
    expect([...index.near({ x: 0, y: 0 }, 100)].map((e) => e.value)).toEqual(['grand']);
  });
});
