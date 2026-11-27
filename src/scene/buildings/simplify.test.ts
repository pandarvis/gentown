import { describe, expect, it } from 'vitest';
import { signedArea } from '../../data/buildings/geometry';
import type { FootprintPolygon } from '../../data/buildings';
import { rect, syntheticCity } from './buildings.fixtures';
import { isSimpleRing, isValidPolygon, simplifyFootprint, simplifyPolygon, simplifyRing } from './simplify';

/** Carré de 10 m dont les côtés portent des sommets presque alignés (écart ≤ 0,2 m). */
const NOISY_SQUARE = [
  { x: 0, y: 0 },
  { x: 3, y: 0.1 },
  { x: 6, y: -0.1 },
  { x: 10, y: 0 },
  { x: 10.2, y: 5 },
  { x: 10, y: 10 },
  { x: 5, y: 10.15 },
  { x: 0, y: 10 },
  { x: -0.1, y: 4 },
];

describe('simplifyRing', () => {
  it('retire les sommets presque alignés et garde les coins', () => {
    const simplified = simplifyRing(NOISY_SQUARE, 0.5);
    expect(simplified).toHaveLength(4);
    expect(simplified).toEqual(
      expect.arrayContaining([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ]),
    );
  });

  it('garde le sens de parcours (contour trigonométrique, trou horaire)', () => {
    expect(signedArea(simplifyRing(NOISY_SQUARE, 0.5))).toBeGreaterThan(0);
    expect(signedArea(simplifyRing([...NOISY_SQUARE].reverse(), 0.5))).toBeLessThan(0);
  });

  it('ne touche à rien avec une tolérance nulle', () => {
    expect(simplifyRing(NOISY_SQUARE, 0)).toEqual(NOISY_SQUARE);
  });

  it('garde les détails plus grands que la tolérance', () => {
    expect(simplifyRing(NOISY_SQUARE, 0.12).length).toBeGreaterThan(4);
  });
});

describe('isSimpleRing / isValidPolygon', () => {
  it('refuse un anneau croisé (nœud papillon) ou pincé', () => {
    const bowtie = [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ];
    expect(isSimpleRing(bowtie)).toBe(false);
    expect(isSimpleRing(rect(0, 0, 10, 10))).toBe(true);
  });

  it('refuse un trou qui sort du contour ou qui est mal orienté', () => {
    const outer = rect(0, 0, 10, 10);
    expect(isValidPolygon({ outer, holes: [rect(2, 2, 4, 4, true)] })).toBe(true);
    expect(isValidPolygon({ outer, holes: [rect(2, 2, 4, 4, false)] })).toBe(false);
    expect(isValidPolygon({ outer, holes: [rect(8, 8, 12, 12, true)] })).toBe(false);
    expect(isValidPolygon({ outer, holes: [rect(20, 20, 22, 22, true)] })).toBe(false);
  });
});

describe('simplifyPolygon', () => {
  it('réduit la tolérance plutôt que de laisser une cour sortir du contour', () => {
    // Contour avec une bosse de 0,8 m de haut sur le côté nord ; une petite cour dans la bosse.
    // À 1 m de tolérance, la bosse disparaîtrait et la cour se retrouverait dehors.
    const polygon: FootprintPolygon = {
      outer: [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 10 },
        { x: 10.5, y: 10 },
        { x: 10, y: 10.8 },
        { x: 9.5, y: 10 },
        { x: 0, y: 10 },
      ],
      holes: [
        [
          { x: 9.9, y: 10.1 },
          { x: 10, y: 10.4 },
          { x: 10.1, y: 10.1 },
        ],
      ],
    };
    const simplified = simplifyPolygon(polygon, 1, 0.001)!;

    expect(simplified).not.toBeNull();
    expect(isValidPolygon(simplified)).toBe(true);
    expect(simplified.holes).toHaveLength(1);
    expect(simplified.outer).toContainEqual({ x: 10, y: 10.8 });
  });

  it('garde un anneau valide pour toute une ville bruitée', () => {
    for (const building of syntheticCity(300, 600, 7)) {
      for (const polygon of simplifyFootprint(building.footprint, 0.75, 1)) {
        expect(isValidPolygon(polygon)).toBe(true);
      }
    }
  });

  it('bouche les cours trop petites et retire les parties trop petites', () => {
    const footprint: FootprintPolygon[] = [
      { outer: rect(0, 0, 10, 10), holes: [rect(4, 4, 5, 5, true), rect(1, 1, 3, 4, true)] },
      { outer: rect(20, 20, 21, 21), holes: [] },
    ];
    const simplified = simplifyFootprint(footprint, 0.75, 4);

    expect(simplified).toHaveLength(1);
    expect(simplified[0]!.holes).toHaveLength(1); // la cour de 1 m² est bouchée, celle de 6 m² reste
    expect(Math.abs(signedArea(simplified[0]!.holes[0]!))).toBeCloseTo(6);
  });
});
