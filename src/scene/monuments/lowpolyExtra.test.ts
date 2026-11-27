import { describe, expect, it } from 'vitest';
import { signedArea } from '../../data/buildings/geometry';
import { facetPlanarityError, openEdges, signedVolume } from './checks';
import { modelLevels, MIN_VOLUME_HEIGHT_M } from './levels';
import { ccw, hipRoof, rotatedBox, shedRoof, wallAlong, type Solid } from './lowpoly';

/** Fermé, bien orienté, facettes planes. */
function expectWellFormed(solid: Solid): void {
  expect(openEdges(solid.facets)).toEqual([]);
  expect(signedVolume(solid.facets)).toBeGreaterThan(0);
  for (const facet of solid.facets) expect(facetPlanarityError(facet)).toBeLessThan(1e-9);
  expect(signedArea(solid.footprint)).toBeGreaterThan(0);
}

/** Normale (non normée) du premier triangle d'une facette. */
function normal(solid: Solid, index: number): { x: number; y: number; z: number } {
  const [a, b, c] = solid.facets[index]!.triangles;
  const u = { x: b!.x - a!.x, y: b!.y - a!.y, z: b!.z - a!.z };
  const v = { x: c!.x - a!.x, y: c!.y - a!.y, z: c!.z - a!.z };
  return { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x };
}

describe('boîte à outils low poly : murs, croupes, appentis', () => {
  it('ccw remet un anneau horaire dans le sens trigonométrique', () => {
    const cw = [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 0 }];
    expect(signedArea(ccw(cw))).toBeGreaterThan(0);
    expect(ccw([...cw].reverse())).toEqual([...cw].reverse());
  });

  it('boîte tournée : fermée, volume = longueur × largeur × hauteur', () => {
    const solid = rotatedBox('pile', { x: 3, y: -2 }, 0.7, 2, 0.5, 0, 6);
    expectWellFormed(solid);
    expect(signedVolume(solid.facets)).toBeCloseTo(4 * 1 * 6, 9);
  });

  it('mur le long d’un segment : épaisseur à gauche du sens de parcours', () => {
    const solid = wallAlong('rempart', { x: 0, y: 0 }, { x: 10, y: 0 }, 2, -1, 5);
    expectWellFormed(solid);
    expect(signedVolume(solid.facets)).toBeCloseTo(10 * 2 * 6, 9);
    expect(Math.min(...solid.footprint.map((p) => p.y))).toBeCloseTo(0, 9);
    expect(Math.max(...solid.footprint.map((p) => p.y))).toBeCloseTo(2, 9);
  });

  it('toit en croupe : faîtage le long du grand côté, pavillon sur un carré', () => {
    for (const [maxX, maxY] of [[20, 8], [8, 20], [10, 10]] as const) {
      const roof = hipRoof('toit', 0, 0, maxX, maxY, 10, 14);
      expectWellFormed(roof);
      expect(Math.max(...roof.facets.flatMap((f) => f.triangles.map((p) => p.z)))).toBe(14);
      // Volume : celui d'un toit en croupe de pente égale sur les quatre côtés.
      const w = Math.min(maxX, maxY);
      const l = Math.max(maxX, maxY);
      expect(signedVolume(roof.facets)).toBeCloseTo(4 * w * (l / 2 - w / 6), 6); // hauteur 4 m
    }
  });

  it('appentis : haut le long du segment, pan qui descend à gauche', () => {
    const roof = shedRoof('appentis', { x: 0, y: 0 }, { x: 10, y: 0 }, 4, 5, 7);
    expectWellFormed(roof);
    expect(signedVolume(roof.facets)).toBeCloseTo((10 * 4 * 2) / 2, 9);
    const slope = normal(roof, 1);
    expect(slope.z).toBeGreaterThan(0);
    expect(slope.y).toBeGreaterThan(0); // le pan regarde vers la gauche (y > 0), côté bas
    const back = normal(roof, 0);
    expect(back.y).toBeLessThan(0); // face verticale tournée vers la droite
    expect(back.z).toBeCloseTo(0, 9);
  });
});

describe('niveaux en altitudes réelles', () => {
  it('se fie au sol reçu s’il est proche de la référence, sinon à la référence', () => {
    expect(modelLevels({ bottom: -1, ground: 141 }, 156.5).at(202.9)).toBeCloseTo(61.9, 9);
    expect(modelLevels({ bottom: -1 }, 156.5).at(202.9)).toBeCloseTo(46.4, 9);
    expect(modelLevels({ bottom: -1, ground: 0 }, 156.5).ground).toBe(156.5);
    expect(modelLevels({ bottom: -1, ground: Number.NaN }, 156.5).ground).toBe(156.5);
  });

  it('un volume garde une hauteur minimale si le relief est plus haut que prévu', () => {
    const levels = modelLevels({ bottom: -1, ground: 170 }, 156.5);
    expect(levels.top(160, -1)).toBeCloseTo(-1 + MIN_VOLUME_HEIGHT_M, 9);
    expect(levels.top(200, -1)).toBeCloseTo(30, 9);
  });
});
