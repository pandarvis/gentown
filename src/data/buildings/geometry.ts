/**
 * Géométrie des emprises : lecture des coordonnées GeoJSON Lambert-93, passage dans le
 * repère local, nettoyage des anneaux, test d'intersection avec la zone.
 *
 * Module pur, sans DOM ni three.js.
 */
import type { LocalFrame } from '../../geo/localFrame';
import type { LocalBBox, LocalPoint } from '../../geo/types';
import type { FootprintPolygon, Ring } from './types';

/** Deux points consécutifs plus proches que cela (m) sont fusionnés. */
const DUPLICATE_TOLERANCE_M = 1e-3;

/** Un anneau de surface inférieure (m²) est dégénéré et abandonné. */
const MIN_RING_AREA_M2 = 1e-3;

/** Points par côté pour suivre le contour de la zone (ses parallèles sont courbes). */
const ZONE_EDGE_SAMPLES = 16;

/** Aire signée d'un anneau (formule du lacet) : positive dans le sens trigonométrique. */
export function signedArea(ring: Ring): number {
  let twice = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    twice += p.x * q.y - q.x * p.y;
  }
  return twice / 2;
}

/** Surface au sol d'une emprise (m²) : contours extérieurs moins trous. */
export function footprintArea(footprint: readonly FootprintPolygon[]): number {
  let area = 0;
  for (const polygon of footprint) {
    area += Math.abs(signedArea(polygon.outer));
    for (const hole of polygon.holes) {
      area -= Math.abs(signedArea(hole));
    }
  }
  return area;
}

/** Rectangle englobant d'une liste de points. */
export function boundsOf(points: Iterable<LocalPoint>): LocalBBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { x, y } of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

/** Rectangle englobant d'une emprise (contours extérieurs). */
export function footprintBounds(footprint: readonly FootprintPolygon[]): LocalBBox {
  return boundsOf(footprint.flatMap((polygon) => polygon.outer));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Lit un anneau GeoJSON (positions `[x, y]` ou `[x, y, z]` en Lambert-93), le passe dans
 * le repère local et le nettoie : altitude des sommets ignorée (la BD TOPO y met l'altitude
 * du toit, ou -1000 si elle est inconnue), point de fermeture retiré, doublons consécutifs
 * fusionnés, orientation imposée (`counterClockwise`).
 * Renvoie `null` si l'anneau est illisible ou dégénéré (moins de 3 points, surface nulle).
 */
export function parseRing(raw: unknown, frame: LocalFrame, counterClockwise: boolean): Ring | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const points: LocalPoint[] = [];
  for (const position of raw) {
    if (!Array.isArray(position) || !isFiniteNumber(position[0]) || !isFiniteNumber(position[1])) {
      return null;
    }
    const point = frame.fromLambert93({ x: position[0], y: position[1] });
    const previous = points[points.length - 1];
    if (!previous || !samePoint(previous, point)) {
      points.push(point);
    }
  }
  while (points.length > 1 && samePoint(points[0]!, points[points.length - 1]!)) {
    points.pop();
  }
  if (points.length < 3) {
    return null;
  }
  const area = signedArea(points);
  if (Math.abs(area) < MIN_RING_AREA_M2) {
    return null;
  }
  return area > 0 === counterClockwise ? points : points.reverse();
}

function samePoint(a: LocalPoint, b: LocalPoint): boolean {
  return Math.abs(a.x - b.x) <= DUPLICATE_TOLERANCE_M && Math.abs(a.y - b.y) <= DUPLICATE_TOLERANCE_M;
}

/**
 * Lit un polygone GeoJSON (contour extérieur puis trous). Renvoie `null` si le contour
 * extérieur est inutilisable ; un trou inutilisable est simplement abandonné.
 */
function parsePolygon(raw: unknown, frame: LocalFrame): FootprintPolygon | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  const outer = parseRing(raw[0], frame, true);
  if (!outer) {
    return null;
  }
  const holes = raw
    .slice(1)
    .map((ring) => parseRing(ring, frame, false))
    .filter((ring): ring is Ring => ring !== null);
  return { outer, holes };
}

/**
 * Lit une géométrie GeoJSON `Polygon` ou `MultiPolygon` (Lambert-93) et l'aplatit en liste
 * de polygones locaux. Les parties illisibles sont abandonnées ; renvoie une liste vide si
 * rien n'est utilisable.
 */
