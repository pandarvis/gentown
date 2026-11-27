import { describe, expect, it } from 'vitest';
import type { LocalBBox, LocalPoint } from '../../geo/types';
import {
  clipPolygon,
  clipPolyline,
  dedupe,
  orientRing,
  pointInRing,
  polygonArea,
  signedArea,
} from './geometry';

const RECT: LocalBBox = { minX: 0, minY: 0, maxX: 10, maxY: 10 };

const pts = (...coords: [number, number][]): LocalPoint[] => coords.map(([x, y]) => ({ x, y }));
const square = (x0: number, y0: number, x1: number, y1: number): LocalPoint[] =>
  pts([x0, y0], [x1, y0], [x1, y1], [x0, y1]);

function expectInsideRect(points: readonly LocalPoint[], r: LocalBBox = RECT): void {
  for (const p of points) {
    expect(p.x).toBeGreaterThanOrEqual(r.minX);
    expect(p.x).toBeLessThanOrEqual(r.maxX);
    expect(p.y).toBeGreaterThanOrEqual(r.minY);
    expect(p.y).toBeLessThanOrEqual(r.maxY);
  }
}

describe('signedArea / orientRing / pointInRing', () => {
  it('donne une aire positive dans le sens trigonométrique', () => {
    expect(signedArea(square(0, 0, 2, 3))).toBe(6);
    expect(signedArea([...square(0, 0, 2, 3)].reverse())).toBe(-6);
  });

  it('oriente un anneau dans le sens demandé', () => {
    const cw = [...square(0, 0, 1, 1)].reverse();
    expect(signedArea(orientRing(cw, true))).toBeGreaterThan(0);
    expect(signedArea(orientRing(cw, false))).toBeLessThan(0);
  });

  it('teste l’appartenance d’un point', () => {
    expect(pointInRing({ x: 1, y: 1 }, square(0, 0, 2, 2))).toBe(true);
    expect(pointInRing({ x: 3, y: 1 }, square(0, 0, 2, 2))).toBe(false);
  });

  it('retire les points répétés et la fermeture', () => {
    expect(dedupe(pts([0, 0], [0, 0], [1, 0], [1, 1], [0, 0]), true)).toEqual(pts([0, 0], [1, 0], [1, 1]));
  });
});

describe('clipPolyline', () => {
  it('garde une ligne entièrement dedans', () => {
    expect(clipPolyline(pts([1, 1], [5, 5], [9, 1]), RECT)).toEqual([pts([1, 1], [5, 5], [9, 1])]);
  });

  it('coupe une ligne qui traverse, au bord exact', () => {
    expect(clipPolyline(pts([-5, 5], [15, 5]), RECT)).toEqual([pts([0, 5], [10, 5])]);
  });

  it('donne deux morceaux pour une ligne qui sort puis rentre', () => {
    const pieces = clipPolyline(pts([5, 5], [15, 5], [15, 8], [5, 8]), RECT);
    expect(pieces).toEqual([pts([5, 5], [10, 5]), pts([10, 8], [5, 8])]);
  });

  it('ignore une ligne dehors ou qui touche un coin', () => {
    expect(clipPolyline(pts([11, 0], [20, 5]), RECT)).toEqual([]);
    expect(clipPolyline(pts([-1, 11], [1, 9]), RECT)).toEqual([pts([0, 10], [1, 9])]);
    expect(clipPolyline(pts([-1, 1], [1, -1]), RECT)).toEqual([]);
  });
});

describe('clipPolygon', () => {
  it('garde une surface entièrement dedans, avec son trou', () => {
    const outer = square(1, 1, 9, 9);
    const hole = [...square(4, 4, 6, 6)].reverse();
    const [polygon, ...rest] = clipPolygon([outer, hole], RECT);
    expect(rest).toEqual([]);
    expect(polygon!.outer).toEqual(outer);
    expect(polygon!.holes).toEqual([hole]);
    expect(polygonArea(polygon!)).toBe(60);
  });

  it('ignore une surface dehors', () => {
    expect(clipPolygon([square(20, 20, 30, 30)], RECT)).toEqual([]);
  });

  it('donne le rectangle entier quand la surface le couvre', () => {
    const [polygon] = clipPolygon([square(-100, -100, 100, 100)], RECT);
    expect(polygonArea(polygon!)).toBe(100);
    expect(signedArea(polygon!.outer)).toBeGreaterThan(0);
  });

  it('ne donne rien quand le rectangle est dans un trou', () => {
    const outer = square(-100, -100, 100, 100);
    const hole = [...square(-50, -50, 50, 50)].reverse();
    expect(clipPolygon([outer, hole], RECT)).toEqual([]);
  });

  it('coupe une bande qui traverse (rivière) en un polygone fermé', () => {
    const [polygon, ...rest] = clipPolygon([square(-5, 3, 15, 6)], RECT);
    expect(rest).toEqual([]);
    expect(polygonArea(polygon!)).toBeCloseTo(30, 9);
    expect(signedArea(polygon!.outer)).toBeGreaterThan(0);
    expectInsideRect(polygon!.outer);
  });

  it('coupe en deux polygones une surface en U qui sort du rectangle', () => {
    // U ouvert vers le haut, dont la base est sous le rectangle : deux branches dedans.
    const u = pts([1, -5], [9, -5], [9, 5], [7, 5], [7, -2], [3, -2], [3, 5], [1, 5]);
    const polygons = clipPolygon([u], RECT);
    expect(polygons).toHaveLength(2);
    expect(polygons.map(polygonArea).sort()).toEqual([10, 10]);
    for (const p of polygons) {
      expect(signedArea(p.outer)).toBeGreaterThan(0);
      expect(p.holes).toEqual([]);
    }
  });

  it('fait d’un trou coupé par le bord une encoche', () => {
    const outer = square(-5, -5, 15, 15);
    const hole = [...square(8, 4, 12, 6)].reverse(); // déborde à droite
    const [polygon, ...rest] = clipPolygon([outer, hole], RECT);
    expect(rest).toEqual([]);
    expect(polygon!.holes).toEqual([]);
    expect(polygonArea(polygon!)).toBeCloseTo(100 - 2 * 2, 9);
    expectInsideRect(polygon!.outer);
  });

  it('rattache un îlot dans un trou comme un polygone à part', () => {
    const outer = square(-5, -5, 15, 15);
    const hole = [...square(2, 2, 8, 8)].reverse();
    const island = square(4, 4, 6, 6);
    const polygons = clipPolygon([outer, hole, island], RECT);
    expect(polygons).toHaveLength(2);
    const areas = polygons.map(polygonArea).sort((a, b) => a - b);
    expect(areas).toEqual([4, 64]);
  });

  it('suit les coins quand la surface en couvre plusieurs', () => {
    // Triangle qui couvre le coin sud-ouest et sort par deux côtés.
    const [polygon] = clipPolygon([pts([-10, -10], [30, -10], [-10, 30])], RECT);
    // Dedans : tout le carré sauf le triangle x + y > 20, qui n'y est pas : x + y ≤ 20 couvre tout.
    expect(polygonArea(polygon!)).toBeCloseTo(100, 9);
    const [cut] = clipPolygon([pts([-10, -10], [20, -10], [-10, 20])], RECT);
    // x + y ≤ 10 : demi-carré.
    expect(polygonArea(cut!)).toBeCloseTo(50, 9);
    expect(cut!.outer).toContainEqual({ x: 0, y: 0 });
  });

  it('écarte les morceaux d’aire négligeable', () => {
    expect(clipPolygon([square(9.99999, 5, 20, 5.00001)], RECT)).toEqual([]);
  });
});
