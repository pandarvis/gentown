/**
 * Géométrie plane pour les données OSM, dans le repère local (mètres) : aires,
 * appartenance d'un point, découpe des lignes et des surfaces à un rectangle.
 *
 * Module pur, sans dépendance.
 *
 * ## Découpe des surfaces
 *
 * Les surfaces OSM (le Tarn, un bois) dépassent souvent largement la zone. La découpe
 * suit l'algorithme de Weiler-Atherton, simplifié pour une fenêtre rectangulaire :
 *
 * 1. Les anneaux sont orientés : extérieurs dans le sens trigonométrique, trous dans le
 *    sens horaire. La matière est donc toujours à gauche du sens de parcours.
 * 2. Chaque anneau qui traverse le bord est coupé en « chaînes » : les morceaux à
 *    l'intérieur du rectangle, qui entrent et sortent par le bord.
 * 3. On relie chaque sortie à l'entrée suivante en longeant le bord du rectangle dans
 *    le sens trigonométrique (matière à gauche), en ajoutant les coins rencontrés.
 *    Les chaînes des trous se relient comme les autres : un îlot coupé par la limite
 *    devient une encoche dans la rivière.
 * 4. Les anneaux entièrement dedans sont gardés tels quels ; si aucun anneau ne touche
 *    le bord et que la surface couvre le rectangle, le rectangle entier est la surface.
 * 5. Chaque trou entièrement dedans est rattaché au plus petit extérieur qui le contient.
 *
 * Contrairement à Sutherland-Hodgman, le résultat n'a jamais d'arête de largeur nulle
 * le long du bord, et une surface coupée en deux donne bien deux polygones.
 */
import type { LocalBBox, LocalPoint } from '../../geo/types';
import type { LocalPolygon } from './types';

/** Tolérance de position (m) : en dessous, deux points sont confondus. */
const EPS = 1e-6;

/** Aire signée d'un anneau ouvert (m²) : positive dans le sens trigonométrique. */
export function signedArea(ring: readonly LocalPoint[]): number {
  let twice = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % n]!;
    twice += p.x * q.y - q.x * p.y;
  }
  return twice / 2;
}

/** Aire d'un polygone à trous (m²). */
export function polygonArea(polygon: LocalPolygon): number {
  return polygon.holes.reduce((area, hole) => area - Math.abs(signedArea(hole)), Math.abs(signedArea(polygon.outer)));
}

