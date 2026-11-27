/**
 * Terrain creusé sous les surfaces d'eau.
 *
 * Le relief RGE ALTI n'est pas plat sur une rivière : bruit de quelques décimètres,
 * seuils et chaussées (sur le Tarn à Albi, une chaussée en diagonale monte de 1 à 3 m
 * au-dessus du fond voisin), piles de pont, et contour OSM qui déborde sur la pente des
 * berges. Le plan d'eau, plat, est donc traversé par le terrain si l'on ne fait rien.
 *
 * Règle : **aucun point du terrain situé dans une surface d'eau n'est au-dessus de
 * `level − depth`** (`level` : altitude du plan d'eau, `depth` : `TERRAIN_WATER_DEPTH_M`).
 * Hors des surfaces, le relief n'est pas modifié.
 *
 * 1. Avant la triangulation, chaque nœud de la grille fine situé dans la surface descend à
 *    `level − depth` s'il est plus haut (un fond plus bas est gardé tel quel).
 * 2. Les nœuds proches du contour sont marqués : la triangulation y descend jusqu'au pas
 *    fin (5 m par défaut), pour que la berge suive le contour de l'eau.
 * 3. Après la triangulation, chaque triangle coupé par un contour est **découpé le long du
 *    contour** (par les droites des arêtes du contour qui le traversent) : des sommets sont
 *    posés sur le contour, à `level − depth` au plus ; les morceaux dans l'eau sont creusés,
 *    les morceaux hors de l'eau gardent le relief et montent du bord de l'eau à la berge.
 *    Les sommets posés sur un côté de triangle sont calculés de la même façon des deux
 *    côtés (même contour, mêmes extrémités) : pas de fissure entre triangles voisins.
 */
import type { LocalPoint } from '../../geo/types';

/** Surface d'eau sous laquelle creuser le terrain. */
export interface TerrainWaterSurface {
  /** Contour (et trous : îles) de la surface, tel qu'il est dessiné, en mètres locaux. */
  readonly polygon: { readonly outer: readonly LocalPoint[]; readonly holes: readonly (readonly LocalPoint[])[] };
  /**
   * Altitude du plan d'eau (m, même unité que le relief, avant exagération verticale),
   * sans la surélévation d'affichage de l'eau.
   */
  readonly level: number;
}

/**
 * Marge entre le plan d'eau et le terrain creusé dessous (m) : le terrain passe au moins
 * 0,5 m sous le plan d'eau, donc 0,7 m sous la surface dessinée (surélevée de 0,2 m,
 * `DEFAULT_GROUND_OFFSETS.eau`). Assez pour qu'il ne scintille pas à travers l'eau de loin,
 * assez peu pour que la berge parte du bord de l'eau.
 */
export const TERRAIN_WATER_DEPTH_M = 0.5;

/** Position des nœuds de la grille fine : colonnes d'ouest en est, lignes du nord au sud. */
export interface FineGridLayout {
  readonly xs: Float64Array;
  readonly ys: Float64Array;
}

type Ring = readonly LocalPoint[];

function ringsOf(surface: TerrainWaterSurface): Ring[] {
  return [surface.polygon.outer, ...surface.polygon.holes].filter((r) => r.length >= 3);
}

/** Position fractionnaire (colonne, ligne) d'un point local dans la grille fine. */
function gridCoordinates(layout: FineGridLayout): (p: LocalPoint) => { u: number; v: number } {
  const { xs, ys } = layout;
  const x0 = xs[0]!;
  const y0 = ys[0]!;
  const dx = (xs[xs.length - 1]! - x0) / Math.max(1, xs.length - 1);
  const dy = (y0 - ys[ys.length - 1]!) / Math.max(1, ys.length - 1);
  return (p) => ({ u: (p.x - x0) / dx, v: (y0 - p.y) / dy });
}

/** Arête d'un contour d'eau, avec le plancher de sa surface (`level − depth`). */
interface ContourEdge {
  readonly a: LocalPoint;
  readonly b: LocalPoint;
  readonly floor: number;
}

function contourEdges(surfaces: readonly TerrainWaterSurface[], depth: number): ContourEdge[] {
  const edges: ContourEdge[] = [];
  for (const surface of surfaces) {
    const floor = surface.level - depth;
    for (const ring of ringsOf(surface)) {
      for (let i = 0, n = ring.length; i < n; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % n]!;
        if (a.x !== b.x || a.y !== b.y) edges.push({ a, b, floor });
      }
    }
  }
  return edges;
}

