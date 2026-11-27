/**
 * Le sol où marche le piéton : relief, tabliers des ponts, eau et murs des bâtiments.
 *
 * - **Altitude du sol** : le relief (`Heightmap.heightAt`, altitudes NGF = `y` de la
 *   scène) ; sur une surface d'eau, au moins le niveau de l'eau dessinée ; sur un pont, le
 *   dessus du tablier (droit d'un bout à l'autre, comme `addBridge` le construit).
 *   Sous un pont (sur un quai), le tablier est loin au-dessus des pieds : on reste en bas.
 * - **Interdit** : entrer dans un bâtiment (disque de `WALK.radius` contre son emprise),
 *   marcher dans l'eau hors d'un pont, sortir de la zone, franchir d'un pas une marche
 *   de plus de `maxStepUp` ou sauter de plus de `maxStepDown` (bord d'un tablier).
 * - **Glissement** : un pas bloqué est retenté en biais (±30°, ±60°, raccourci d'autant),
 *   pour longer un mur ou une berge au lieu de s'y coller.
 *
 * Module pur : ni DOM ni WebGL. Coordonnées du repère local (m, `x` est, `y` nord).
 */
import type { LocalBBox, LocalPoint } from '../../geo/types';
import { createPolygonIndex, discHitsPolygon, pointInPolygon, type PolygonIndex, type WalkPolygon } from './polygonIndex';
import { WALK } from './settings';

/** Le tablier d'un pont, tel que la vue piéton le parcourt. */
export interface WalkBridge {
  /** Axe du pont (repère local), du premier au dernier point de la chaîne OSM. */
  readonly axis: readonly LocalPoint[];
  /** Demi-largeur praticable du tablier (entre les parapets) (m). */
  readonly halfWidth: number;
  /** Altitude (scène) du dessus du tablier au premier et au dernier point de l'axe. */
  readonly deckEnds: readonly [number, number];
  readonly name?: string;
}

/** Une surface d'eau : interdite à pied, sauf sur un pont. */
export interface WalkWater {
  readonly polygon: WalkPolygon;
  /** Altitude (scène) de l'eau dessinée (m). */
  readonly level: number;
}

/** Ce qu'il faut pour marcher dans une ville (`city.userData.walk`, voir `src/scene/city/`). */
export interface WalkInputs {
  /** Emprise de la zone (repère local) : on n'en sort pas. */
  readonly bounds: LocalBBox;
  /** Relief (ou sol plat) : altitude au point local, `NaN` sans donnée. */
  readonly relief: { heightAt(x: number, y: number): number };
  /** Altitude prise là où le relief n'a pas de donnée (m). */
  readonly fallbackAltitude: number;
  /** Emprises des bâtiments. */
  readonly buildings: readonly WalkPolygon[];
  readonly water: readonly WalkWater[];
  readonly bridges: readonly WalkBridge[];
}

/** Réglages de la marche utilisés ici (par défaut ceux de `WALK`). */
export interface WalkRules {
  readonly radius: number;
  readonly maxStepUp: number;
  readonly maxStepDown: number;
  readonly maxSubstep: number;
  readonly boundsMargin: number;
}

/** Où l'on se tient : position et altitude des pieds (scène). */
export interface Footing {
  readonly point: LocalPoint;
  readonly altitude: number;
}

/** Sol sous un point. */
export interface GroundHit {
  /** Altitude des pieds (scène, m). */
  readonly altitude: number;
  /** `sol` : relief ; `eau` : surface d'eau ; `pont` : tablier. */
  readonly kind: 'sol' | 'eau' | 'pont';
  /** Le pont, si `kind` vaut `pont`. */
  readonly bridge?: WalkBridge;
}

export interface WalkSurface {
  readonly inputs: WalkInputs;
  /** Emprise où l'on peut marcher : la zone moins la marge. */
  readonly bounds: LocalBBox;
  /**
   * Sol sous `p`. Sans `near`, le plus haut (on se pose sur le tablier plutôt que dans
   * l'eau) ; avec `near` (altitude actuelle des pieds), le plus haut qu'on peut atteindre
   * d'un pas (on reste sur le quai sous un pont, ou sur le tablier au-dessus de l'eau).
   */
  groundAt(p: LocalPoint, near?: number): GroundHit;
  /** Vrai si l'on peut se tenir en `p` (hors des murs, de l'eau, dans la zone). */
  canStand(p: LocalPoint, near?: number): boolean;
  /** Déplace de `delta` (m) depuis `from`, en s'arrêtant (ou en glissant) contre les obstacles. */
  move(from: Footing, delta: LocalPoint): Footing & { readonly blocked: boolean };
  /** Endroit libre le plus proche de `p` (à `maxRadius` m au plus), ou `null`. */
  findStandingSpot(p: LocalPoint, maxRadius?: number): Footing | null;
}

