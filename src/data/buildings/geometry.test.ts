import { describe, expect, it } from 'vitest';
import { createLocalFrame } from '../../geo/localFrame';
import type { LocalPoint } from '../../geo/types';
import { ZONE_ALBI_CENTRE } from './batiment.fixtures';
import {
  footprintArea,
  footprintIntersectsZone,
  footprintBounds,
  parseFootprint,
  parseRing,
  pointInRing,
  segmentsIntersect,
  signedArea,
  zoneOutline,
} from './geometry';

const frame = createLocalFrame(ZONE_ALBI_CENTRE);

/** Anneau GeoJSON Lambert-93 (3D, fermé) à partir de points locaux. */
function lambertRing(points: readonly LocalPoint[], z = 180): number[][] {
  const ring = points.map((p) => {
    const l = frame.toLambert93(p);
    return [l.x, l.y, z];
  });
  return [...ring, ring[0]!];
}

function square(cx: number, cy: number, half: number): LocalPoint[] {
  return [
    { x: cx - half, y: cy - half },
    { x: cx + half, y: cy - half },
    { x: cx + half, y: cy + half },
    { x: cx - half, y: cy + half },
  ];
}

function expectClose(points: readonly LocalPoint[], expected: readonly LocalPoint[]) {
  expect(points).toHaveLength(expected.length);
  points.forEach((p, i) => {
    expect(p.x).toBeCloseTo(expected[i]!.x, 6);
    expect(p.y).toBeCloseTo(expected[i]!.y, 6);
  });
}

describe('parseRing', () => {
  it('passe en repère local, ignore l’altitude des sommets et retire le point de fermeture', () => {
    const ring = parseRing(lambertRing(square(10, 20, 5), -1000), frame, true);
    expectClose(ring!, square(10, 20, 5));
  });

  it('impose le sens trigonométrique au contour et le sens horaire aux trous', () => {
    const clockwise = [...square(0, 0, 5)].reverse();
    const outer = parseRing(lambertRing(clockwise), frame, true)!;
    const hole = parseRing(lambertRing(square(0, 0, 5)), frame, false)!;
    expect(signedArea(outer)).toBeCloseTo(100, 4);
    expect(signedArea(hole)).toBeCloseTo(-100, 4);
  });

  it('fusionne les doublons consécutifs', () => {
    const [a, b, c, d] = square(0, 0, 5) as [LocalPoint, LocalPoint, LocalPoint, LocalPoint];
    const ring = parseRing(lambertRing([a, a, b, c, c, c, d]), frame, true);
    expectClose(ring!, [a, b, c, d]);
  });

  it('rejette les anneaux dégénérés ou illisibles', () => {
    expect(parseRing(lambertRing([{ x: 0, y: 0 }, { x: 1, y: 1 }]), frame, true)).toBeNull();
    expect(parseRing(lambertRing([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }]), frame, true)).toBeNull();
    expect(parseRing([[1, 2], ['a', 3], [4, 5]], frame, true)).toBeNull();
    expect(parseRing('pas un anneau', frame, true)).toBeNull();
  });
});

describe('parseFootprint', () => {
  it('lit un Polygon avec trou', () => {
    const footprint = parseFootprint(
      { type: 'Polygon', coordinates: [lambertRing(square(0, 0, 10)), lambertRing(square(0, 0, 3))] },
      frame,
    );
    expect(footprint).toHaveLength(1);
    expect(footprint[0]!.holes).toHaveLength(1);
    expect(footprintArea(footprint)).toBeCloseTo(400 - 36, 3);
  });

  it('aplatit un MultiPolygon en liste de polygones', () => {
    const footprint = parseFootprint(
      {
        type: 'MultiPolygon',
        coordinates: [[lambertRing(square(0, 0, 5))], [lambertRing(square(30, 0, 5)), lambertRing(square(30, 0, 1))]],
      },
      frame,
    );
    expect(footprint).toHaveLength(2);
    expect(footprint.map((p) => p.holes.length)).toEqual([0, 1]);
    expect(footprintArea(footprint)).toBeCloseTo(100 + 100 - 4, 3);
    const bounds = footprintBounds(footprint);
    expect(bounds.minX).toBeCloseTo(-5, 4);
    expect(bounds.maxX).toBeCloseTo(35, 4);
  });

  it('abandonne les parties et les trous inutilisables', () => {
    const footprint = parseFootprint(
      {
        type: 'MultiPolygon',
        coordinates: [[lambertRing([{ x: 0, y: 0 }, { x: 1, y: 0 }])], [lambertRing(square(0, 0, 5)), [[0, 0]]]],
      },
      frame,
    );
    expect(footprint).toHaveLength(1);
    expect(footprint[0]!.holes).toEqual([]);
  });

  it('renvoie une liste vide pour une géométrie absente ou d’un autre type', () => {
    expect(parseFootprint(null, frame)).toEqual([]);
    expect(parseFootprint({ type: 'Point', coordinates: [1, 2] }, frame)).toEqual([]);
    expect(parseFootprint({ type: 'MultiPolygon' }, frame)).toEqual([]);
  });
});

describe('pointInRing et segmentsIntersect', () => {
  it('situent un point par rapport à un anneau', () => {
    const ring = square(0, 0, 5);
    expect(pointInRing({ x: 0, y: 0 }, ring)).toBe(true);
    expect(pointInRing({ x: 6, y: 0 }, ring)).toBe(false);
  });

  it('détectent les segments qui se coupent ou se touchent', () => {
    expect(segmentsIntersect({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 })).toBe(true);
    expect(segmentsIntersect({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 5 })).toBe(true);
    expect(segmentsIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 })).toBe(false);
  });
});

describe('footprintIntersectsZone', () => {
  const zone = zoneOutline(frame);
  const centerLat = frame.origin.lat;
  const eastEdgeX = frame.fromLonLat({ lon: ZONE_ALBI_CENTRE.east, lat: centerLat }).x;
  const westEdgeX = frame.fromLonLat({ lon: ZONE_ALBI_CENTRE.west, lat: centerLat }).x;

  function intersects(outer: LocalPoint[]): boolean {
    const footprint = [{ outer, holes: [] }];
    return footprintIntersectsZone(footprint, footprintBounds(footprint), zone);
  }

  it('suit les bords de la zone, autour de l’origine', () => {
    expect(zone.ring).toHaveLength(64);
    expect(zone.bounds.minX).toBeLessThan(0);
    expect(zone.bounds.maxX).toBeGreaterThan(0);
    expect(signedArea(zone.ring)).toBeGreaterThan(0);
  });

  it('garde un bâtiment dans la zone', () => {
    expect(intersects(square(0, 0, 10))).toBe(true);
  });

  it('garde un bâtiment à cheval sur la limite', () => {
    expect(intersects(square(eastEdgeX, 0, 10))).toBe(true);
  });

  it('écarte un bâtiment juste à l’extérieur', () => {
    expect(intersects(square(eastEdgeX + 15, 0, 10))).toBe(false);
    expect(intersects(square(westEdgeX - 15, 0, 10))).toBe(false);
  });

  it('garde un bâtiment qui traverse la zone sans y avoir de sommet', () => {
    const bar = [
      { x: westEdgeX - 20, y: -1 },
      { x: eastEdgeX + 20, y: -1 },
      { x: eastEdgeX + 20, y: 1 },
      { x: westEdgeX - 20, y: 1 },
    ];
    expect(intersects(bar)).toBe(true);
  });

  it('garde un bâtiment qui contient toute la zone', () => {
    expect(intersects(square(0, 0, 5000))).toBe(true);
  });
});
