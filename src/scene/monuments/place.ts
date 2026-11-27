/**
 * Pose d'un modèle de monument sur l'emprise réelle d'un bâtiment BD TOPO : position et
 * orientation tirées du rectangle orienté de surface minimale autour de l'emprise.
 *
 * Module pur : ni DOM ni WebGL.
 */
import type { FootprintPolygon } from '../../data/buildings';
import type { LocalPoint } from '../../geo/types';
import type { LocalPoint3 } from '../buildings/types';
import type { ModelPoint } from './lowpoly';

/** Rectangle orienté : centre, angle du grand côté (radians, depuis l'est, sens trigonométrique), dimensions (m). */
export interface OrientedBox {
  readonly center: LocalPoint;
  /** Direction du grand côté, dans [0, π). */
  readonly angle: number;
  /** Grand côté (m). */
  readonly length: number;
  /** Petit côté (m). */
  readonly width: number;
}

/** Pose d'un modèle : origine du repère du modèle et direction de son axe `x` dans le repère local. */
export interface Placement {
  readonly origin: LocalPoint;
  /** Direction de l'axe `x` du modèle (radians, depuis l'est, sens trigonométrique), dans ]−π, π]. */
  readonly angle: number;
}

function cross(o: LocalPoint, a: LocalPoint, b: LocalPoint): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Enveloppe convexe (chaîne monotone d'Andrew), sens trigonométrique, sans points alignés. */
export function convexHull(points: readonly LocalPoint[]): LocalPoint[] {
  const sorted = [...points].sort((p, q) => p.x - q.x || p.y - q.y);
  if (sorted.length < 3) return sorted;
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
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * Rectangle orienté de surface minimale qui contient les points : un de ses côtés porte
 * un côté de l'enveloppe convexe (on les essaie tous).
 */
export function orientedBox(points: readonly LocalPoint[]): OrientedBox {
  const hull = convexHull(points);
  if (hull.length === 0) throw new RangeError('Rectangle orienté : aucun point.');
  let best: OrientedBox | null = null;
  let bestArea = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    const box = alignedBox(hull, hull.length > 1 ? Math.atan2(b.y - a.y, b.x - a.x) : 0);
    if (box.length * box.width < bestArea - 1e-9) {
      bestArea = box.length * box.width;
      best = box;
    }
  }
  return best!;
}

/** Rectangle qui contient les points, un côté dans la direction `angle` (radians). */
export function alignedBox(points: readonly LocalPoint[], angle: number): OrientedBox {
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const p of points) {
    const u = p.x * ux + p.y * uy;
    const v = -p.x * uy + p.y * ux;
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  const cu = (minU + maxU) / 2;
  const cv = (minV + maxV) / 2;
  const du = maxU - minU;
  const dv = maxV - minV;
  // Le grand côté donne l'angle, ramené dans [0, π).
  const along = du >= dv ? angle : angle + Math.PI / 2;
  return {
    center: { x: cu * ux - cv * uy, y: cu * uy + cv * ux },
    angle: ((along % Math.PI) + Math.PI) % Math.PI,
    length: Math.max(du, dv),
    width: Math.min(du, dv),
  };
}

/** Écart angulaire (radians) sous lequel deux côtés sont jugés parallèles ou perpendiculaires. */
const WALL_ANGLE_TOLERANCE = (3 * Math.PI) / 180;

/**
 * Direction dominante des murs (radians, dans [0, π/2)) : celle qui rassemble la plus
 * grande longueur de côtés parallèles ou perpendiculaires (à 3° près), affinée par la
 * moyenne de ces côtés pondérée par leur longueur. `null` sans côté.
 *
 * Plus juste que le rectangle de surface minimale pour un édifice aux murs droits flanqués
 * de tours rondes et d'une abside : ce sont les grands murs qui donnent l'axe.
 */
export function dominantWallAngle(rings: readonly (readonly LocalPoint[])[]): number | null {
  const quarter = Math.PI / 2;
  const edges: { angle: number; length: number }[] = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length === 0) continue;
      const angle = ((Math.atan2(b.y - a.y, b.x - a.x) % quarter) + quarter) % quarter;
      edges.push({ angle, length });
    }
  }
  if (edges.length === 0) return null;
  // Écart entre deux directions modulo 90°.
  const gap = (a: number, b: number): number => {
    const d = Math.abs(a - b) % quarter;
    return Math.min(d, quarter - d);
  };
  let best = edges[0]!.angle;
  let bestScore = -Infinity;
  for (const candidate of edges) {
    let score = 0;
    for (const e of edges) if (gap(e.angle, candidate.angle) <= WALL_ANGLE_TOLERANCE) score += e.length;
    if (score > bestScore) {
      bestScore = score;
      best = candidate.angle;
    }
  }
  // Moyenne pondérée des écarts signés autour du meilleur candidat.
  let sum = 0;
  let weight = 0;
  for (const e of edges) {
    if (gap(e.angle, best) > WALL_ANGLE_TOLERANCE) continue;
    let d = e.angle - best;
    if (d > quarter / 2) d -= quarter;
    if (d < -quarter / 2) d += quarter;
    sum += d * e.length;
    weight += e.length;
  }
  return (((best + sum / weight) % quarter) + quarter) % quarter;
}

/**
 * Rectangle orienté de l'emprise (contours extérieurs de toutes les parties), orienté
 * selon la direction dominante des murs (`dominantWallAngle`).
 */
export function footprintBox(footprint: readonly FootprintPolygon[]): OrientedBox {
  const rings = footprint.map((polygon) => polygon.outer);
  const points = rings.flat();
  const angle = dominantWallAngle(rings);
  return angle === null ? orientedBox(points) : alignedBox(points, angle);
}

/** Direction (radians, depuis l'est, sens trigonométrique) d'un cap en degrés (depuis le nord, sens horaire). */
export function bearingToAngle(bearingDeg: number): number {
  return Math.PI / 2 - (bearingDeg * Math.PI) / 180;
}

/** Écart absolu entre deux directions (radians), dans [0, π]. */
export function angleGap(a: number, b: number): number {
  const d = Math.abs((((a - b) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
  return d;
}

/**
 * Pose d'un modèle sur un rectangle orienté : origine au centre du rectangle, axe `x` du
 * modèle le long du grand côté, dans celui des deux sens le plus proche du cap `bearingDeg`
 * (degrés depuis le nord, sens horaire : 90 = vers l'est). Le cap ne sert qu'à lever
 * l'ambiguïté de sens : l'orientation réelle vient de l'emprise.
 */
export function placementOn(box: OrientedBox, bearingDeg: number): Placement {
  const target = bearingToAngle(bearingDeg);
  const along = angleGap(box.angle, target) <= Math.PI / 2 ? box.angle : box.angle + Math.PI;
  // Ramené dans ]−π, π].
  const angle = along > Math.PI ? along - 2 * Math.PI : along;
  return { origin: box.center, angle };
}

/** Passe un point du repère du modèle au repère local ; `z` devient une altitude (`ground + z`). */
export function modelToLocal(placement: Placement, ground: number): (p: ModelPoint) => LocalPoint3 {
  const cos = Math.cos(placement.angle);
  const sin = Math.sin(placement.angle);
  const { x: ox, y: oy } = placement.origin;
  return (p) => ({ x: ox + p.x * cos - p.y * sin, y: oy + p.x * sin + p.y * cos, z: ground + p.z });
}
