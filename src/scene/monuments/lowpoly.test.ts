import { describe, expect, it } from 'vitest';
import { signedArea } from '../../data/buildings/geometry';
import { facetPlanarityError, isClosed, openEdges, signedVolume } from './checks';
import {
  box,
  buttress,
  buttressRow,
  gableRoof,
  halfCylinder,
  halfDisk,
  mapSolid,
  prism,
  pyramid,
  regularPolygon,
  roundTower,
  spire,
  squareTower,
  type Solid,
} from './lowpoly';

/** Fermé, bien orienté, facettes planes. */
function expectWellFormed(solid: Solid): void {
  expect(openEdges(solid.facets)).toEqual([]);
  expect(signedVolume(solid.facets)).toBeGreaterThan(0);
  for (const facet of solid.facets) expect(facetPlanarityError(facet)).toBeLessThan(1e-9);
  expect(signedArea(solid.footprint)).toBeGreaterThan(0);
}

function maxZ(solid: Solid): number {
  return Math.max(...solid.facets.flatMap((f) => f.triangles.map((p) => p.z)));
}

describe('boîte à outils low poly', () => {
  it('prisme sur un polygone concave : fermé, volume = aire × hauteur', () => {
    const ring = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 5, y: 4 },
      { x: 0, y: 10 },
    ];
    const solid = prism('test', ring, -1, 9);
    expectWellFormed(solid);
    expect(signedVolume(solid.facets)).toBeCloseTo(signedArea(ring) * 10, 6);
    expect(solid.facets).toHaveLength(ring.length + 2); // un mur par côté, dessus, dessous
  });

  it('refuse un anneau horaire ou un prisme sans hauteur', () => {
    const ring = regularPolygon({ x: 0, y: 0 }, 1, 4);
    expect(() => prism('x', [...ring].reverse(), 0, 1)).toThrow(RangeError);
    expect(() => prism('x', ring, 1, 1)).toThrow(RangeError);
  });

  it('boîte, tour carrée, tour ronde à N côtés', () => {
    const b = box('b', 0, 0, 4, 2, 0, 3);
    expectWellFormed(b);
    expect(signedVolume(b.facets)).toBeCloseTo(24, 9);

    const square = squareTower('t', { x: 5, y: 5 }, 2, 0, 10);
    expectWellFormed(square);
    expect(signedVolume(square.facets)).toBeCloseTo(160, 9);
    const xs = square.footprint.map((p) => p.x);
    expect(Math.min(...xs)).toBeCloseTo(3, 9); // côtés alignés sur les axes
    expect(Math.max(...xs)).toBeCloseTo(7, 9);

    const round = roundTower('r', { x: 0, y: 0 }, 3, 12, 0, 20);
    expectWellFormed(round);
    expect(round.footprint).toHaveLength(12);
    expect(maxZ(round)).toBe(20);
    // Aire d'un dodécagone régulier : 3 r².
    expect(signedVolume(round.facets)).toBeCloseTo(3 * 9 * 20, 6);
  });

  it('flèche et toit pyramidal : pointe à la hauteur demandée', () => {
    const s = spire('f', { x: 1, y: 2 }, 2, 8, 10, 30);
    expectWellFormed(s);
    expect(maxZ(s)).toBe(30);
    const apex = s.facets[0]!.triangles[2]!;
    expect(apex).toEqual({ x: 1, y: 2, z: 30 });
    // Volume d'une pyramide : aire de la base × hauteur / 3 (octogone : 2√2 r²).
    expect(signedVolume(s.facets)).toBeCloseTo((2 * Math.SQRT2 * 4 * 20) / 3, 6);
  });

  it('toit à deux pans : deux pans, deux pignons, un dessous ; volume du prisme triangulaire', () => {
    const roof = gableRoof('toit', { x: 0, y: 0 }, { x: 20, y: 0 }, 5, 10, 13);
    expectWellFormed(roof);
    expect(roof.facets).toHaveLength(5);
    expect(signedVolume(roof.facets)).toBeCloseTo(20 * 5 * 3, 9);
    expect(maxZ(roof)).toBe(13);
    // Faîtage oblique : le volume ne dépend pas de l'orientation.
    const oblique = gableRoof('toit', { x: 0, y: 0 }, { x: 12, y: 16 }, 5, 10, 13);
    expectWellFormed(oblique);
    expect(signedVolume(oblique.facets)).toBeCloseTo(20 * 5 * 3, 9);
  });

  it('demi-cylindre (abside) : bombé du bon côté, volume proche du demi-disque', () => {
    const ring = halfDisk({ x: 0, y: 0 }, 10, 16, 0);
    expect(ring).toHaveLength(17);
    expect(Math.max(...ring.map((p) => p.x))).toBeCloseTo(10, 9);
    expect(Math.min(...ring.map((p) => p.x))).toBeCloseTo(0, 9);
    const apse = halfCylinder('abside', { x: 0, y: 0 }, 10, 16, 0, 0, 30);
    expectWellFormed(apse);
    expect(signedVolume(apse.facets) / (Math.PI * 50 * 30)).toBeGreaterThan(0.98);
  });

  it('toit en demi-cône sur une abside (pyramide au sommet sur le diamètre)', () => {
    const roof = pyramid('toit', halfDisk({ x: 0, y: 0 }, 10, 8, 0), 30, { x: 0, y: 0, z: 34 });
    expectWellFormed(roof);
  });

  it('contreforts : bombés vers l’extérieur (à droite du sens de parcours), régulièrement espacés', () => {
    const row = buttressRow('contreforts', { x: 0, y: 0 }, { x: 30, y: 0 }, 4, 1.5, 0, 20);
    expect(row).toHaveLength(4);
    for (const [i, solid] of row.entries()) {
      expectWellFormed(solid);
      const ys = solid.footprint.map((p) => p.y);
      expect(Math.min(...ys)).toBeCloseTo(-1.5, 6); // dehors : y < 0
      expect(Math.max(...ys)).toBeLessThan(0.11); // le côté plat est dans le mur
      const xs = solid.footprint.map((p) => p.x);
      expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(i * 10, 6);
    }
    const single = buttress('c', { x: 0, y: 0 }, Math.PI / 2, 1, 0, 5, 6);
    expectWellFormed(single);
    expect(Math.max(...single.footprint.map((p) => p.y))).toBeCloseTo(1, 6);
  });

  it('mapSolid : une rotation garde le volume fermé et bien orienté', () => {
    const solid = squareTower('t', { x: 3, y: 1 }, 2, 0, 5);
    const angle = 0.7;
    const rotated = mapSolid(solid, (p) => ({
      x: 100 + p.x * Math.cos(angle) - p.y * Math.sin(angle),
      y: -50 + p.x * Math.sin(angle) + p.y * Math.cos(angle),
      z: 170 + p.z,
    }));
    expectWellFormed(rotated);
    expect(signedVolume(rotated.facets)).toBeCloseTo(signedVolume(solid.facets), 6);
  });

  it('isClosed détecte un volume ouvert', () => {
    const solid = box('b', 0, 0, 1, 1, 0, 1);
    expect(isClosed(solid.facets)).toBe(true);
    expect(isClosed(solid.facets.slice(1))).toBe(false);
  });
});
