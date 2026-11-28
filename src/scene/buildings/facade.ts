/**
 * Façades du mode Détaillé : géométrie d'un mur d'après son plan (`facadePlan.ts`).
 *
 * Un mur de façade se lit, de bas en haut, en trois bandes : le **soubassement** (de la
 * base enterrée à 35 cm au-dessus du sol, en saillie de 5 cm), le **mur** (où sont
 * creusées les fenêtres et la porte), la **corniche** (30 cm sous la gouttière, en
 * débord de 18 cm). Chaque bande est un plan vertical décalé du mur ; les bandes de deux
 * murs voisins se rejoignent à onglet (`plinthCorners`, `corniceCorners`), et des faces
 * horizontales ferment les ressauts (dessus du soubassement, dessous et dessus de la
 * corniche). Un mur sans bande (mitoyen, coupe) suit les bandes de ses voisins à ses
 * deux bouts : le volume reste fermé.
 *
 * Fenêtres et porte sont des **creux** : un trou dans la facette du mur, quatre faces de
 * tableau (appui, linteau, deux jambages) et un fond, en retrait de `depth`.
 *
 * Fonctions pures, sans WebGL.
 */
import type { LocalPoint } from '../../geo/types';
import { MIN_TRIANGLE_AREA_M2 } from './detailedRoof';
import {
  createFacadePlanner,
  FACADE_SETTINGS,
  wallFrame,
  type BuildingFacadePlan,
  type FacadeContext,
  type FacadePlanInput,
  type FacadeSettings,
  type FacadeStats,
  type Opening,
  type RingPlan,
} from './facadePlan';
import type { Facet, LocalPoint3 } from './types';

/** Ce que reçoit le constructeur de façade pour un mur `ring.points[index] → ring.points[index + 1]`. */
export interface FacadeInput {
  readonly plan: BuildingFacadePlan;
  readonly ring: RingPlan;
  readonly index: number;
}

/**
 * Constructeur de façades du mode Détaillé (`DetailBuilders.facade`) : `plan` une fois
 * par bâtiment extrudé (`null` : murs nus, comme en Simple), puis `wall` pour chaque mur,
 * qui renvoie toutes les facettes du mur (elles remplacent le mur extrudé).
 */
export interface FacadeBuilder {
  readonly plan: (input: FacadePlanInput) => BuildingFacadePlan | null;
  readonly wall: (input: FacadeInput) => readonly Facet[];
}

/** Crée le constructeur de façades d'une ville (voisins, rues, zone : `FacadeContext`). */
export function createFacadeBuilder(
  context: FacadeContext,
  stats: FacadeStats | null = null,
  settings: FacadeSettings = FACADE_SETTINGS,
): FacadeBuilder {
  return { plan: createFacadePlanner(context, settings, stats), wall: facadeWall };
}

/** Une bande horizontale du mur : altitudes, décalage du mur, coins de départ et d'arrivée. */
interface Band {
  readonly lo: number;
  readonly hi: number;
  readonly offset: number;
  readonly start: LocalPoint;
  readonly end: LocalPoint;
}

/** Point de l'anneau, `i` pris modulo sa longueur. */
function at<T>(list: readonly T[], i: number): T {
  return list[((i % list.length) + list.length) % list.length]!;
}

/** Les bandes d'un mur, de bas en haut. */
function wallBands(plan: BuildingFacadePlan, ring: RingPlan, index: number): Band[] {
  const a = at(ring.points, index);
  const b = at(ring.points, index + 1);
  const wall = ring.walls[index]!;
  if (plan.plinthTop === null || plan.corniceBottom === null || !ring.plinthCorners || !ring.corniceCorners) {
    return [{ lo: plan.base, hi: plan.eave, offset: 0, start: a, end: b }];
  }
  const settings = FACADE_SETTINGS;
  return [
    {
      lo: plan.base,
      hi: plan.plinthTop,
      offset: wall.bands ? settings.plinth.depthM : 0,
      start: at(ring.plinthCorners, index),
      end: at(ring.plinthCorners, index + 1),
    },
    { lo: plan.plinthTop, hi: plan.corniceBottom, offset: 0, start: a, end: b },
    {
      lo: plan.corniceBottom,
      hi: plan.eave,
      offset: wall.bands ? settings.cornice.depthM : 0,
      start: at(ring.corniceCorners, index),
      end: at(ring.corniceCorners, index + 1),
    },
  ];
}

