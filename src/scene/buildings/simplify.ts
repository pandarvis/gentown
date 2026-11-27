/**
 * Simplification low poly des emprises : Douglas-Peucker sur chaque anneau, sans jamais
 * inverser ni auto-intersecter un anneau, ni faire se croiser contour et cours.
 *
 * Module pur, sans three.js.
 */
import { pointInRing, segmentsIntersect, signedArea } from '../../data/buildings/geometry';
import type { FootprintPolygon, Ring } from '../../data/buildings';
import type { LocalPoint } from '../../geo/types';

/**
 * Tolérances essayées l'une après l'autre, en fraction de la tolérance demandée, quand
 * la simplification donne un polygone invalide. En dernier recours, l'anneau d'origine.
 */
const TOLERANCE_STEPS: readonly number[] = [1, 0.5, 0.25];

/** Distance du point `p` au segment [a, b]. */
function distanceToSegment(p: LocalPoint, a: LocalPoint, b: LocalPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  let t = length2 > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Douglas-Peucker sur un anneau fermé (sans point de fermeture). Les deux points d'ancrage
 * sont des sommets de l'enveloppe convexe (le plus à l'ouest, puis le plus éloigné de
 * lui) ; s'ils sont à moins de `tolerance` du côté formé par leurs voisins gardés, ils
 * sont retirés à la fin. L'orientation est conservée.
 *
 * Le résultat peut être invalide (moins de 3 points, anneau croisé) : voir `simplifyPolygon`.
 */
export function simplifyRing(ring: Ring, tolerance: number): LocalPoint[] {
  const n = ring.length;
  if (!(tolerance > 0) || n <= 3) {
    return [...ring];
  }
  let start = 0;
  for (let i = 1; i < n; i++) {
    const p = ring[i]!;
    const s = ring[start]!;
    if (p.x < s.x || (p.x === s.x && p.y < s.y)) start = i;
  }
  // Anneau tourné pour commencer à l'ancre, refermé par une copie du premier point.
  const points: LocalPoint[] = [];
  for (let i = 0; i <= n; i++) points.push(ring[(start + i) % n]!);

  let far = 0;
  let farDistance = -1;
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(points[i]!.x - points[0]!.x, points[i]!.y - points[0]!.y);
    if (d > farDistance) {
      farDistance = d;
      far = i;
    }
  }

  const keep = new Uint8Array(n + 1);
  keep[0] = 1;
  keep[far] = 1;
  keep[n] = 1;
  const stack: [number, number][] = [
    [0, far],
    [far, n],
  ];
  while (stack.length > 0) {
    const [from, to] = stack.pop()!;
    let index = -1;
    let max = tolerance;
    for (let i = from + 1; i < to; i++) {
      const d = distanceToSegment(points[i]!, points[from]!, points[to]!);
      if (d > max) {
        max = d;
        index = i;
      }
    }
    if (index >= 0) {
      keep[index] = 1;
      stack.push([from, index], [index, to]);
    }
  }

  const result: LocalPoint[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) result.push(points[i]!);
  }
  // Les ancres sont toujours gardées par Douglas-Peucker. Si l'une n'est qu'un sommet
  // presque aligné avec ses voisins gardés, on la retire aussi.
  for (const anchor of [points[far]!, points[0]!]) {
    const i = result.indexOf(anchor);
    if (result.length <= 3 || i < 0) continue;
    const previous = result[(i + result.length - 1) % result.length]!;
    const next = result[(i + 1) % result.length]!;
    if (distanceToSegment(anchor, previous, next) <= tolerance) result.splice(i, 1);
  }
  return result;
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function ringBox(ring: Ring): Box {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const { x, y } of ring) {
    if (x < box.minX) box.minX = x;
    if (y < box.minY) box.minY = y;
    if (x > box.maxX) box.maxX = x;
    if (y > box.maxY) box.maxY = y;
  }
  return box;
}

function boxesOverlap(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
}

/** Vrai si l'anneau a au moins 3 points et qu'aucun de ses côtés non voisins ne se touchent. */
export function isSimpleRing(ring: Ring): boolean {
  const n = ring.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    // Côtés non voisins de [a, b] : j de i + 2 à n − 1, sauf le dernier quand i = 0.
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsIntersect(a, b, ring[j]!, ring[(j + 1) % n]!)) return false;
    }
  }
  // Deux sommets confondus (anneau pincé) ne sont pas vus par les côtés voisins.
  const seen = new Set<string>();
  for (const { x, y } of ring) {
    const key = `${x},${y}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

/** Vrai si un côté de `a` touche un côté de `b`. */
export function ringsTouch(a: Ring, b: Ring): boolean {
  if (!boxesOverlap(ringBox(a), ringBox(b))) return false;
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i]!;
    const a2 = a[(i + 1) % a.length]!;
    for (let j = 0; j < b.length; j++) {
      if (segmentsIntersect(a1, a2, b[j]!, b[(j + 1) % b.length]!)) return true;
    }
  }
  return false;
}

/**
 * Vrai si le polygone est valide : contour simple dans le sens trigonométrique, trous
 * simples dans le sens horaire, chacun à l'intérieur du contour, sans toucher le contour
 * ni un autre trou.
 */
export function isValidPolygon(polygon: FootprintPolygon): boolean {
  const { outer, holes } = polygon;
  if (!isSimpleRing(outer) || !(signedArea(outer) > 0)) return false;
  for (let h = 0; h < holes.length; h++) {
    const hole = holes[h]!;
    if (!isSimpleRing(hole) || !(signedArea(hole) < 0)) return false;
    if (!pointInRing(hole[0]!, outer) || ringsTouch(hole, outer)) return false;
    for (let k = h + 1; k < holes.length; k++) {
      if (ringsTouch(hole, holes[k]!)) return false;
    }
  }
  return true;
}

function dropSmallHoles(holes: readonly Ring[], minArea: number): Ring[] {
  return holes.filter((hole) => Math.abs(signedArea(hole)) >= minArea);
}

/**
 * Simplifie un polygone (contour et trous) avec Douglas-Peucker. Si le résultat n'est pas
 * valide (`isValidPolygon`), la tolérance est réduite, puis le polygone d'origine est gardé.
 * Les trous de moins de `minArea` m² sont bouchés. Renvoie `null` si le contour fait
 * moins de `minArea` m².
 */
export function simplifyPolygon(polygon: FootprintPolygon, tolerance: number, minArea: number): FootprintPolygon | null {
  let result: FootprintPolygon | null = null;
  if (tolerance > 0) {
    for (const step of TOLERANCE_STEPS) {
      const candidate: FootprintPolygon = {
        outer: simplifyRing(polygon.outer, tolerance * step),
        holes: dropSmallHoles(
          polygon.holes.map((hole) => simplifyRing(hole, tolerance * step)),
          minArea,
        ),
      };
      if (isValidPolygon(candidate)) {
        result = candidate;
        break;
      }
    }
  }
  result ??= { outer: [...polygon.outer], holes: dropSmallHoles(polygon.holes, minArea) };
  return Math.abs(signedArea(result.outer)) >= minArea ? result : null;
}

/** Simplifie toutes les parties d'une emprise ; les parties trop petites disparaissent. */
export function simplifyFootprint(
  footprint: readonly FootprintPolygon[],
  tolerance: number,
  minArea: number,
): FootprintPolygon[] {
  const result: FootprintPolygon[] = [];
  for (const polygon of footprint) {
    const simplified = simplifyPolygon(polygon, tolerance, minArea);
    if (simplified) result.push(simplified);
  }
  return result;
}
