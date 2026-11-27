import { describe, expect, it } from 'vitest';
import { footprintArea, signedArea } from '../../data/buildings/geometry';
import type { FootprintPolygon, Ring } from '../../data/buildings';
import type { LocalBBox, LocalPoint } from '../../geo/types';
import { rect } from './buildings.fixtures';
import { clipFootprint, clipPolygonToBox } from './clip';
import { isValidPolygon } from './simplify';

const ZONE: LocalBBox = { minX: -50, minY: -50, maxX: 50, maxY: 50 };

/** Anneau dans le sens trigonométrique, quel que soit l'ordre donné. */
function ccw(points: LocalPoint[]): Ring {
  return signedArea(points) > 0 ? points : [...points].reverse();
}

function allPoints(polygons: readonly FootprintPolygon[]): LocalPoint[] {
  return polygons.flatMap(({ outer, holes }) => [...outer, ...holes.flat()]);
}

function expectInsideZone(polygons: readonly FootprintPolygon[], zone: LocalBBox = ZONE): void {
  for (const p of allPoints(polygons)) {
    expect(p.x).toBeGreaterThanOrEqual(zone.minX);
    expect(p.x).toBeLessThanOrEqual(zone.maxX);
    expect(p.y).toBeGreaterThanOrEqual(zone.minY);
    expect(p.y).toBeLessThanOrEqual(zone.maxY);
  }
}

function expectValid(polygons: readonly FootprintPolygon[]): void {
  for (const polygon of polygons) expect(isValidPolygon(polygon), JSON.stringify(polygon)).toBe(true);
}

/**
 * Oracle d'aire : Sutherland-Hodgman par les 4 demi-plans. Ses arêtes aller-retour le
 * long du bord sont d'aire nulle : l'aire qu'il donne est juste, même pour un concave.
 */
function sutherlandHodgmanArea(ring: Ring, zone: LocalBBox): number {
  let points: LocalPoint[] = [...ring];
  const planes: [(p: LocalPoint) => number][] = [
    [(p) => p.x - zone.minX],
    [(p) => zone.maxX - p.x],
    [(p) => p.y - zone.minY],
    [(p) => zone.maxY - p.y],
  ];
  for (const [side] of planes) {
    const out: LocalPoint[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i]!;
      const b = points[(i + 1) % points.length]!;
      const da = side(a);
      const db = side(b);
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db);
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    points = out;
  }
  return points.length < 3 ? 0 : Math.abs(signedArea(points));
}

