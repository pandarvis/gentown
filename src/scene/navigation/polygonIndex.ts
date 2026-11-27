/**
 * Index spatial de polygones (emprises des bâtiments, surfaces d'eau) pour les collisions
 * de la vue piéton : une grille régulière, chaque case listant les polygones dont le
 * rectangle englobant la touche. Une question ne regarde que quelques polygones, même
 * avec des milliers de bâtiments.
 *
 * Module pur : ni DOM ni WebGL. Coordonnées du repère local (m, `x` est, `y` nord).
 */
import type { LocalBBox, LocalPoint } from '../../geo/types';

/** Polygone : contour extérieur et trous, anneaux ouverts (le premier point n'est pas répété). */
export interface WalkPolygon {
  readonly outer: readonly LocalPoint[];
  readonly holes: readonly (readonly LocalPoint[])[];
}

interface Entry<T> {
  readonly polygon: WalkPolygon;
  readonly bounds: LocalBBox;
  readonly value: T;
}

export interface PolygonIndex<T> {
  /** Nombre de polygones indexés. */
  readonly size: number;
  /** Polygones dont le rectangle englobant touche le carré de centre `p` et de demi-côté `radius`. */
  near(p: LocalPoint, radius: number): Iterable<{ readonly polygon: WalkPolygon; readonly value: T }>;
}

/** Vrai si `p` est dans l'anneau (règle pair-impair). */
export function pointInRing(p: LocalPoint, ring: readonly LocalPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Vrai si `p` est dans le polygone (dans le contour, hors des trous). */
export function pointInPolygon(p: LocalPoint, polygon: WalkPolygon): boolean {
  return pointInRing(p, polygon.outer) && !polygon.holes.some((hole) => pointInRing(p, hole));
}

/** Distance de `p` au segment [`a`, `b`]. */
export function distanceToSegment(p: LocalPoint, a: LocalPoint, b: LocalPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Distance de `p` au bord du polygone (contour et trous). */
export function distanceToEdges(p: LocalPoint, polygon: WalkPolygon): number {
  let best = Infinity;
  for (const ring of [polygon.outer, ...polygon.holes]) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      best = Math.min(best, distanceToSegment(p, ring[j]!, ring[i]!));
    }
  }
  return best;
}

/** Vrai si le disque de centre `p` et de rayon `radius` touche le polygone. */
export function discHitsPolygon(p: LocalPoint, radius: number, polygon: WalkPolygon): boolean {
  return pointInPolygon(p, polygon) || (radius > 0 && distanceToEdges(p, polygon) < radius);
}

function boundsOf(ring: readonly LocalPoint[]): LocalBBox {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of ring) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Indexe des polygones (avec une valeur associée chacun) sur une grille de `cellSize` m.
 * Les polygones de moins de trois points sont ignorés.
 */
export function createPolygonIndex<T>(
  items: readonly { readonly polygon: WalkPolygon; readonly value: T }[],
  cellSize = 20,
): PolygonIndex<T> {
  const cells = new Map<string, Entry<T>[]>();
  const cell = (v: number): number => Math.floor(v / cellSize);
  let size = 0;
  for (const { polygon, value } of items) {
    if (polygon.outer.length < 3) continue;
    const bounds = boundsOf(polygon.outer);
    if (!Number.isFinite(bounds.minX)) continue;
    const entry: Entry<T> = { polygon, bounds, value };
    size++;
    for (let cx = cell(bounds.minX); cx <= cell(bounds.maxX); cx++) {
      for (let cy = cell(bounds.minY); cy <= cell(bounds.maxY); cy++) {
        const key = `${cx},${cy}`;
        const list = cells.get(key);
        if (list) list.push(entry);
        else cells.set(key, [entry]);
      }
    }
  }

  return {
    size,
    *near(p, radius) {
      const seen = new Set<Entry<T>>();
      for (let cx = cell(p.x - radius); cx <= cell(p.x + radius); cx++) {
        for (let cy = cell(p.y - radius); cy <= cell(p.y + radius); cy++) {
          for (const entry of cells.get(`${cx},${cy}`) ?? []) {
            if (seen.has(entry)) continue;
            seen.add(entry);
            const b = entry.bounds;
            if (p.x + radius < b.minX || p.x - radius > b.maxX || p.y + radius < b.minY || p.y - radius > b.maxY) continue;
            yield entry;
          }
        }
      }
    },
  };
}