/** Parcourt chaque arête, échantillonnée tous les `spacing` pas de grille au plus. */
function walkEdges(
  edges: readonly ContourEdge[],
  toGrid: (p: LocalPoint) => { u: number; v: number },
  spacing: number,
  visit: (u: number, v: number, edge: ContourEdge) => void,
): void {
  for (const edge of edges) {
    const pa = toGrid(edge.a);
    const pb = toGrid(edge.b);
    const count = Math.max(1, Math.ceil(Math.hypot(pb.u - pa.u, pb.v - pa.v) / spacing));
    for (let k = 0; k <= count; k++) {
      const t = k / count;
      visit(pa.u + (pb.u - pa.u) * t, pa.v + (pb.v - pa.v) * t, edge);
    }
  }
}

/**
 * 1. Descend à `level − depth` les nœuds de la grille fine situés dans chaque surface
 * (balayage ligne par ligne, règle pair-impair : les îles restent intactes).
 */
export function carveInsideNodes(
  heights: Float32Array,
  layout: FineGridLayout,
  surfaces: readonly TerrainWaterSurface[],
  depth: number,
): void {
  const { xs, ys } = layout;
  const columns = xs.length;
  const x0 = xs[0]!;
  const dx = (xs[columns - 1]! - x0) / Math.max(1, columns - 1);
  for (const surface of surfaces) {
    const rings = ringsOf(surface);
    if (rings.length === 0) continue;
    const floor = surface.level - depth;
    for (let r = 0; r < ys.length; r++) {
      const y = ys[r]!;
      const crossings: number[] = [];
      for (const ring of rings) {
        for (let i = 0, n = ring.length; i < n; i++) {
          const a = ring[i]!;
          const b = ring[(i + 1) % n]!;
          if (a.y > y !== b.y > y) crossings.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
        }
      }
      crossings.sort((p, q) => p - q);
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((crossings[k]! - x0) / dx));
        const c1 = Math.min(columns - 1, Math.floor((crossings[k + 1]! - x0) / dx));
        for (let c = c0; c <= c1; c++) {
          const node = r * columns + c;
          if (heights[node]! > floor) heights[node] = floor;
        }
      }
    }
  }
}

/** Distance (en pas fins) en deçà de laquelle un nœud proche du contour est marqué. */
const CONTOUR_BAND = 1.25;

/**
 * 2. Nœuds de la grille fine à moins de `CONTOUR_BAND` pas d'un contour d'eau : la
 * triangulation est forcée jusqu'au pas fin autour d'eux (voir `triangulateGrid`).
 * Tout triangle coupé par un contour a le milieu d'une de ses descendantes à moins d'un
 * pas fin du contour : il est donc coupé jusqu'au pas fin.
 */
export function contourNodes(layout: FineGridLayout, surfaces: readonly TerrainWaterSurface[]): Uint8Array {
  const columns = layout.xs.length;
  const rows = layout.ys.length;
  const mask = new Uint8Array(columns * rows);
  // Échantillons tous les 0,5 pas : chaque point du contour est à 0,25 pas d'un échantillon,
  // donc un nœud à moins d'un pas du contour est à moins de 1,25 pas d'un échantillon.
  walkEdges(contourEdges(surfaces, 0), gridCoordinates(layout), 0.5, (u, v) => {
    const c0 = Math.max(0, Math.ceil(u - CONTOUR_BAND));
    const c1 = Math.min(columns - 1, Math.floor(u + CONTOUR_BAND));
    const r0 = Math.max(0, Math.ceil(v - CONTOUR_BAND));
    const r1 = Math.min(rows - 1, Math.floor(v + CONTOUR_BAND));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) mask[r * columns + c] = 1;
  });
  return mask;
}

const cross = (o: LocalPoint, a: LocalPoint, b: LocalPoint): number =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

function pointInTriangle(p: LocalPoint, a: LocalPoint, b: LocalPoint, c: LocalPoint): boolean {
  const d1 = cross(a, b, p);
  const d2 = cross(b, c, p);
  const d3 = cross(c, a, p);
  const negative = d1 < 0 || d2 < 0 || d3 < 0;
  const positive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(negative && positive);
}

function onSegment(p: LocalPoint, a: LocalPoint, b: LocalPoint): boolean {
  return (
    Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y)
  );
}

/** Vrai si les segments [p, q] et [r, s] se touchent (extrémités comprises). */
function segmentsTouch(p: LocalPoint, q: LocalPoint, r: LocalPoint, s: LocalPoint): boolean {
  const d1 = cross(r, s, p);
  const d2 = cross(r, s, q);
  const d3 = cross(p, q, r);
  const d4 = cross(p, q, s);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return (
    (d1 === 0 && onSegment(p, r, s)) ||
    (d2 === 0 && onSegment(q, r, s)) ||
    (d3 === 0 && onSegment(r, p, q)) ||
    (d4 === 0 && onSegment(s, p, q))
  );
}

