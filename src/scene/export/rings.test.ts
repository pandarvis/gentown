import { describe, expect, it } from 'vitest';
import { boundaryRings, ringArea, simplifyRing, type Point2 } from './rings';

/** Grille de points numérotés `id = y × 10 + x`. */
const at = (id: number): Point2 => ({ x: id % 10, y: Math.floor(id / 10) });

describe('boundaryRings', () => {
  it('deux triangles d’un carré → un anneau de 4 sommets, sens trigonométrique', () => {
    const rings = boundaryRings([0, 1, 11, 0, 11, 10], at)!;
    expect(rings).toHaveLength(1);
    expect(rings[0]).toHaveLength(4);
    expect(ringArea(rings[0]!.map(at))).toBeCloseTo(1, 12);
  });

  it('un anneau de 8 triangles autour d’une maille vide → un contour et un trou', () => {
    const tris: number[] = [];
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        if (x === 1 && y === 1) continue;
        const a = y * 10 + x;
        tris.push(a, a + 1, a + 11, a, a + 11, a + 10);
      }
    }
    const rings = boundaryRings(tris, at)!;
    const areas = rings.map((r) => ringArea(simplifyRing(r, at, 1e-9)!.map(at))).sort((a, b) => a - b);
    expect(areas).toEqual([-1, 9]);
  });

  it('triangles superposés : contour refusé', () => {
    expect(boundaryRings([0, 1, 11, 0, 1, 11], at)).toBeNull();
  });
});

describe('simplifyRing', () => {
  it('retire les sommets alignés et confondus, refuse un aller-retour', () => {
    const square = [0, 1, 2, 12, 22, 22, 21, 20, 10];
    expect(simplifyRing(square, at, 1e-9)).toEqual([0, 2, 22, 20]);
    expect(simplifyRing([0, 2, 1], at, 1e-9)).toBeNull();
  });
});
