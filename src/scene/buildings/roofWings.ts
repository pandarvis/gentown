/**
 * Décomposition d'une emprise complexe (en L, en T, en U…) en **ailes** rectangulaires,
 * dans le repère de son rectangle orienté minimal : chaque aile reçoit un toit en croupe,
 * et le toit du bâtiment est leur union (`detailedRoof.ts`). Logique pure.
 *
 * Méthode :
 * 1. candidats : pour chaque sommet rentrant, les deux droites du repère qui y passent
 *    coupent l'emprise ; le rectangle englobant de chaque côté est un candidat ;
 * 2. chaque candidat est allongé le long de son grand axe tant qu'il reste plein (une
 *    aile en T traverse le corps de bâtiment : son faîtage bute sur le pan d'en face) ;
 * 3. on garde les candidats pleins (`minWingFill`) et assez larges, puis on prend
 *    goulûment celui qui couvre le plus de surface encore libre, jusqu'à `maxWings` ailes
 *    ou `minCoverage` de l'emprise couverte. Sinon : pas de décomposition (toit plat).
 */
import type { FootprintPolygon } from '../../data/buildings';
import type { LocalPoint } from '../../geo/types';
import { rectCoordinates, type OrientedRect } from './orientedRect';
import { triangulatePolygon } from './roof';

/** Réglages de la décomposition en ailes. */
export const WING_SETTINGS = {
  /** Part minimale d'une aile occupée par l'emprise. */
  minWingFill: 0.85,
  /** Largeur minimale d'une aile (m). */
  minWingWidthM: 3,
  /** Surface minimale d'une aile (m²). */
  minWingAreaM2: 15,
  /** Part de l'emprise que les ailes doivent couvrir (le reste : toit plat à la gouttière). */
  minCoverage: 0.9,
  /** Nombre maximal d'ailes. */
  maxWings: 3,
  /** Au-delà de tant de sommets rentrants, l'emprise est jugée trop complexe. */
  maxReflexVertices: 12,
  /** Un sommet n'est rentrant que s'il tourne d'au moins tant de degrés (bruit des emprises). */
  minReflexTurnDeg: 20,
} as const;

/** Rectangle aligné sur le repère `(s, t)` d'un rectangle orienté. */
interface FrameRect {
  readonly s0: number;
  readonly s1: number;
  readonly t0: number;
  readonly t1: number;
}

/** Point dans le repère `(s, t)`, stocké en `{ x: s, y: t }`. */
type FramePoint = LocalPoint;

function clipHalf(polygon: readonly FramePoint[], g: (p: FramePoint) => number): FramePoint[] {
  const out: FramePoint[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i]!;
    const q = polygon[(i + 1) % polygon.length]!;
    const gp = g(p);
    const gq = g(q);
    if (gp <= 0) out.push(p);
    if ((gp < 0 && gq > 0) || (gp > 0 && gq < 0)) {
      const r = gp / (gp - gq);
      out.push({ x: p.x + (q.x - p.x) * r, y: p.y + (q.y - p.y) * r });
    }
  }
  return out;
}