/** Vrai si le segment [a, b] touche le triangle (plein) t. */
export function segmentTouchesTriangle(
  a: LocalPoint,
  b: LocalPoint,
  t: readonly [LocalPoint, LocalPoint, LocalPoint],
): boolean {
  const [p, q, r] = t;
  return (
    pointInTriangle(a, p, q, r) ||
    pointInTriangle(b, p, q, r) ||
    segmentsTouch(a, b, p, q) ||
    segmentsTouch(a, b, q, r) ||
    segmentsTouch(a, b, r, p)
  );
}

/** Règle pair-impair sur tous les anneaux (trous compris). */
function insideRings(p: LocalPoint, rings: readonly Ring[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]!;
      const b = ring[j]!;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  }
  return inside;
}

/** Sommet d'un morceau de triangle découpé. */
interface PieceVertex {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  /** Nœud de la grille fine, pour un sommet du triangle d'origine. */
  readonly node?: number;
  /** Côté du triangle d'origine (nœuds `a` < `b`) et position `t` de `a` vers `b`. */
  readonly side?: { readonly a: number; readonly b: number; readonly t: number };
  /** Plancher le plus bas des morceaux « dans l'eau » qui l'utilisent. */
  floor: number;
}

/** Côtés du triangle d'origine sur lesquels est un sommet (clé `a,b`, a < b). */
function sidesOf(v: PieceVertex, corners: readonly number[]): string[] {
  if (v.side) return [`${v.side.a},${v.side.b}`];
  if (v.node === undefined) return [];
  return corners.filter((n) => n !== v.node).map((n) => (n < v.node! ? `${n},${v.node}` : `${v.node},${n}`));
}

/** Triangle de la grille fine découpé le long des contours : ses morceaux convexes. */
interface SplitTriangle {
  readonly corners: readonly [number, number, number];
  readonly edges: readonly ContourEdge[];
  readonly pieces: PieceVertex[][];
}

/** Résultat de `carveContourTriangles`. */
export interface CarvedTriangles {
  /** Triangles gardés tels quels (indices des nœuds, trois par triangle). */
  readonly triangles: Uint32Array;
  /** Triangles des morceaux découpés : `x, y, altitude` de chaque sommet, trois sommets par triangle. */
  readonly pieces: Float64Array;
  /** Nombre de triangles d'origine découpés. */
  readonly splitCount: number;
}

/**
 * 3. Découpe le long des contours d'eau chaque triangle qu'ils traversent (voir l'en-tête).
 * Les arêtes des contours sont rangées par cellule de la grille fine : seuls les triangles
 * des cellules traversées sont testés. `heights` est modifié : les nœuds posés sur un
 * contour descendent à `level − depth` (ils servent aux morceaux dans l'eau).
 *
 * @param triangles indices des nœuds de la grille fine, trois par triangle (`triangulateGrid`).
 */