export function parseFootprint(geometry: unknown, frame: LocalFrame): FootprintPolygon[] {
  if (typeof geometry !== 'object' || geometry === null) {
    return [];
  }
  const { type, coordinates } = geometry as { type?: unknown; coordinates?: unknown };
  if (!Array.isArray(coordinates)) {
    return [];
  }
  const rawPolygons = type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' ? coordinates : [];
  return rawPolygons
    .map((polygon) => parsePolygon(polygon, frame))
    .filter((polygon): polygon is FootprintPolygon => polygon !== null);
}

// --- Zone ----------------------------------------------------------------------------

/** Contour de la zone dans son repère local, côtés suivis point par point. */
export interface ZoneOutline {
  readonly ring: Ring;
  readonly bounds: LocalBBox;
}

/**
 * Contour de la zone du repère (`frame.bbox`) en coordonnées locales, dans le sens
 * trigonométrique. Une fois projetés, ses parallèles sont légèrement courbes : on les
 * suit avec `ZONE_EDGE_SAMPLES` points par côté.
 */
export function zoneOutline(frame: LocalFrame): ZoneOutline {
  const { west, south, east, north } = frame.bbox;
  const corners = [
    { lon: west, lat: south },
    { lon: east, lat: south },
    { lon: east, lat: north },
    { lon: west, lat: north },
  ];
  const ring: LocalPoint[] = [];
  corners.forEach((from, i) => {
    const to = corners[(i + 1) % corners.length]!;
    for (let s = 0; s < ZONE_EDGE_SAMPLES; s++) {
      const t = s / ZONE_EDGE_SAMPLES;
      ring.push(frame.fromLonLat({ lon: from.lon + (to.lon - from.lon) * t, lat: from.lat + (to.lat - from.lat) * t }));
    }
  });
  return { ring, bounds: boundsOf(ring) };
}

/** Vrai si le point est à l'intérieur de l'anneau (règle pair-impair). */
export function pointInRing(point: LocalPoint, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

function orientation(a: LocalPoint, b: LocalPoint, c: LocalPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** Vrai si les segments [a, b] et [c, d] se coupent ou se touchent. */
export function segmentsIntersect(a: LocalPoint, b: LocalPoint, c: LocalPoint, d: LocalPoint): boolean {
  const d1 = orientation(c, d, a);
  const d2 = orientation(c, d, b);
  const d3 = orientation(a, b, c);
  const d4 = orientation(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  return (
    (d1 === 0 && onSegment(c, d, a)) ||
    (d2 === 0 && onSegment(c, d, b)) ||
    (d3 === 0 && onSegment(a, b, c)) ||
    (d4 === 0 && onSegment(a, b, d))
  );
}

function onSegment(a: LocalPoint, b: LocalPoint, p: LocalPoint): boolean {
  return (
    Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y)
  );
}

function boundsOverlap(a: LocalBBox, b: LocalBBox): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
}

function ringsIntersect(a: Ring, b: Ring): boolean {
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i]!;
    const a2 = a[(i + 1) % a.length]!;
    for (let j = 0; j < b.length; j++) {
      if (segmentsIntersect(a1, a2, b[j]!, b[(j + 1) % b.length]!)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Vrai si l'emprise touche la zone, même en partie : un bâtiment à cheval sur la limite
 * est gardé entier, jamais découpé. Seuls les contours extérieurs comptent (une zone
 * entièrement logée dans une cour intérieure est un cas qu'on ignore).
 */
export function footprintIntersectsZone(
  footprint: readonly FootprintPolygon[],
  bounds: LocalBBox,
  zone: ZoneOutline,
): boolean {
  if (!boundsOverlap(bounds, zone.bounds)) {
    return false;
  }
  for (const { outer } of footprint) {
    // Cas courant : un sommet du bâtiment dans la zone.
    if (outer.some((point) => pointInRing(point, zone.ring))) {
      return true;
    }
    // Zone entièrement dans le bâtiment (très grande emprise, petite zone).
    if (pointInRing(zone.ring[0]!, outer)) {
      return true;
    }
    // Bâtiment qui traverse la zone sans y avoir de sommet.
    if (ringsIntersect(outer, zone.ring)) {
      return true;
    }
  }
  return false;
}
