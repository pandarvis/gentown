/**
 * Géométrie plane des objets du sol, dans le repère local (mètres) : rubans le long
 * d'une ligne, densification, triangulation des surfaces et découpe des triangles par
 * la grille de drapage. Module pur (three.js n'est utilisé que pour la triangulation).
 */
import { ShapeUtils, Vector2 } from 'three';
import type { LocalPolygon } from '../../data/osm/types';
import type { LocalPoint } from '../../geo/types';
import type { SampleGrid } from './relief';

/**
 * Rapport maximal entre la longueur d'onglet et la demi-largeur, aux angles d'un ruban.
 * Au-delà (virage très serré), l'onglet est raccourci : le ruban se pince un peu au lieu
 * de partir en pointe. Jonctions simples, pas de carrefours parfaits.
 */
export const MITER_LIMIT = 2;

/** Section transversale d'un ruban : bord gauche, axe, bord droit. */
export interface RibbonSection {
  readonly left: LocalPoint;
  readonly center: LocalPoint;
  readonly right: LocalPoint;
  /** Normale gauche (unitaire) de la section, dans le repère local. */
  readonly normal: LocalPoint;
}

function leftNormal(a: LocalPoint, b: LocalPoint): LocalPoint {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
}

/**
 * Sections d'un ruban de demi-largeur `halfWidth` le long de `line` (points distincts,
 * au moins deux). Aux sommets intermédiaires, les bords suivent l'onglet (bissectrice),
 * limité par `MITER_LIMIT`.
 */
export function ribbonSections(line: readonly LocalPoint[], halfWidth: number): RibbonSection[] {
  const n = line.length;
  const sections: RibbonSection[] = [];
  for (let i = 0; i < n; i++) {
    const p = line[i]!;
    const before = i > 0 ? leftNormal(line[i - 1]!, p) : null;
    const after = i < n - 1 ? leftNormal(p, line[i + 1]!) : null;
    let normal = (before ?? after)!;
    let scale = 1;
    if (before && after) {
      const mx = before.x + after.x;
      const my = before.y + after.y;
      const len = Math.hypot(mx, my);
      if (len > 1e-9) {
        normal = { x: mx / len, y: my / len };
        const cos = normal.x * before.x + normal.y * before.y;
        scale = Math.min(1 / Math.max(cos, 1e-9), MITER_LIMIT);
      }
    }
    const d = halfWidth * scale;
    sections.push({
      left: { x: p.x + normal.x * d, y: p.y + normal.y * d },
      center: p,
      right: { x: p.x - normal.x * d, y: p.y - normal.y * d },
      normal,
    });
  }
  return sections;
}

/** Ajoute des points le long de chaque segment pour qu'aucun ne dépasse `spacing` mètres. */
export function densifyLine(line: readonly LocalPoint[], spacing: number): LocalPoint[] {
  if (line.length === 0) return [];
  const out: LocalPoint[] = [line[0]!];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / spacing - 1e-9));
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
    out.push(b);
  }
  return out;
}

/** Longueurs cumulées le long de la ligne (m), en commençant à 0. */
export function cumulativeLengths(line: readonly LocalPoint[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) {
    out.push(out[i - 1]! + Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.y - line[i - 1]!.y));
  }
  return out;
}

export type LocalTriangle = readonly [LocalPoint, LocalPoint, LocalPoint];

/** Triangulation d'une surface à trous (earcut de three.js). */
export function triangulatePolygon(polygon: LocalPolygon): LocalTriangle[] {
  const contour = polygon.outer.map((p) => new Vector2(p.x, p.y));
  const holes = polygon.holes.map((h) => h.map((p) => new Vector2(p.x, p.y)));
  const faces = ShapeUtils.triangulateShape(contour, holes);
  // triangulateShape retire les points finaux répétés en place : on indexe après l'appel.
  const all = [...contour, ...holes.flat()];
  const triangles: LocalTriangle[] = [];
  for (const [a, b, c] of faces) {
    const pa = all[a!];
    const pb = all[b!];
    const pc = all[c!];
    if (pa && pb && pc) triangles.push([{ x: pa.x, y: pa.y }, { x: pb.x, y: pb.y }, { x: pc.x, y: pc.y }]);
  }
  return triangles;
}

/** Garde la partie du polygone convexe du côté `keep` de la droite `axis = value`. */
function clipAxis(poly: LocalPoint[], axis: 'x' | 'y', value: number, keepGreater: boolean): LocalPoint[] {
  const out: LocalPoint[] = [];
  const inside = (p: LocalPoint): boolean => (keepGreater ? p[axis] >= value : p[axis] <= value);
  for (let i = 0, n = poly.length; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    const aIn = inside(a);
    const bIn = inside(b);
    if (aIn) out.push(a);
    if (aIn !== bIn) {
      const t = (value - a[axis]) / (b[axis] - a[axis]);
      out.push(
        axis === 'x'
          ? { x: value, y: a.y + (b.y - a.y) * t }
          : { x: a.x + (b.x - a.x) * t, y: value },
      );
    }
  }
  return out;
}

function area2(poly: readonly LocalPoint[]): number {
  let twice = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % n]!;
    twice += p.x * q.y - q.x * p.y;
  }
  return twice;
}

/**
 * Découpe un triangle par les lignes de la grille : renvoie des triangles dont aucun ne
 * traverse une ligne. Deux triangles voisins sont coupés aux mêmes points le long de
 * leur arête commune : une fois drapée, la surface reste sans fente.
 */
export function splitTriangleByGrid(triangle: LocalTriangle, grid: SampleGrid): LocalTriangle[] {
  const { originX, originY, spacing } = grid;
  const xs = triangle.map((p) => p.x);
  const ys = triangle.map((p) => p.y);
  const i0 = Math.floor((Math.min(...xs) - originX) / spacing);
  const i1 = Math.ceil((Math.max(...xs) - originX) / spacing);
  const j0 = Math.floor((Math.min(...ys) - originY) / spacing);
  const j1 = Math.ceil((Math.max(...ys) - originY) / spacing);

  const out: LocalTriangle[] = [];
  const minArea2 = 1e-6;
  for (let i = i0; i < i1; i++) {
    const x0 = originX + i * spacing;
    const x1 = x0 + spacing;
    const column = clipAxis(clipAxis([...triangle], 'x', x0, true), 'x', x1, false);
    if (column.length < 3) continue;
    for (let j = j0; j < j1; j++) {
      const y0 = originY + j * spacing;
      const y1 = y0 + spacing;
      const cell = clipAxis(clipAxis(column, 'y', y0, true), 'y', y1, false);
      if (cell.length < 3 || Math.abs(area2(cell)) < minArea2) continue;
      for (let k = 1; k + 1 < cell.length; k++) {
        out.push([cell[0]!, cell[k]!, cell[k + 1]!]);
      }
    }
  }
  return out;
}