export function carveContourTriangles(
  heights: Float32Array,
  layout: FineGridLayout,
  triangles: Uint32Array,
  surfaces: readonly TerrainWaterSurface[],
  depth: number,
): CarvedTriangles {
  const { xs, ys } = layout;
  const columns = xs.length;
  const cellsX = columns - 1;
  const cellsY = ys.length - 1;
  const all = contourEdges(surfaces, depth);
  const regions = surfaces
    .map((s) => ({ rings: ringsOf(s), floor: s.level - depth }))
    .filter((r) => r.rings.length > 0)
    .map((r) => {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of r.rings[0]!) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
      return { ...r, minX, minY, maxX, maxY };
    });

  // Arêtes par cellule (cellule de l'échantillon et ses huit voisines : par excès).
  const buckets = new Map<number, ContourEdge[]>();
  walkEdges(all, gridCoordinates(layout), 0.5, (u, v, edge) => {
    const cu = Math.floor(u);
    const cv = Math.floor(v);
    for (let j = cv - 1; j <= cv + 1; j++) {
      if (j < 0 || j >= cellsY) continue;
      for (let i = cu - 1; i <= cu + 1; i++) {
        if (i < 0 || i >= cellsX) continue;
        const key = j * cellsX + i;
        const list = buckets.get(key);
        if (!list) buckets.set(key, [edge]);
        else if (list[list.length - 1] !== edge) list.push(edge);
      }
    }
  });

  const point = (node: number): LocalPoint => {
    const c = node % columns;
    return { x: xs[c]!, y: ys[(node - c) / columns]! };
  };

  let nextId = 0;
  const kept: number[] = [];
  const splits: SplitTriangle[] = [];
  for (let k = 0; k < triangles.length; k += 3) {
    const corners = [triangles[k]!, triangles[k + 1]!, triangles[k + 2]!] as const;
    const edges = crossingEdges(corners, columns, cellsX, cellsY, buckets, point);
    if (edges.length === 0) {
      kept.push(...corners);
      continue;
    }
    const vertices = corners.map((node) => ({ id: nextId++, ...point(node), node, floor: Infinity }));
    let pieces: PieceVertex[][] = [vertices];
    for (const edge of edges) {
      const cache = new Map<string, PieceVertex>();
      pieces = pieces.flatMap((piece) =>
        splitPiece(piece, edge, corners, point, cache, () => nextId++),
      );
    }
    splits.push({ corners, edges, pieces });
  }

  // Morceaux dans l'eau : leurs sommets reçoivent le plancher de la surface ; un nœud
  // (sommet d'origine posé sur le contour) descend partout, pour tous ses triangles.
  for (const split of splits) {
    for (const piece of split.pieces) {
      const floor = floorAt(centroid(piece), regions);
      if (floor === null) continue;
      for (const v of piece) {
        v.floor = Math.min(v.floor, floor);
        if (v.node !== undefined && heights[v.node]! > floor) heights[v.node] = floor;
      }
    }
  }

  const out: number[] = [];
  for (const split of splits) {
    const [n0, n1, n2] = split.corners;
    const p0 = point(n0);
    const p1 = point(n1);
    const p2 = point(n2);
    const area = cross(p0, p1, p2);
    const heightOf = (v: PieceVertex): number => {
      let h: number;
      if (v.node !== undefined) h = heights[v.node]!;
      else if (v.side) h = sideProfile(v.side.a, v.side.b, v.side.t, split.edges, heights, point);
      else {
        // Point intérieur au triangle : interpolation plane (barycentrique).
        const w0 = cross(v, p1, p2) / area;
        const w1 = cross(p0, v, p2) / area;
        h = w0 * heights[n0]! + w1 * heights[n1]! + (1 - w0 - w1) * heights[n2]!;
      }
      return Math.min(h, v.floor);
    };
    for (const piece of split.pieces) {
      const hs = piece.map(heightOf);
      for (let i = 1; i + 1 < piece.length; i++) {
        const a = piece[0]!;
        const b = piece[i]!;
        const c = piece[i + 1]!;
        const s = cross(a, b, c);
        if (Math.abs(s) < 1e-9) continue;
        const [q, r, hq, hr] = s > 0 ? [b, c, hs[i]!, hs[i + 1]!] : [c, b, hs[i + 1]!, hs[i]!];
        out.push(a.x, a.y, hs[0]!, q.x, q.y, hq, r.x, r.y, hr);
      }
    }
  }
  return { triangles: Uint32Array.from(kept), pieces: Float64Array.from(out), splitCount: splits.length };
}

/** Arêtes de contour qui touchent le triangle (recherche dans les cellules de son emprise). */
function crossingEdges(
  corners: readonly [number, number, number],
  columns: number,
  cellsX: number,
  cellsY: number,
  buckets: ReadonlyMap<number, ContourEdge[]>,
  point: (node: number) => LocalPoint,
): ContourEdge[] {
  const cs = corners.map((n) => n % columns);
  const rs = corners.map((n) => Math.floor(n / columns));
  const i0 = Math.min(...cs);
  const i1 = Math.max(...cs);
  const j0 = Math.min(...rs);
  const j1 = Math.max(...rs);
  const candidates = new Set<ContourEdge>();
  for (let j = j0; j < Math.max(j1, j0 + 1) && j < cellsY; j++) {
    for (let i = i0; i < Math.max(i1, i0 + 1) && i < cellsX; i++) {
      for (const e of buckets.get(j * cellsX + i) ?? []) candidates.add(e);
    }
  }
  if (candidates.size === 0) return [];
  const tri = [point(corners[0]), point(corners[1]), point(corners[2])] as const;
  return [...candidates].filter((e) => segmentTouchesTriangle(e.a, e.b, tri));
}

/**
 * Coupe un morceau convexe par la droite de l'arête `edge`. Un point posé sur un côté du
 * triangle d'origine est calculé sur ce côté, de son nœud le plus petit vers le plus
 * grand : le triangle voisin, coupé par la même arête, trouve exactement le même point.
 */
