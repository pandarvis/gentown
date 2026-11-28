/**
 * Rectangle orienté d'aire minimale d'une emprise (enveloppe convexe, puis un rectangle
 * par côté de l'enveloppe) : il donne le grand axe d'un bâtiment, donc la direction du
 * faîtage, et la largeur sur laquelle portent les pans du toit. Logique pure.
 */
import type { LocalPoint } from '../../geo/types';

/** Rectangle orienté : centre, grand axe unitaire, demi-longueur et demi-largeur (m). */
export interface OrientedRect {
  readonly center: LocalPoint;
  /** Grand axe (unitaire), orienté vers l'est (ou vers le nord s'il est nord-sud) : stable. */
  readonly axis: LocalPoint;
  /** Demi-longueur le long de `axis` (m), toujours ≥ `halfWidth`. */
  readonly halfLength: number;
  /** Demi-largeur, perpendiculairement à `axis` (m). */
  readonly halfWidth: number;
}

/** Enveloppe convexe (chaîne monotone d'Andrew), sens trigonométrique, sans points alignés. */
export function convexHull(points: readonly LocalPoint[]): LocalPoint[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const cross = (o: LocalPoint, a: LocalPoint, b: LocalPoint): number =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: LocalPoint[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: LocalPoint[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/**
 * Rectangle orienté d'aire minimale qui contient les points (l'un de ses côtés porte un
 * côté de l'enveloppe convexe). `null` si les points sont alignés ou trop peu nombreux.
 */
export function minAreaRect(points: readonly LocalPoint[]): OrientedRect | null {
  const hull = convexHull(points);
  if (hull.length < 3) return null;
  let best: { area: number; ux: number; uy: number; minU: number; maxU: number; minV: number; maxV: number } | null = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    const ux = (b.x - a.x) / length;
    const uy = (b.y - a.y) / length;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of hull) {
      const u = p.x * ux + p.y * uy;
      const v = -p.x * uy + p.y * ux;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    // Égalité (à 10⁻⁹ près) : le premier gardé, l'ordre de l'enveloppe étant stable.
    if (!best || area < best.area * (1 - 1e-9)) best = { area, ux, uy, minU, maxU, minV, maxV };
  }
  if (!best || !(best.area > 0)) return null;
  const { ux, uy, minU, maxU, minV, maxV } = best;
  const cu = (minU + maxU) / 2;
  const cv = (minV + maxV) / 2;
  const center = { x: cu * ux - cv * uy, y: cu * uy + cv * ux };
  let halfLength = (maxU - minU) / 2;
  let halfWidth = (maxV - minV) / 2;
  let axis = { x: ux, y: uy };
  if (halfWidth > halfLength) {
    [halfLength, halfWidth] = [halfWidth, halfLength];
    axis = { x: -uy, y: ux };
  }
  // Sens stable du grand axe : vers l'est, ou vers le nord s'il est exactement nord-sud.
  if (axis.x < -1e-12 || (Math.abs(axis.x) <= 1e-12 && axis.y < 0)) axis = { x: -axis.x, y: -axis.y };
  return { center, axis, halfLength, halfWidth };
}

/** Coordonnées d'un point dans le repère du rectangle : `s` le long du grand axe, `t` en travers. */
export function rectCoordinates(rect: OrientedRect, p: LocalPoint): { s: number; t: number } {
  const dx = p.x - rect.center.x;
  const dy = p.y - rect.center.y;
  return { s: dx * rect.axis.x + dy * rect.axis.y, t: -dx * rect.axis.y + dy * rect.axis.x };
}