/** Position le long de l'axe d'un pont : distance latérale et abscisse (m). */
export function projectOnAxis(
  p: LocalPoint,
  axis: readonly LocalPoint[],
): { distance: number; along: number; length: number; inside: boolean } | null {
  if (axis.length < 2) return null;
  let best = { distance: Infinity, along: 0, inside: false };
  let start = 0;
  for (let i = 0; i + 1 < axis.length; i++) {
    const a = axis[i]!;
    const b = axis[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-9) continue;
    const raw = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (length * length);
    const t = Math.min(1, Math.max(0, raw));
    const distance = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    // Au-delà des deux bouts de l'axe, on n'est plus sur le pont.
    const beyondStart = i === 0 && raw < 0;
    const beyondEnd = i + 2 === axis.length && raw > 1;
    if (distance < best.distance) best = { distance, along: start + t * length, inside: !beyondStart && !beyondEnd };
    start += length;
  }
  return Number.isFinite(best.distance) ? { ...best, length: start } : null;
}

/** Altitude du tablier en `p`, ou `null` si `p` n'est pas sur le tablier praticable. */
export function deckAltitudeAt(p: LocalPoint, bridge: WalkBridge): number | null {
  const projection = projectOnAxis(p, bridge.axis);
  if (!projection || !projection.inside || projection.distance > bridge.halfWidth) return null;
  const [start, end] = bridge.deckEnds;
  const t = projection.length > 0 ? projection.along / projection.length : 0;
  return start + (end - start) * t;
}

function axisPolygon(bridge: WalkBridge): WalkPolygon {
  // Le rectangle englobant de l'axe, élargi : assez pour l'index (seul son cadre compte).
  const w = bridge.halfWidth;
  const xs = bridge.axis.map((p) => p.x);
  const ys = bridge.axis.map((p) => p.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs) - w, Math.max(...xs) + w, Math.min(...ys) - w, Math.max(...ys) + w];
  return { outer: [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }], holes: [] };
}

function rotate(v: LocalPoint, angle: number, scale: number): LocalPoint {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: (v.x * c - v.y * s) * scale, y: (v.x * s + v.y * c) * scale };
}

/** Pas retentés quand le pas voulu est bloqué : en biais, raccourcis d'autant. */
const SLIDE_ANGLES = [Math.PI / 6, -Math.PI / 6, Math.PI / 3, -Math.PI / 3];