function splitPiece(
  piece: PieceVertex[],
  edge: ContourEdge,
  corners: readonly number[],
  point: (node: number) => LocalPoint,
  cache: Map<string, PieceVertex>,
  newId: () => number,
): PieceVertex[][] {
  const scale = Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y);
  const eps = 1e-9 * scale;
  const sides = piece.map((v) => {
    const s = cross(edge.a, edge.b, v);
    return Math.abs(s) <= eps ? 0 : s;
  });
  if (sides.every((s) => s >= 0) || sides.every((s) => s <= 0)) return [piece];

  const left: PieceVertex[] = [];
  const right: PieceVertex[] = [];
  for (let i = 0, n = piece.length; i < n; i++) {
    const u = piece[i]!;
    const v = piece[(i + 1) % n]!;
    const su = sides[i]!;
    const sv = sides[(i + 1) % n]!;
    if (su >= 0) left.push(u);
    if (su <= 0) right.push(u);
    if ((su > 0 && sv < 0) || (su < 0 && sv > 0)) {
      const key = u.id < v.id ? `${u.id}-${v.id}` : `${v.id}-${u.id}`;
      let w = cache.get(key);
      if (!w) {
        w = intersection(u, v, su, sv, edge, corners, point, newId());
        cache.set(key, w);
      }
      left.push(w);
      right.push(w);
    }
  }
  return [left, right].filter((p) => p.length >= 3);
}

function intersection(
  u: PieceVertex,
  v: PieceVertex,
  su: number,
  sv: number,
  edge: ContourEdge,
  corners: readonly number[],
  point: (node: number) => LocalPoint,
  id: number,
): PieceVertex {
  const shared = sidesOf(u, corners).find((s) => sidesOf(v, corners).includes(s));
  if (shared) {
    const [a, b] = shared.split(',').map(Number) as [number, number];
    const pa = point(a);
    const pb = point(b);
    const da = cross(edge.a, edge.b, pa);
    const db = cross(edge.a, edge.b, pb);
    const t = da / (da - db);
    return { id, x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t, side: { a, b, t }, floor: Infinity };
  }
  const t = su / (su - sv);
  return { id, x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t, floor: Infinity };
}

/**
 * Altitude au point `t` du côté a–b (a < b) d'un triangle découpé : ligne brisée par les
 * points où les contours d'eau coupent ce côté, chacun au plus à son plancher. Les deux
 * triangles qui partagent ce côté calculent la même ligne : pas de fissure.
 */
function sideProfile(
  a: number,
  b: number,
  t: number,
  edges: readonly ContourEdge[],
  heights: Float32Array,
  point: (node: number) => LocalPoint,
): number {
  const ha = heights[a]!;
  const hb = heights[b]!;
  const pa = point(a);
  const pb = point(b);
  const breaks: { t: number; h: number }[] = [{ t: 0, h: ha }, { t: 1, h: hb }];
  for (const e of edges) {
    const da = cross(e.a, e.b, pa);
    const db = cross(e.a, e.b, pb);
    if (!((da > 0 && db < 0) || (da < 0 && db > 0))) continue;
    const ea = cross(pa, pb, e.a);
    const eb = cross(pa, pb, e.b);
    if ((ea > 0 && eb > 0) || (ea < 0 && eb < 0)) continue; // la droite, pas l'arête
    const s = da / (da - db);
    breaks.push({ t: s, h: Math.min(ha + (hb - ha) * s, e.floor) });
  }
  breaks.sort((p, q) => p.t - q.t);
  for (let i = 0; i + 1 < breaks.length; i++) {
    const p = breaks[i]!;
    const q = breaks[i + 1]!;
    if (t <= q.t) return q.t === p.t ? Math.min(p.h, q.h) : p.h + ((q.h - p.h) * (t - p.t)) / (q.t - p.t);
  }
  return hb;
}

function centroid(piece: readonly PieceVertex[]): LocalPoint {
  let x = 0;
  let y = 0;
  for (const v of piece) {
    x += v.x;
    y += v.y;
  }
  return { x: x / piece.length, y: y / piece.length };
}

/** Plancher le plus bas des surfaces qui contiennent `p`, `null` hors de l'eau. */
function floorAt(
  p: LocalPoint,
  regions: readonly { rings: readonly Ring[]; floor: number; minX: number; minY: number; maxX: number; maxY: number }[],
): number | null {
  let floor: number | null = null;
  for (const r of regions) {
    if (p.x < r.minX || p.x > r.maxX || p.y < r.minY || p.y > r.maxY) continue;
    if (insideRings(p, r.rings)) floor = floor === null ? r.floor : Math.min(floor, r.floor);
  }
  return floor;
}