/** Aire d'un triangle 3D (m²). */
function triangleArea(a: LocalPoint3, b: LocalPoint3, c: LocalPoint3): number {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;
  const vx = c.x - a.x;
  const vy = c.y - a.y;
  const vz = c.z - a.z;
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}

/** Pousse le triangle tourné vers `normal` (sauf s'il est dégénéré). */
export function pushOriented(out: LocalPoint3[], p: LocalPoint3, q: LocalPoint3, r: LocalPoint3, normal: readonly [number, number, number]): void {
  if (triangleArea(p, q, r) < MIN_TRIANGLE_AREA_M2) return;
  const ux = q.x - p.x;
  const uy = q.y - p.y;
  const uz = q.z - p.z;
  const vx = r.x - p.x;
  const vy = r.y - p.y;
  const vz = r.z - p.z;
  const dot = (uy * vz - uz * vy) * normal[0] + (uz * vx - ux * vz) * normal[1] + (ux * vy - uy * vx) * normal[2];
  if (dot >= 0) out.push(p, q, r);
  else out.push(p, r, q);
}

/** Polygone convexe (sommets alignés permis) en éventail depuis son premier sommet, tourné vers `normal`. */
export function convexFacet(points: readonly LocalPoint3[], normal: readonly [number, number, number], part?: Facet['part']): Facet | null {
  const triangles: LocalPoint3[] = [];
  for (let k = 1; k + 1 < points.length; k++) pushOriented(triangles, points[0]!, points[k]!, points[k + 1]!, normal);
  if (triangles.length === 0) return null;
  return part ? { triangles, part } : { triangles };
}

/**
 * Facette verticale du plan du mur décalé de `offset` : contour et trous en coordonnées
 * `(t, z)` (le long du mur depuis `a`, altitude), tournée vers l'extérieur.
 *
 * Contour et trous sont **rectilignes** (côtés horizontaux ou verticaux : bandes, ressauts,
 * encoche de la porte, fenêtres). On les triangule sur la grille de leurs abscisses et
 * altitudes : chaque case dedans et hors des trous donne deux triangles. La triangulation
 * est conforme (aucun sommet au milieu du côté d'un triangle de la facette) et linéaire,
 * là où earcut relie des fenêtres alignées par des côtés qui passent sur leurs coins
 * (jonctions en T : l'export soudait alors les trous d'une rangée en un seul).
 */
function wallPlaneFacet(
  a: LocalPoint,
  frame: ReturnType<typeof wallFrame>,
  offset: number,
  outline: readonly (readonly [number, number])[],
  holes: readonly (readonly (readonly [number, number])[])[],
): Facet | null {
  const to3 = (t: number, z: number): LocalPoint3 => ({
    x: a.x + frame.ux * t + frame.nx * offset,
    y: a.y + frame.uy * t + frame.ny * offset,
    z,
  });
  const normal = [frame.nx, frame.ny, 0] as const;
  const triangles: LocalPoint3[] = [];
  for (const [t0, t1, z0, z1] of rectilinearCells(outline, holes)) {
    const p00 = to3(t0, z0);
    const p10 = to3(t1, z0);
    const p11 = to3(t1, z1);
    const p01 = to3(t0, z1);
    pushOriented(triangles, p00, p10, p11, normal);
    pushOriented(triangles, p00, p11, p01, normal);
  }
  return triangles.length > 0 ? { triangles } : null;
}

/** Valeurs triées, sans doublons (à 1 nm près). */
function sortedUnique(values: readonly number[]): number[] {
  const sorted = [...values].sort((u, v) => u - v);
  const out: number[] = [];
  for (const v of sorted) if (out.length === 0 || v - out[out.length - 1]! > 1e-9) out.push(v);
  return out;
}

/** Indice de `value` dans `grid` (trié), à 1 nm près. */
function gridIndex(grid: readonly number[], value: number): number {
  let lo = 0;
  let hi = grid.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (grid[mid]! < value - 1e-9) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Point dans un polygone (règle pair-impair). */
function insidePolygon(t: number, z: number, polygon: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ti, zi] = polygon[i]!;
    const [tj, zj] = polygon[j]!;
    if (zi > z !== zj > z && t < ((tj - ti) * (z - zi)) / (zj - zi) + ti) inside = !inside;
  }
  return inside;
}