describe('clipFootprint : découpe des emprises par le rectangle de la zone', () => {
  it('rend telle quelle une emprise entièrement dedans', () => {
    const footprint = [{ outer: rect(0, 0, 10, 10), holes: [rect(3, 3, 6, 6, true)] }];
    const result = clipFootprint(footprint, ZONE);
    expect(result.clipped).toBe(false);
    expect(result.polygons).toEqual(footprint);
  });

  it('ne garde rien d’une emprise entièrement dehors, même collée au bord', () => {
    expect(clipFootprint([{ outer: rect(60, 0, 70, 10), holes: [] }], ZONE).polygons).toEqual([]);
    expect(clipFootprint([{ outer: rect(50, 0, 60, 10), holes: [] }], ZONE).polygons).toEqual([]);
  });

  it('coupe net une emprise à cheval sur un bord', () => {
    const [piece, ...rest] = clipPolygonToBox({ outer: rect(40, 0, 60, 10), holes: [] }, ZONE);
    expect(rest).toHaveLength(0);
    expect(piece!.holes).toHaveLength(0);
    expect(signedArea(piece!.outer)).toBeCloseTo(100);
    expect(piece!.outer).toHaveLength(4);
    expect(piece!.outer).toEqual(expect.arrayContaining([{ x: 50, y: 0 }, { x: 50, y: 10 }]));
    expectValid([piece!]);
  });

  it('coupe au coin de la zone (coin compris)', () => {
    const pieces = clipPolygonToBox({ outer: rect(40, 40, 60, 60), holes: [] }, ZONE);
    expect(pieces).toHaveLength(1);
    expect(signedArea(pieces[0]!.outer)).toBeCloseTo(100);
    expect(pieces[0]!.outer).toEqual(expect.arrayContaining([{ x: 50, y: 50 }]));
    expectInsideZone(pieces);
    expectValid(pieces);
  });

  it('garde le coin de zone traversé par un côté dont les deux sommets sont dehors', () => {
    const pieces = clipPolygonToBox({ outer: ccw([{ x: 30, y: 60 }, { x: 60, y: 30 }, { x: 80, y: 80 }]), holes: [] }, ZONE);
    expect(pieces).toHaveLength(1);
    expect(signedArea(pieces[0]!.outer)).toBeCloseTo(50);
    expectInsideZone(pieces);
  });

  it('garde intacte une emprise posée contre le bord, ou qui le touche d’un sommet', () => {
    const flush = clipPolygonToBox({ outer: rect(40, 0, 50, 10), holes: [] }, ZONE);
    expect(flush).toHaveLength(1);
    expect(signedArea(flush[0]!.outer)).toBeCloseTo(100);
    expect(flush[0]!.outer).toHaveLength(4);

    const diamond = ccw([{ x: 40, y: 0 }, { x: 50, y: 10 }, { x: 40, y: 20 }, { x: 30, y: 10 }]);
    const touching = clipPolygonToBox({ outer: diamond, holes: [] }, ZONE);
    expect(touching).toHaveLength(1);
    expect(signedArea(touching[0]!.outer)).toBeCloseTo(200);
    expect(touching[0]!.outer).toHaveLength(4);
  });

  it('coupe en deux morceaux une emprise concave en L dont le coude sort de la zone', () => {
    // L tourné de 45° (chevron « < ») : coude à l'est, en x = 58 à 70, hors zone (x ≤ 50).
    const l = ccw([
      { x: 70, y: 0 },
      { x: 40, y: 30 },
      { x: 34, y: 24 },
      { x: 58, y: 0 },
      { x: 34, y: -24 },
      { x: 40, y: -30 },
    ]);
    const pieces = clipPolygonToBox({ outer: l, holes: [] }, ZONE);

    expect(pieces).toHaveLength(2);
    expectInsideZone(pieces);
    expectValid(pieces);
    // Un morceau au nord, un au sud, sans arête aller-retour le long du bord.
    expect(pieces.map((p) => Math.sign(p.outer[0]!.y)).sort()).toEqual([-1, 1]);
    for (const piece of pieces) expect(piece.outer).toHaveLength(4);
    const area = pieces.reduce((sum, p) => sum + signedArea(p.outer), 0);
    expect(area).toBeCloseTo(sutherlandHodgmanArea(l, ZONE));
  });

  it('coupe en deux morceaux un U dont le fond sort de la zone', () => {
    const u = ccw([
      { x: 30, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 30 },
      { x: 30, y: 30 },
      { x: 30, y: 20 },
      { x: 55, y: 20 },
      { x: 55, y: 10 },
      { x: 30, y: 10 },
    ]);
    const pieces = clipPolygonToBox({ outer: u, holes: [] }, ZONE);
    expect(pieces).toHaveLength(2);
    expect(pieces.map((p) => signedArea(p.outer))).toEqual([200, 200]);
    expectInsideZone(pieces);
    expectValid(pieces);
  });

  it('ouvre une cour intérieure coupée par le bord (une encoche, plus de trou)', () => {
    const polygon = { outer: rect(30, -20, 70, 20), holes: [rect(40, -10, 60, 10, true)] };
    const pieces = clipPolygonToBox(polygon, ZONE);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.holes).toHaveLength(0);
    expect(footprintArea(pieces)).toBeCloseTo(20 * 40 - 10 * 20);
    expect(pieces[0]!.outer).toHaveLength(8);
    expectInsideZone(pieces);
    expectValid(pieces);
  });

  it('garde une cour entièrement dedans dans le morceau qui la contient', () => {
    const polygon = { outer: rect(20, -20, 70, 20), holes: [rect(25, -5, 35, 5, true)] };
    const pieces = clipPolygonToBox(polygon, ZONE);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.holes).toEqual([rect(25, -5, 35, 5, true)]);
    expect(footprintArea(pieces)).toBeCloseTo(30 * 40 - 100);
    expectValid(pieces);
  });

  it('coupe en deux une emprise dont la cour traverse la zone de part en part', () => {
    // Cour plus large que la zone (sort à l'ouest et à l'est), plus étroite que le contour.
    const polygon = { outer: rect(-60, -20, 60, 20), holes: [rect(-55, -5, 55, 5, true)] };
    const pieces = clipPolygonToBox(polygon, ZONE);
    expect(pieces).toHaveLength(2);
    expect(footprintArea(pieces)).toBeCloseTo(100 * 40 - 100 * 10);
    expectInsideZone(pieces);
    expectValid(pieces);
  });

  it('remplace par la zone une emprise qui la couvre entièrement', () => {
    const pieces = clipPolygonToBox({ outer: rect(-100, -100, 100, 100), holes: [rect(-10, -10, 10, 10, true)] }, ZONE);
    expect(pieces).toHaveLength(1);
    expect(footprintArea(pieces)).toBeCloseTo(100 * 100 - 400);
    expect(pieces[0]!.holes).toHaveLength(1);

    const inCourtyard = clipPolygonToBox({ outer: rect(-200, -200, 200, 200), holes: [rect(-100, -100, 100, 100, true)] }, ZONE);
    expect(inCourtyard).toEqual([]);
  });

  it('donne la même aire que Sutherland-Hodgman sur des emprises concaves bruitées', () => {
    let seed = 7;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let k = 0; k < 200; k++) {
      // Étoile (concave) autour d'un point près du bord.
      const cx = 40 + rand() * 20;
      const cy = -60 + rand() * 120;
      const n = 5 + Math.floor(rand() * 12);
      const ring: LocalPoint[] = [];
      for (let i = 0; i < n; i++) {
        const angle = (2 * Math.PI * i) / n;
        const r = i % 2 === 0 ? 5 + rand() * 25 : 2 + rand() * 8;
        ring.push({ x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) });
      }
      const pieces = clipPolygonToBox({ outer: ring, holes: [] }, ZONE);
      expectInsideZone(pieces);
      const area = pieces.reduce((sum, p) => sum + signedArea(p.outer), 0);
      expect(area).toBeCloseTo(sutherlandHodgmanArea(ring, ZONE), 6);
      for (const piece of pieces) expect(signedArea(piece.outer)).toBeGreaterThan(0);
    }
  });
});