function polygonArea(polygon: readonly FramePoint[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function rectArea(r: FrameRect): number {
  return Math.max(0, r.s1 - r.s0) * Math.max(0, r.t1 - r.t0);
}

function intersect(a: FrameRect, b: FrameRect): FrameRect {
  return { s0: Math.max(a.s0, b.s0), s1: Math.min(a.s1, b.s1), t0: Math.max(a.t0, b.t0), t1: Math.min(a.t1, b.t1) };
}

/** Rectangle du repère → rectangle orienté du repère local (grand axe stable). */
export function frameRectToOriented(frame: OrientedRect, r: FrameRect): OrientedRect {
  const u = frame.axis;
  const v = { x: -u.y, y: u.x };
  const sc = (r.s0 + r.s1) / 2;
  const tc = (r.t0 + r.t1) / 2;
  const center = { x: frame.center.x + sc * u.x + tc * v.x, y: frame.center.y + sc * u.y + tc * v.y };
  const hs = (r.s1 - r.s0) / 2;
  const ht = (r.t1 - r.t0) / 2;
  if (hs >= ht) return { center, axis: u, halfLength: hs, halfWidth: ht };
  // Grand axe le long de `v`, orienté vers l'est (ou le nord) comme `minAreaRect`.
  const axis = v.x < -1e-12 || (Math.abs(v.x) <= 1e-12 && v.y < 0) ? { x: -v.x, y: -v.y } : v;
  return { center, axis, halfLength: ht, halfWidth: hs };
}

/**
 * Ailes d'une partie d'emprise sans cour (contour trigonométrique), dans le repère de
 * `frame` (son rectangle orienté minimal), en rectangles orientés. `null` si l'emprise
 * ne se décompose pas (voir la méthode en tête de fichier).
 */
export function decomposeWings(part: FootprintPolygon, frame: OrientedRect): OrientedRect[] | null {
  const ring: FramePoint[] = part.outer.map((p) => {
    const { s, t } = rectCoordinates(frame, p);
    return { x: s, y: t };
  });
  const n = ring.length;
  const minTurn = Math.sin((WING_SETTINGS.minReflexTurnDeg * Math.PI) / 180);
  const reflex: FramePoint[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n]!;
    const b = ring[i]!;
    const c = ring[(i + 1) % n]!;
    const l1 = Math.hypot(b.x - a.x, b.y - a.y);
    const l2 = Math.hypot(c.x - b.x, c.y - b.y);
    if (!(l1 > 0 && l2 > 0)) continue;
    const cross = ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) / (l1 * l2);
    if (cross < -minTurn) reflex.push(b);
  }
  if (reflex.length === 0 || reflex.length > WING_SETTINGS.maxReflexVertices) return null;

  const triangles: FramePoint[][] = [];
  const flat = triangulatePolygon({ outer: ring, holes: [] });
  for (let i = 0; i + 2 < flat.length; i += 3) triangles.push([flat[i]!, flat[i + 1]!, flat[i + 2]!]);
  const areas = triangles.map(polygonArea);
  const boxes = triangles.map((t) => ({
    s0: Math.min(t[0]!.x, t[1]!.x, t[2]!.x),
    s1: Math.max(t[0]!.x, t[1]!.x, t[2]!.x),
    t0: Math.min(t[0]!.y, t[1]!.y, t[2]!.y),
    t1: Math.max(t[0]!.y, t[1]!.y, t[2]!.y),
  }));
  const total = areas.reduce((sum, a) => sum + a, 0);
  if (!(total > 0)) return null;
  const cache = new Map<string, number>();
  const areaIn = (r: FrameRect): number => {
    if (rectArea(r) <= 0) return 0;
    const key = `${r.s0},${r.s1},${r.t0},${r.t1}`;
    const known = cache.get(key);
    if (known !== undefined) return known;
    let sum = 0;
    for (let k = 0; k < triangles.length; k++) {
      const box = boxes[k]!;
      // Triangle tout dehors ou tout dedans : pas de découpe.
      if (box.s1 <= r.s0 || box.s0 >= r.s1 || box.t1 <= r.t0 || box.t0 >= r.t1) continue;
      if (box.s0 >= r.s0 && box.s1 <= r.s1 && box.t0 >= r.t0 && box.t1 <= r.t1) {
        sum += areas[k]!;
        continue;
      }
      let piece: FramePoint[] = triangles[k]!;
      piece = clipHalf(piece, (p) => r.s0 - p.x);
      if (piece.length >= 3) piece = clipHalf(piece, (p) => p.x - r.s1);
      if (piece.length >= 3) piece = clipHalf(piece, (p) => r.t0 - p.y);
      if (piece.length >= 3) piece = clipHalf(piece, (p) => p.y - r.t1);
      if (piece.length >= 3) sum += polygonArea(piece);
    }
    cache.set(key, sum);
    return sum;
  };
  const fillOf = (r: FrameRect): number => areaIn(r) / rectArea(r);

  // 1. Candidats : rectangle englobant de chaque côté des coupes par les sommets rentrants.
  const candidates: FrameRect[] = [];
  const seen = new Set<string>();
  const add = (r: FrameRect): void => {
    const key = [r.s0, r.s1, r.t0, r.t1].map((x) => x.toFixed(3)).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(r);
  };
  for (const v of reflex) {
    for (const axis of ['x', 'y'] as const) {
      const c = v[axis];
      for (const side of [-1, 1]) {
        // Rectangle englobant de la partie de l'emprise de ce côté (morceaux de triangles
        // d'aire non nulle : un mur posé sur la coupe n'en fait pas partie).
        const pts: FramePoint[] = [];
        triangles.forEach((triangle, k) => {
          const box = boxes[k]!;
          const [lo, hi] = axis === 'x' ? [box.s0, box.s1] : [box.t0, box.t1];
          if (side > 0 ? hi <= c : lo >= c) return; // tout de l'autre côté
          if (side > 0 ? lo >= c : hi <= c) {
            pts.push(...triangle); // tout de ce côté
            return;
          }
          const piece = clipHalf(triangle, (p) => side * (c - p[axis]));
          if (piece.length >= 3 && polygonArea(piece) > 1e-6) pts.push(...piece);
        });
        if (pts.length < 3) continue;
        add({
          s0: Math.min(...pts.map((p) => p.x)),
          s1: Math.max(...pts.map((p) => p.x)),
          t0: Math.min(...pts.map((p) => p.y)),
          t1: Math.max(...pts.map((p) => p.y)),
        });
      }
    }
  }

  // 2. Allongement le long du grand axe, tant que l'aile reste pleine.
  const ss = [...new Set(ring.map((p) => p.x))].sort((a, b) => a - b);
  const ts = [...new Set(ring.map((p) => p.y))].sort((a, b) => a - b);
  const grow = (r: FrameRect): FrameRect => {
    const alongS = r.s1 - r.s0 >= r.t1 - r.t0;
    const values = alongS ? ss : ts;
    let best = r;
    for (const end of ['low', 'high'] as const) {
      const steps = end === 'low' ? values.filter((x) => x < (alongS ? best.s0 : best.t0)).reverse() : values.filter((x) => x > (alongS ? best.s1 : best.t1));
      for (const x of steps) {
        const next: FrameRect = alongS
          ? end === 'low' ? { ...best, s0: x } : { ...best, s1: x }
          : end === 'low' ? { ...best, t0: x } : { ...best, t1: x };
        if (fillOf(next) < WING_SETTINGS.minWingFill) break;
        best = next;
      }
    }
    return best;
  };

  const wings = candidates
    .map((r) => (fillOf(r) >= WING_SETTINGS.minWingFill ? grow(r) : r))
    .filter(
      (r) =>
        Math.min(r.s1 - r.s0, r.t1 - r.t0) >= WING_SETTINGS.minWingWidthM &&
        rectArea(r) >= WING_SETTINGS.minWingAreaM2 &&
        fillOf(r) >= WING_SETTINGS.minWingFill,
    )
    .map((r) => ({ r, area: areaIn(r) }));

  // 3. Choix glouton : à chaque fois l'aile qui couvre le plus de surface encore libre.
  const chosen: FrameRect[] = [];
  let covered = 0;
  /** Surface de l'emprise dans `r` mais hors des ailes déjà choisies (inclusion-exclusion, ≤ 2 ailes). */
  const fresh = (r: FrameRect, area: number): number => {
    if (chosen.length === 0) return area;
    const [a, b] = chosen;
    let overlap = areaIn(intersect(r, a!));
    if (b) overlap += areaIn(intersect(r, b)) - areaIn(intersect(intersect(r, a!), b));
    return area - overlap;
  };
  while (chosen.length < WING_SETTINGS.maxWings && covered < WING_SETTINGS.minCoverage * total) {
    let pick: { r: FrameRect; gain: number } | null = null;
    for (const { r, area } of wings) {
      if (chosen.includes(r)) continue;
      const gain = fresh(r, area);
      if (!pick || gain > pick.gain + 1e-9) pick = { r, gain };
    }
    if (!pick || pick.gain < WING_SETTINGS.minWingAreaM2 / 2) break;
    chosen.push(pick.r);
    covered += pick.gain;
  }
  if (chosen.length === 0 || covered < WING_SETTINGS.minCoverage * total) return null;
  return chosen.map((r) => frameRectToOriented(frame, r));
}