/**
 * Cases `[t0, t1, z0, z1]` de la grille des abscisses et altitudes d'un polygone rectiligne
 * (contour, trous rectangulaires), qui sont dans le contour et hors des trous.
 */
export function rectilinearCells(
  outline: readonly (readonly [number, number])[],
  holes: readonly (readonly (readonly [number, number])[])[],
): [number, number, number, number][] {
  const all = [...outline, ...holes.flat()];
  const ts = sortedUnique(all.map((p) => p[0]));
  const zs = sortedUnique(all.map((p) => p[1]));
  const columns = ts.length - 1;
  const blocked = new Uint8Array(columns * (zs.length - 1));
  for (const hole of holes) {
    const i0 = gridIndex(ts, Math.min(...hole.map((p) => p[0])));
    const i1 = gridIndex(ts, Math.max(...hole.map((p) => p[0])));
    const j0 = gridIndex(zs, Math.min(...hole.map((p) => p[1])));
    const j1 = gridIndex(zs, Math.max(...hole.map((p) => p[1])));
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) blocked[j * columns + i] = 1;
  }
  const cells: [number, number, number, number][] = [];
  for (let j = 0; j + 1 < zs.length; j++) {
    const zc = (zs[j]! + zs[j + 1]!) / 2;
    for (let i = 0; i < columns; i++) {
      if (blocked[j * columns + i]) continue;
      if (!insidePolygon((ts[i]! + ts[i + 1]!) / 2, zc, outline)) continue;
      cells.push([ts[i]!, ts[i + 1]!, zs[j]!, zs[j + 1]!]);
    }
  }
  return cells;
}

/** Retire les sommets consécutifs confondus d'un contour fermé. */
function dedupe(points: (readonly [number, number])[]): (readonly [number, number])[] {
  const out: (readonly [number, number])[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-9 && Math.abs(last[1] - p[1]) < 1e-9) continue;
    out.push(p);
  }
  while (out.length > 1 && Math.abs(out[0]![0] - out[out.length - 1]![0]) < 1e-9 && Math.abs(out[0]![1] - out[out.length - 1]![1]) < 1e-9) out.pop();
  return out;
}

/** Creux d'une ouverture : fond et quatre faces de tableau (attribut « ouverture »). */
export function openingFacets(a: LocalPoint, frame: ReturnType<typeof wallFrame>, o: Opening): Facet[] {
  const p = (t: number, d: number, z: number): LocalPoint3 => ({
    x: a.x + frame.ux * t - frame.nx * d,
    y: a.y + frame.uy * t - frame.ny * d,
    z,
  });
  const r = o.depth;
  const out = [frame.nx, frame.ny, 0] as const;
  const along = [frame.ux, frame.uy, 0] as const;
  const back = [-frame.ux, -frame.uy, 0] as const;
  const facets = [
    // Fond, tourné vers l'extérieur.
    convexFacet([p(o.t0, r, o.z0), p(o.t1, r, o.z0), p(o.t1, r, o.z1), p(o.t0, r, o.z1)], out, 'ouverture'),
    // Appui (ou seuil), tourné vers le haut ; linteau, vers le bas.
    convexFacet([p(o.t0, 0, o.z0), p(o.t1, 0, o.z0), p(o.t1, r, o.z0), p(o.t0, r, o.z0)], [0, 0, 1], 'ouverture'),
    convexFacet([p(o.t0, 0, o.z1), p(o.t1, 0, o.z1), p(o.t1, r, o.z1), p(o.t0, r, o.z1)], [0, 0, -1], 'ouverture'),
    // Jambages : celui de gauche regarde vers la droite (le long du mur), et inversement.
    convexFacet([p(o.t0, 0, o.z0), p(o.t0, r, o.z0), p(o.t0, r, o.z1), p(o.t0, 0, o.z1)], along, 'ouverture'),
    convexFacet([p(o.t1, 0, o.z0), p(o.t1, r, o.z0), p(o.t1, r, o.z1), p(o.t1, 0, o.z1)], back, 'ouverture'),
  ];
  return facets.filter((f): f is Facet => f !== null);
}