/** Prépare le sol de marche d'une ville. */
export function createWalkSurface(inputs: WalkInputs, rules: Partial<WalkRules> = {}): WalkSurface {
  const r: WalkRules = {
    radius: rules.radius ?? WALK.radius,
    maxStepUp: rules.maxStepUp ?? WALK.maxStepUp,
    maxStepDown: rules.maxStepDown ?? WALK.maxStepDown,
    maxSubstep: rules.maxSubstep ?? WALK.maxSubstep,
    boundsMargin: rules.boundsMargin ?? WALK.boundsMargin,
  };
  const zone = inputs.bounds;
  const margin = Math.min(r.boundsMargin, (zone.maxX - zone.minX) / 4, (zone.maxY - zone.minY) / 4);
  const bounds: LocalBBox = {
    minX: zone.minX + margin,
    minY: zone.minY + margin,
    maxX: zone.maxX - margin,
    maxY: zone.maxY - margin,
  };

  const buildings: PolygonIndex<null> = createPolygonIndex(inputs.buildings.map((polygon) => ({ polygon, value: null })));
  const water: PolygonIndex<WalkWater> = createPolygonIndex(inputs.water.map((w) => ({ polygon: w.polygon, value: w })), 25);
  const bridges: PolygonIndex<WalkBridge> = createPolygonIndex(
    inputs.bridges.filter((b) => b.axis.length >= 2).map((b) => ({ polygon: axisPolygon(b), value: b })),
    25,
  );

  const terrainAt = (p: LocalPoint): number => {
    const h = inputs.relief.heightAt(p.x, p.y);
    return Number.isFinite(h) ? h : inputs.fallbackAltitude;
  };

  const groundAt = (p: LocalPoint, near?: number): GroundHit => {
    let base: GroundHit = { altitude: terrainAt(p), kind: 'sol' };
    for (const { polygon, value } of water.near(p, 0)) {
      if (pointInPolygon(p, polygon)) {
        base = { altitude: Math.max(base.altitude, value.level), kind: 'eau' };
        break;
      }
    }
    const candidates: GroundHit[] = [base];
    for (const { value: bridge } of bridges.near(p, 0)) {
      const deck = deckAltitudeAt(p, bridge);
      if (deck !== null) candidates.push({ altitude: deck, kind: 'pont', bridge });
    }
    if (candidates.length === 1) return base;
    const reachable = near === undefined ? candidates : candidates.filter((c) => c.altitude <= near + r.maxStepUp);
    const pool = reachable.length > 0 ? reachable : candidates;
    return pool.reduce((best, c) => (reachable.length > 0 ? c.altitude > best.altitude : c.altitude < best.altitude) ? c : best);
  };

  const insideBounds = (p: LocalPoint): boolean =>
    p.x >= bounds.minX && p.x <= bounds.maxX && p.y >= bounds.minY && p.y <= bounds.maxY;

  const hitsBuilding = (p: LocalPoint): boolean => {
    for (const { polygon } of buildings.near(p, r.radius)) {
      if (discHitsPolygon(p, r.radius, polygon)) return true;
    }
    return false;
  };

  /** Sol où l'on peut se tenir en `p`, ou `null`. */
  const standing = (p: LocalPoint, near?: number): GroundHit | null => {
    if (!insideBounds(p) || hitsBuilding(p)) return null;
    const hit = groundAt(p, near);
    return hit.kind === 'eau' ? null : hit;
  };

  /** Un sous-pas : nouvelle position, ou `null` s'il est impossible. */
  const tryStep = (from: Footing, delta: LocalPoint): Footing | null => {
    const point = { x: from.point.x + delta.x, y: from.point.y + delta.y };
    const hit = standing(point, from.altitude);
    if (!hit) return null;
    const rise = hit.altitude - from.altitude;
    if (rise > r.maxStepUp || -rise > r.maxStepDown) return null;
    return { point, altitude: hit.altitude };
  };

  return {
    inputs,
    bounds,
    groundAt,
    canStand: (p, near) => standing(p, near) !== null,
    move(from, delta) {
      const length = Math.hypot(delta.x, delta.y);
      if (!(length > 0)) return { ...from, blocked: false };
      // Déjà coincé (posé dans un mur, dans l'eau…) : on laisse sortir, sans contrôle.
      if (!standing(from.point, from.altitude)) {
        const point = { x: from.point.x + delta.x, y: from.point.y + delta.y };
        const clamped = {
          x: Math.min(bounds.maxX, Math.max(bounds.minX, point.x)),
          y: Math.min(bounds.maxY, Math.max(bounds.minY, point.y)),
        };
        return { point: clamped, altitude: groundAt(clamped, from.altitude).altitude, blocked: false };
      }
      const count = Math.max(1, Math.ceil(length / r.maxSubstep));
      const step = { x: delta.x / count, y: delta.y / count };
      let current: Footing = from;
      let blocked = false;
      for (let i = 0; i < count; i++) {
        let next = tryStep(current, step);
        if (!next) {
          blocked = true;
          for (const angle of SLIDE_ANGLES) {
            next = tryStep(current, rotate(step, angle, Math.cos(angle)));
            if (next) break;
          }
        }
        if (!next) break;
        current = next;
      }
      return { ...current, blocked };
    },
    findStandingSpot(p, maxRadius = WALK.landingSearchRadius) {
      const at = (q: LocalPoint): Footing | null => {
        const hit = standing(q);
        return hit ? { point: q, altitude: hit.altitude } : null;
      };
      const start = {
        x: Math.min(bounds.maxX, Math.max(bounds.minX, p.x)),
        y: Math.min(bounds.maxY, Math.max(bounds.minY, p.y)),
      };
      const direct = at(start);
      if (direct) return direct;
      for (let radius = 1; radius <= maxRadius; radius += 1) {
        const count = Math.max(8, Math.ceil((2 * Math.PI * radius) / 1));
        for (let k = 0; k < count; k++) {
          const angle = (2 * Math.PI * k) / count;
          const found = at({ x: start.x + radius * Math.cos(angle), y: start.y + radius * Math.sin(angle) });
          if (found) return found;
        }
      }
      return null;
    },
  };
}