/** Vrai si `p` est strictement dans l'anneau (règle pair-impair ; le bord est indéterminé). */
export function pointInRing(p: LocalPoint, ring: readonly LocalPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Anneau orienté dans le sens demandé (copie si besoin). */
export function orientRing(ring: readonly LocalPoint[], counterClockwise: boolean): LocalPoint[] {
  const ccw = signedArea(ring) > 0;
  return ccw === counterClockwise ? [...ring] : [...ring].reverse();
}

function samePoint(a: LocalPoint, b: LocalPoint): boolean {
  return Math.abs(a.x - b.x) <= EPS && Math.abs(a.y - b.y) <= EPS;
}

/** Retire les points répétés consécutifs (et, si `closed`, le dernier égal au premier). */
export function dedupe(points: readonly LocalPoint[], closed: boolean): LocalPoint[] {
  const out: LocalPoint[] = [];
  for (const p of points) {
    if (out.length === 0 || !samePoint(out[out.length - 1]!, p)) {
      out.push(p);
    }
  }
  if (closed) {
    while (out.length > 1 && samePoint(out[0]!, out[out.length - 1]!)) {
      out.pop();
    }
  }
  return out;
}

/**
 * Découpe de Liang-Barsky : portion `[t0, t1]` du segment `a → b` dans le rectangle,
 * ou `null` s'il est entièrement dehors.
 */
function clipSegment(a: LocalPoint, b: LocalPoint, r: LocalBBox): [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - r.minX, r.maxX - a.x, a.y - r.minY, r.maxY - a.y];
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 4; i++) {
    const pi = p[i]!;
    const qi = q[i]!;
    if (pi === 0) {
      if (qi < 0) {
        return null;
      }
    } else {
      const t = qi / pi;
      if (pi < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  return [t0, t1];
}

/** Point du segment à `t`, ramené dans le rectangle (corrige les erreurs d'arrondi). */
function pointAt(a: LocalPoint, b: LocalPoint, t: number, r: LocalBBox): LocalPoint {
  if (t === 0) return clampPoint(a, r);
  if (t === 1) return clampPoint(b, r);
  return clampPoint({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, r);
}

function clampPoint(p: LocalPoint, r: LocalBBox): LocalPoint {
  const x = Math.min(r.maxX, Math.max(r.minX, p.x));
  const y = Math.min(r.maxY, Math.max(r.minY, p.y));
  return x === p.x && y === p.y ? p : { x, y };
}

/**
 * Découpe une ligne au rectangle. Renvoie les morceaux intérieurs (au moins deux points
 * distincts chacun), dans le sens de la ligne : une route qui sort puis rentre en donne deux.
 */
export function clipPolyline(points: readonly LocalPoint[], rect: LocalBBox): LocalPoint[][] {
  const pieces: LocalPoint[][] = [];
  let current: LocalPoint[] | null = null;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const seg = clipSegment(a, b, rect);
    if (seg === null) {
      if (current !== null) pieces.push(current);
      current = null;
      continue;
    }
    const [t0, t1] = seg;
    if (t0 > 0 || current === null) {
      if (current !== null) pieces.push(current);
      current = [pointAt(a, b, t0, rect)];
    }
    current.push(pointAt(a, b, t1, rect));
    if (t1 < 1) {
      pieces.push(current);
      current = null;
    }
  }
  if (current !== null) pieces.push(current);
  return pieces.map((piece) => dedupe(piece, false)).filter((piece) => piece.length >= 2);
}

/** Morceau d'anneau à l'intérieur du rectangle, de son entrée à sa sortie par le bord. */
interface Chain {
  readonly points: LocalPoint[];
  /** Abscisse curviligne de l'entrée et de la sortie sur le bord (voir `perimeterPosition`). */
  readonly sIn: number;
  readonly sOut: number;
}

/**
 * Position d'un point du bord, parcouru dans le sens trigonométrique depuis le coin
 * sud-ouest : bas (0 → w), droite (w → w + h), haut, gauche (→ 2w + 2h).
 * Le point est d'abord posé exactement sur le côté le plus proche.
 */
function perimeterPosition(p: LocalPoint, r: LocalBBox): { s: number; point: LocalPoint } {
  const w = r.maxX - r.minX;
  const h = r.maxY - r.minY;
  const dBottom = Math.abs(p.y - r.minY);
  const dRight = Math.abs(p.x - r.maxX);
  const dTop = Math.abs(p.y - r.maxY);
  const dLeft = Math.abs(p.x - r.minX);
  const d = Math.min(dBottom, dRight, dTop, dLeft);
  if (d === dBottom) {
    const point = { x: p.x, y: r.minY };
    return { s: p.x - r.minX, point };
  }
  if (d === dRight) {
    return { s: w + (p.y - r.minY), point: { x: r.maxX, y: p.y } };
  }
  if (d === dTop) {
    return { s: w + h + (r.maxX - p.x), point: { x: p.x, y: r.maxY } };
  }
  const s = 2 * w + h + (r.maxY - p.y);
  return { s: s >= 2 * (w + h) ? 0 : s, point: { x: r.minX, y: p.y } };
}

/**
 * Coupe un anneau (ouvert) en chaînes intérieures. Renvoie `'inside'` s'il est
 * entièrement dans le rectangle, `'outside'` s'il ne le touche pas.
 */
function ringChains(ring: readonly LocalPoint[], r: LocalBBox): Chain[] | 'inside' | 'outside' {
  const n = ring.length;
  const pieces: LocalPoint[][] = [];
  let current: LocalPoint[] | null = null;
  let firstStartsAtVertex0 = false;
  let allInside = true;
  let touched = false;

  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const seg = clipSegment(a, b, r);
    if (seg === null) {
      allInside = false;
      if (current !== null) pieces.push(current);
      current = null;
      continue;
    }
    touched = true;
    const [t0, t1] = seg;
    if (t0 > 0) {
      allInside = false;
      if (current !== null) pieces.push(current);
      current = [pointAt(a, b, t0, r)];
    } else if (current === null) {
      if (i === 0) firstStartsAtVertex0 = true;
      current = [pointAt(a, b, 0, r)];
    }
    current.push(pointAt(a, b, t1, r));
    if (t1 < 1) {
      allInside = false;
      pieces.push(current);
      current = null;
    }
  }

  if (allInside) return 'inside';
  if (!touched) return 'outside';
  if (current !== null) {
    if (firstStartsAtVertex0 && pieces.length > 0) {
      // La chaîne qui passe par le sommet 0 a été commencée au début de la boucle.
      pieces[0] = [...current, ...pieces[0]!];
    } else {
      pieces.push(current);
    }
  }

  const chains: Chain[] = [];
  for (const raw of pieces) {
    const points = dedupe(raw, false);
    if (points.length < 2) continue; // simple contact en un point
    const entry = perimeterPosition(points[0]!, r);
    const exit = perimeterPosition(points[points.length - 1]!, r);
    points[0] = entry.point;
    points[points.length - 1] = exit.point;
    chains.push({ points, sIn: entry.s, sOut: exit.s });
  }
  return chains;
}

/** Ensemble d'anneaux orientés (extérieurs trigonométriques, trous horaires). */
export type OrientedRings = readonly (readonly LocalPoint[])[];

/**
 * Découpe une surface (anneaux déjà orientés, en nombre quelconque, éventuellement
 * imbriqués : îlot dans un trou) au rectangle. Renvoie des polygones à trous, sans
 * morceau d'aire négligeable (< `minArea` m²).
 */
export function clipPolygon(rings: OrientedRings, rect: LocalBBox, minArea = 0.01): LocalPolygon[] {
  const outers: LocalPoint[][] = [];
  const holes: LocalPoint[][] = [];
  const chains: Chain[] = [];

  for (const ring of rings) {
    const clean = dedupe(ring, true);
    if (clean.length < 3) continue;
    const result = ringChains(clean, rect);
    if (result === 'inside') {
      (signedArea(clean) > 0 ? outers : holes).push(clean);
    } else if (result !== 'outside') {
      chains.push(...result);
    }
  }

  const corner: LocalPoint = { x: rect.minX, y: rect.minY };
  if (chains.length > 0) {
    outers.push(...linkChains(chains, rect));
  } else if (rings.filter((ring) => pointInRing(corner, ring)).length % 2 === 1) {
    // Aucun anneau ne coupe le bord et la surface contient un coin : elle couvre tout.
    outers.push([
      corner,
      { x: rect.maxX, y: rect.minY },
      { x: rect.maxX, y: rect.maxY },
      { x: rect.minX, y: rect.maxY },
    ]);
  }

  const polygons = outers
    .filter((outer) => Math.abs(signedArea(outer)) >= minArea)
    .map((outer) => ({ outer, holes: [] as LocalPoint[][], area: Math.abs(signedArea(outer)) }));
  for (const hole of holes) {
    if (Math.abs(signedArea(hole)) < minArea) continue;
    let best: (typeof polygons)[number] | undefined;
    for (const candidate of polygons) {
      if ((best === undefined || candidate.area < best.area) && ringInside(hole, candidate.outer)) {
        best = candidate;
      }
    }
    best?.holes.push(hole);
  }
  return polygons.map(({ outer, holes: h }) => ({ outer, holes: h }));
}

/** Vrai si l'anneau `inner` est dans `outer` (premier sommet qui n'est pas sur `outer`). */
export function ringInside(inner: readonly LocalPoint[], outer: readonly LocalPoint[]): boolean {
  for (const p of inner) {
    if (!outer.some((q) => samePoint(p, q))) {
      return pointInRing(p, outer);
    }
  }
  return false;
}

/** Relie les chaînes en anneaux fermés en longeant le bord dans le sens trigonométrique. */
function linkChains(chains: readonly Chain[], r: LocalBBox): LocalPoint[][] {
  const w = r.maxX - r.minX;
  const h = r.maxY - r.minY;
  const perimeter = 2 * (w + h);
  const corners = [
    { s: 0, p: { x: r.minX, y: r.minY } },
    { s: w, p: { x: r.maxX, y: r.minY } },
    { s: w + h, p: { x: r.maxX, y: r.maxY } },
    { s: 2 * w + h, p: { x: r.minX, y: r.maxY } },
  ];
  const forward = (from: number, to: number): number => {
    const d = (to - from) % perimeter;
    return d < 0 ? d + perimeter : d;
  };

  const used = new Array<boolean>(chains.length).fill(false);
  const rings: LocalPoint[][] = [];
  for (let start = 0; start < chains.length; start++) {
    if (used[start]) continue;
    const ring: LocalPoint[] = [];
    let cur = start;
    for (let guard = 0; guard <= chains.length; guard++) {
      used[cur] = true;
      const chain = chains[cur]!;
      ring.push(...chain.points);
      // Entrée suivante en longeant le bord depuis la sortie.
      let next = start;
      let best = forward(chain.sOut, chains[start]!.sIn);
      chains.forEach((candidate, j) => {
        if (used[j]) return;
        const d = forward(chain.sOut, candidate.sIn);
        if (d < best) {
          best = d;
          next = j;
        }
      });
      corners
        .map((c) => ({ ...c, d: forward(chain.sOut, c.s) }))
        .filter((c) => c.d > 0 && c.d < best)
        .sort((a, b) => a.d - b.d)
        .forEach((c) => ring.push(c.p));
      if (next === start) break;
      cur = next;
    }
    const closed = dedupe(ring, true);
    if (closed.length >= 3) rings.push(closed);
  }
  return rings;
}