/**
 * Toutes les facettes d'un mur en mode Détaillé : plans verticaux (soubassement, mur
 * percé de ses ouvertures, corniche ; un seul plan pour un mur nu), faces horizontales
 * des ressauts, creux des ouvertures. Volume fermé avec les murs voisins et le toit (seul
 * le dessous, enterré, reste ouvert).
 */
export function facadeWall({ plan, ring, index }: FacadeInput): Facet[] {
  const a = at(ring.points, index);
  const b = at(ring.points, index + 1);
  const frame = wallFrame(a, b);
  const length = frame.length;
  const wall = ring.walls[index]!;
  const bands = wallBands(plan, ring, index);
  const tOf = (p: LocalPoint): number => (p.x - a.x) * frame.ux + (p.y - a.y) * frame.uy;
  const door = wall.openings.find((o) => o.kind === 'porte');
  const facets: Facet[] = [];

  // Plans verticaux : bandes consécutives de même décalage réunies en une facette.
  let g0 = 0;
  while (g0 < bands.length) {
    let g1 = g0;
    while (g1 + 1 < bands.length && bands[g1 + 1]!.offset === bands[g0]!.offset) g1++;
    const group = bands.slice(g0, g1 + 1);
    const lo = group[0]!.lo;
    const hi = group[group.length - 1]!.hi;
    const outline: (readonly [number, number])[] = [];
    // Côté droit (fin du mur), en montant.
    for (const band of group) outline.push([tOf(band.end), band.lo], [tOf(band.end), band.hi]);
    // Haut : à la gouttière, sommets des murs voisins et du toit (bouts du mur) insérés.
    const top = group[group.length - 1]!;
    const tEnd = tOf(top.end);
    const tStart = tOf(top.start);
    if (hi === plan.eave) for (const t of [length, 0]) if (t < tEnd - 1e-9 && t > tStart + 1e-9) outline.push([t, hi]);
    // Côté gauche (début du mur), en descendant.
    for (let k = group.length - 1; k >= 0; k--) outline.push([tOf(group[k]!.start), group[k]!.hi], [tOf(group[k]!.start), group[k]!.lo]);
    // Bas : la porte posée sur le haut du soubassement y fait une encoche.
    const holes: (readonly [number, number])[][] = [];
    // Les ouvertures sont dans la facette qui contient la bande du mur (celle du milieu).
    const main = bands.length === 3 ? 1 : 0;
    if (g0 <= main && main <= g1) {
      for (const o of wall.openings) {
        if (o === door && o.z0 === lo) {
          outline.push([o.t0, lo], [o.t0, o.z1], [o.t1, o.z1], [o.t1, lo]);
          continue;
        }
        // Trou dans le sens horaire.
        holes.push([
          [o.t0, o.z0],
          [o.t0, o.z1],
          [o.t1, o.z1],
          [o.t1, o.z0],
        ]);
      }
    }
    const facet = wallPlaneFacet(a, frame, group[0]!.offset, dedupe(outline), holes);
    if (facet) facets.push(facet);
    g0 = g1 + 1;
  }

  // Faces horizontales des ressauts : entre deux bandes de décalages différents, et à la gouttière.
  const levels = bands.map((band, k) => ({
    z: band.hi,
    below: band,
    above: bands[k + 1] ?? { lo: band.hi, hi: band.hi, offset: 0, start: a, end: b },
  }));
  for (const { z, below, above } of levels) {
    if (below.offset === above.offset) continue;
    const p = (q: LocalPoint): LocalPoint3 => ({ x: q.x, y: q.y, z });
    const points = [p(below.start), p(below.end), p(above.end)];
    // Seuil de la porte : ses deux coins posés sur le bord du ressaut.
    if (door && door.z0 === z && above.offset === 0) {
      for (const t of [door.t1, door.t0]) points.push({ x: a.x + frame.ux * t, y: a.y + frame.uy * t, z });
    }
    points.push(p(above.start));
    // Dessus d'un ressaut qui rentre (soubassement, haut de corniche) vers le ciel, dessous d'un débord vers le sol.
    const facet = convexFacet(points, [0, 0, below.offset > above.offset ? 1 : -1]);
    if (facet) facets.push(facet);
  }

  for (const o of wall.openings) facets.push(...openingFacets(a, frame, o));
  return facets;
}
