/**
 * Simplification low poly des tracés : algorithme de Douglas-Peucker, dans le repère
 * local (mètres). Un point est retiré s'il est à moins de `tolerance` mètres du tracé
 * simplifié. Module pur.
 */
import type { LocalPolygon } from '../../data/osm/types';
import { signedArea } from '../../data/osm/geometry';
import type { LocalPoint } from '../../geo/types';

/** Points plus proches que ce seuil (m) : confondus. */
const SAME_POINT = 1e-6;

/** Distance (m) du point `p` au segment `[a, b]`. */
export function distanceToSegment(p: LocalPoint, a: LocalPoint, b: LocalPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Retire les points consécutifs confondus. */
export function removeDuplicates(points: readonly LocalPoint[]): LocalPoint[] {
  const out: LocalPoint[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.abs(last.x - p.x) > SAME_POINT || Math.abs(last.y - p.y) > SAME_POINT) {
      out.push(p);
    }
  }
  return out;
}

/** Ligne simplifiée (extrémités gardées). Tolérance 0 : seuls les doublons sont retirés. */
export function simplifyLine(points: readonly LocalPoint[], tolerance: number): LocalPoint[] {
  const pts = removeDuplicates(points);
  if (tolerance <= 0 || pts.length <= 2) return pts;

  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let worst = -1;
    let worstDistance = tolerance;
    for (let i = first + 1; i < last; i++) {
      const d = distanceToSegment(pts[i]!, pts[first]!, pts[last]!);
      if (d > worstDistance) {
        worst = i;
        worstDistance = d;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }
  return pts.filter((_, i) => keep[i] === 1);
}

/**
 * Anneau ouvert simplifié, dans le même sens de parcours. Renvoie `[]` si l'anneau
 * s'effondre (moins de trois points ou aire quasi nulle).
 */
export function simplifyRing(ring: readonly LocalPoint[], tolerance: number): LocalPoint[] {
  let pts = removeDuplicates(ring);
  if (pts.length > 1) {
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    if (Math.abs(first.x - last.x) <= SAME_POINT && Math.abs(first.y - last.y) <= SAME_POINT) pts = pts.slice(0, -1);
  }
  if (pts.length < 3) return [];
  if (tolerance > 0) {
    // Coupe l'anneau en deux lignes entre le premier point et le point le plus éloigné.
    let far = 0;
    let farDistance = -1;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i]!.x - pts[0]!.x, pts[i]!.y - pts[0]!.y);
      if (d > farDistance) {
        far = i;
        farDistance = d;
      }
    }
    const a = simplifyLine(pts.slice(0, far + 1), tolerance);
    const b = simplifyLine([...pts.slice(far), pts[0]!], tolerance);
    pts = [...a, ...b.slice(1, -1)];
  }
  if (pts.length < 3 || Math.abs(signedArea(pts)) < tolerance * tolerance * 0.5 + 1e-9) return [];
  return pts;
}

/** Polygone simplifié ; `null` si l'extérieur s'effondre. Les trous effondrés sont retirés. */
export function simplifyPolygon(polygon: LocalPolygon, tolerance: number): LocalPolygon | null {
  const outer = simplifyRing(polygon.outer, tolerance);
  if (outer.length === 0) return null;
  const holes = polygon.holes.map((h) => simplifyRing(h, tolerance)).filter((h) => h.length > 0);
  return { outer, holes };
}
