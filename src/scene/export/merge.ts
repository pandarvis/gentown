/**
 * Des triangles aux facettes : sélection des triangles vus (devant la caméra, tournés
 * vers elle, dans le volume de vue), soudure des sommets, regroupement en polygones
 * plans (contour fermé, trous éventuels).
 *
 * - **Bâtiments et monuments** (attribut `facetIndex`) : les triangles d'une même facette
 *   (un mur, un pan de toit, un côté de tourelle) donnent un polygone.
 * - **Terrain, routes, eau, végétation** (triangles sans numéro de facette) : croissance
 *   de région ; un triangle rejoint la facette d'un voisin (arête commune, mêmes sommets)
 *   si sa normale fait moins de `angleToleranceDeg` avec celle du triangle de départ de la
 *   facette et si ses sommets sont à moins de `distanceToleranceM` de son plan. Comparer
 *   au **départ** (et non au voisin) empêche une surface qui tourne doucement de devenir
 *   une seule « facette » gauche.
 *
 * Un groupe dont le contour n'est pas propre (sommet posé sur l'arête d'un voisin,
 * triangles superposés, pointe d'épaisseur nulle) n'est pas fusionné : chacun de ses
 * triangles devient une facette (compté dans `fallbackGroups`). Jamais de polygone
 * dégénéré.
 *
 * Module pur, sans WebGL.
 */
import type { ScenePoint } from '../../geo/sceneAxes';
import { FACET_PARTS, type FacetPart } from '../buildings/types';
import { boundaryRings, insideRing, ringArea, simplifyRing, type Point2 } from './rings';
import type { FacetSourceMesh } from './sources';
import type { ExportView, ViewPoint } from './view';

/** Tolérances de la fusion des triangles coplanaires (terrain, routes, eau, végétation). */
export interface MergeTolerances {
  /** Écart d'angle maximal entre normales (degrés). */
  readonly angleToleranceDeg: number;
  /** Écart maximal d'un sommet au plan de la facette (m). */
  readonly distanceToleranceM: number;
}

/**
 * Par défaut : 0,5° et 2 cm. Deux pans à moins de 0,5° l'un de l'autre ont la même
 * teinte à l'écran (ombrage plat) et ne se distinguent pas dans le bois ; 2 cm est sous
 * la surélévation des routes (30 cm) et de l'eau (20 cm) : on ne fusionne jamais deux
 * couches posées l'une sur l'autre.
 */
export const DEFAULT_MERGE_TOLERANCES: MergeTolerances = { angleToleranceDeg: 0.5, distanceToleranceM: 0.02 };

/** Cosinus minimal (vu de la caméra) d'une face gardée : en dessous, vue par la tranche ou de dos. */
const MIN_FACING = 1e-6;

/** Écart (m) sous lequel un sommet d'anneau aligné avec ses voisins est retiré. */
const COLLINEAR_M = 1e-6;

/** Un polygone plan, dans la scène (avant découpe et projection). */
export interface SceneFacet {
  readonly mesh: FacetSourceMesh;
  /** Indice du bâtiment (`buildingIndex`) ou −1. */
  readonly buildingIndex: number;
  /** Normale unitaire, vers l'extérieur (côté caméra). */
  readonly normal: ScenePoint;
  /** Contour extérieur, sens trigonométrique vu de devant. */
  readonly outer: ScenePoint[];
  /** Trous, sens horaire vu de devant. */
  readonly holes: ScenePoint[][];
  /** Nombre de triangles fusionnés. */
  readonly triangles: number;
  /** Sous-partie de la facette du bâtiment (`userData.facetParts`) : `ouverture`, `cheminee`, `lucarne`, `balcon`, `devanture`, sinon absente. */
  readonly part?: FacetPart;
}

/** Résultat de la fusion d'un mesh. */
export interface MergeResult {
  readonly facets: SceneFacet[];
  /** Triangles du mesh. */
  readonly triangles: number;
  /** Triangles vus (tournés vers la caméra, au moins en partie dans le volume de vue). */
  readonly trianglesInView: number;
  /** Groupes non fusionnés (contour pas propre) : un polygone par triangle. */
  readonly fallbackGroups: number;
}

/** Sommets soudés : numéro par sommet de triangle gardé, positions par numéro. */
interface Welded {
  /** Trois numéros par triangle gardé. */
  readonly corners: Uint32Array;
  /** Position de chaque numéro (x, y, z). */
  readonly points: Float64Array;
  readonly count: number;
}

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);

function mix(h: number, value: number): number {
  f64[0] = value === 0 ? 0 : value; // −0 et 0 : même sommet
  h = Math.imul(h ^ u32[0]!, 0x01000193);
  return Math.imul(h ^ u32[1]!, 0x01000193);
}

function hashOf(x: number, y: number, z: number): number {
  const h = mix(mix(mix(0x811c9dc5, x), y), z);
  return (h ^ (h >>> 15)) >>> 0;
}

/** Soude les sommets identiques (mêmes coordonnées exactes) des triangles gardés. */
function weld(positions: ArrayLike<number>, kept: Uint32Array): Welded {
  const vertexCount = kept.length * 3;
  let size = 16;
  while (size < vertexCount * 2) size *= 2;
  const mask = size - 1;
  const table = new Int32Array(size).fill(-1);
  const points = new Float64Array(vertexCount * 3);
  const corners = new Uint32Array(vertexCount);
  let count = 0;
  for (let k = 0; k < kept.length; k++) {
    for (let c = 0; c < 3; c++) {
      const base = (kept[k]! * 3 + c) * 3;
      const x = positions[base]!;
      const y = positions[base + 1]!;
      const z = positions[base + 2]!;
      let slot = hashOf(x, y, z) & mask;
      for (;;) {
        const id = table[slot]!;
        if (id < 0) {
          table[slot] = count;
          points[count * 3] = x;
          points[count * 3 + 1] = y;
          points[count * 3 + 2] = z;
          corners[k * 3 + c] = count++;
          break;
        }
        if (points[id * 3] === x && points[id * 3 + 1] === y && points[id * 3 + 2] === z) {
          corners[k * 3 + c] = id;
          break;
        }
        slot = (slot + 1) & mask;
      }
    }
  }
  return { corners, points: points.subarray(0, count * 3), count };
}

/**
 * Triangles vus d'un mesh : tournés vers la caméra (selon la projection) et pas
 * entièrement d'un même côté d'un plan du volume de vue.
 */
export function visibleTriangles(mesh: FacetSourceMesh, view: ExportView): Uint32Array {
  const p = mesh.positions;
  const count = Math.floor(p.length / 9);
  const kept = new Uint32Array(count);
  let n = 0;
  const q: ViewPoint = { x: 0, y: 0, depth: 0 };
  const cam = view.position;
  const dir = view.direction;
  for (let t = 0; t < count; t++) {
    const o = t * 9;
    const ax = p[o]!;
    const ay = p[o + 1]!;
    const az = p[o + 2]!;
    const ux = p[o + 3]! - ax;
    const uy = p[o + 4]! - ay;
    const uz = p[o + 5]! - az;
    const vx = p[o + 6]! - ax;
    const vy = p[o + 7]! - ay;
    const vz = p[o + 8]! - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz);
    if (nl === 0) continue;
    // Face arrière (ou vue par la tranche) : regard selon la projection.
    let facing: number;
    if (view.ortho) facing = -(nx * dir.x + ny * dir.y + nz * dir.z) / nl;
    else {
      const cx = cam.x - ax;
      const cy = cam.y - ay;
      const cz = cam.z - az;
      facing = (nx * cx + ny * cy + nz * cz) / (nl * (Math.hypot(cx, cy, cz) || 1));
    }
    if (!(facing > MIN_FACING)) continue;
    let all = ~0;
    for (let c = 0; c < 3; c++) {
      view.toView(p[o + c * 3]!, p[o + c * 3 + 1]!, p[o + c * 3 + 2]!, q);
      all &= view.outcode(q);
    }
    if (all !== 0) continue; // entièrement hors d'un plan du volume de vue
    kept[n++] = t;
  }
  return kept.subarray(0, n);
}

/** Base du plan d'une facette : deux axes `e1`, `e2` tels que (e1, e2, n) soit direct. */
function planeBasis(n: ScenePoint): { e1: ScenePoint; e2: ScenePoint } {
  // Axe de la scène le moins aligné avec la normale.
  const ax = Math.abs(n.x);
  const ay = Math.abs(n.y);
  const az = Math.abs(n.z);
  const a = ax <= ay && ax <= az ? { x: 1, y: 0, z: 0 } : ay <= az ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
  // e1 = a × n (normalisé), e2 = n × e1.
  let x = a.y * n.z - a.z * n.y;
  let y = a.z * n.x - a.x * n.z;
  let z = a.x * n.y - a.y * n.x;
  const l = Math.hypot(x, y, z);
  x /= l;
  y /= l;
  z /= l;
  return { e1: { x, y, z }, e2: { x: n.y * z - n.z * y, y: n.z * x - n.x * z, z: n.x * y - n.y * x } };
}

interface Group {
  /** Numéros soudés, trois par triangle. */
  readonly corners: number[];
}

/**
 * Polygones d'un groupe de triangles coplanaires (un ou plusieurs morceaux), ou `null`
 * si son contour n'est pas propre.
 */
function groupPolygons(
  group: Group,
  welded: Welded,
  mesh: FacetSourceMesh,
  buildingIndex: number,
): SceneFacet[] | null {
  const pts = welded.points;
  const c = group.corners;
  // Normale pondérée par l'aire (somme des produits vectoriels).
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (let i = 0; i < c.length; i += 3) {
    const a = c[i]! * 3;
    const b = c[i + 1]! * 3;
    const d = c[i + 2]! * 3;
    const ux = pts[b]! - pts[a]!;
    const uy = pts[b + 1]! - pts[a + 1]!;
    const uz = pts[b + 2]! - pts[a + 2]!;
    const vx = pts[d]! - pts[a]!;
    const vy = pts[d + 1]! - pts[a + 1]!;
    const vz = pts[d + 2]! - pts[a + 2]!;
    sx += uy * vz - uz * vy;
    sy += uz * vx - ux * vz;
    sz += ux * vy - uy * vx;
  }
  const len = Math.hypot(sx, sy, sz);
  if (len === 0) return null;
  const normal = { x: sx / len, y: sy / len, z: sz / len };
  const area = len / 2;

  const origin = c[0]! * 3;
  const ox = pts[origin]!;
  const oy = pts[origin + 1]!;
  const oz = pts[origin + 2]!;
  const { e1, e2 } = planeBasis(normal);
  const flat = new Map<number, Point2>();
  const to2d = (id: number): Point2 => {
    let p = flat.get(id);
    if (!p) {
      const x = pts[id * 3]! - ox;
      const y = pts[id * 3 + 1]! - oy;
      const z = pts[id * 3 + 2]! - oz;
      p = { x: x * e1.x + y * e1.y + z * e1.z, y: x * e2.x + y * e2.y + z * e2.z };
      flat.set(id, p);
    }
    return p;
  };

  const idRings = boundaryRings(c, to2d);
  if (!idRings || idRings.length === 0) return null;
  const outers: { ids: number[]; flat: Point2[]; area: number; holes: number[][] }[] = [];
  const holes: { ids: number[]; flat: Point2[] }[] = [];
  let total = 0;
  for (const raw of idRings) {
    const ids = simplifyRing(raw, to2d, COLLINEAR_M);
    if (!ids || ids.length < 3) return null;
    const ring2d = ids.map(to2d);
    const a = ringArea(ring2d);
    if (Math.abs(a) <= COLLINEAR_M * COLLINEAR_M) return null;
    total += a;
    if (a > 0) outers.push({ ids, flat: ring2d, area: a, holes: [] });
    else holes.push({ ids, flat: ring2d });
  }
  // Les anneaux couvrent exactement les triangles : sinon le contour n'est pas propre.
  if (outers.length === 0 || Math.abs(total - area) > 1e-6 * area + 1e-9) return null;
  outers.sort((u, v) => u.area - v.area);
  for (const hole of holes) {
    // Point juste à gauche (côté surface) du milieu de la première arête du trou.
    const a = hole.flat[0]!;
    const b = hole.flat[1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy);
    const eps = Math.min(1e-4, l / 4);
    const probe = { x: (a.x + b.x) / 2 - (dy / l) * eps, y: (a.y + b.y) / 2 + (dx / l) * eps };
    const owner = outers.find((o) => insideRing(probe, o.flat)) ?? outers[outers.length - 1]!;
    owner.holes.push(hole.ids);
  }
  const point = (id: number): ScenePoint => ({ x: pts[id * 3]!, y: pts[id * 3 + 1]!, z: pts[id * 3 + 2]! });
  return outers.map((o) => ({
    mesh,
    buildingIndex,
    normal,
    outer: o.ids.map(point),
    holes: o.holes.map((h) => h.map(point)),
    triangles: c.length / 3,
  }));
}

/** Un polygone par triangle (repli d'un groupe dont le contour n'est pas propre). */
function trianglePolygons(group: Group, welded: Welded, mesh: FacetSourceMesh, buildingIndex: number): SceneFacet[] {
  const out: SceneFacet[] = [];
  for (let i = 0; i < group.corners.length; i += 3) {
    const single = groupPolygons({ corners: group.corners.slice(i, i + 3) }, welded, mesh, buildingIndex);
    if (single) out.push(...single);
  }
  return out;
}

/** Normale unitaire et décalage (n · P) du triangle `t` (numéros soudés). */
function trianglePlane(welded: Welded, t: number, out: Float64Array): boolean {
  const pts = welded.points;
  const a = welded.corners[t * 3]! * 3;
  const b = welded.corners[t * 3 + 1]! * 3;
  const c = welded.corners[t * 3 + 2]! * 3;
  const ux = pts[b]! - pts[a]!;
  const uy = pts[b + 1]! - pts[a + 1]!;
  const uz = pts[b + 2]! - pts[a + 2]!;
  const vx = pts[c]! - pts[a]!;
  const vy = pts[c + 1]! - pts[a + 1]!;
  const vz = pts[c + 2]! - pts[a + 2]!;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  if (l === 0) return false;
  out[0] = nx / l;
  out[1] = ny / l;
  out[2] = nz / l;
  out[3] = out[0] * pts[a]! + out[1] * pts[a + 1]! + out[2] * pts[a + 2]!;
  return true;
}

/** Groupes par numéro de facette (bâtiments), avec l'indice du bâtiment et la sous-partie. */
function facetGroups(mesh: FacetSourceMesh, kept: Uint32Array, welded: Welded): { group: Group; building: number; part?: FacetPart }[] {
  const byFacet = new Map<number, { group: { corners: number[] }; building: number; part?: FacetPart }>();
  for (let k = 0; k < kept.length; k++) {
    const vertex = kept[k]! * 3;
    const facet = mesh.facetIndex![vertex]!;
    let entry = byFacet.get(facet);
    if (!entry) {
      entry = { group: { corners: [] }, building: mesh.buildingIndex ? mesh.buildingIndex[vertex]! : -1 };
      const part = FACET_PARTS[mesh.facetParts?.[facet] ?? 0];
      if (part) entry.part = part;
      byFacet.set(facet, entry);
    }
    entry.group.corners.push(welded.corners[k * 3]!, welded.corners[k * 3 + 1]!, welded.corners[k * 3 + 2]!);
  }
  return [...byFacet.values()];
}

/** Groupes par croissance de région sur les triangles adjacents coplanaires. */
function coplanarGroups(kept: Uint32Array, welded: Welded, tolerances: MergeTolerances): Group[] {
  const n = kept.length;
  const ids = welded.count;
  const corners = welded.corners;
  const pts = welded.points;
  // Arête orientée a → b → triangle (clé a × count + b).
  const edgeOwner = new Map<number, number>();
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      edgeOwner.set(corners[t * 3 + k]! * ids + corners[t * 3 + ((k + 1) % 3)]!, t);
    }
  }
  const cosTol = Math.cos((tolerances.angleToleranceDeg * Math.PI) / 180);
  const dist = tolerances.distanceToleranceM;
  const visited = new Uint8Array(n);
  const seed = new Float64Array(4);
  const other = new Float64Array(4);
  const groups: Group[] = [];
  const stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (visited[s]) continue;
    visited[s] = 1;
    const group: number[] = [corners[s * 3]!, corners[s * 3 + 1]!, corners[s * 3 + 2]!];
    groups.push({ corners: group });
    if (!trianglePlane(welded, s, seed)) continue;
    stack.push(s);
    while (stack.length > 0) {
      const t = stack.pop()!;
      for (let k = 0; k < 3; k++) {
        const a = corners[t * 3 + k]!;
        const b = corners[t * 3 + ((k + 1) % 3)]!;
        const u = edgeOwner.get(b * ids + a);
        if (u === undefined || visited[u]) continue;
        if (!trianglePlane(welded, u, other)) continue;
        if (seed[0]! * other[0]! + seed[1]! * other[1]! + seed[2]! * other[2]! < cosTol) continue;
        let near = true;
        for (let c = 0; c < 3 && near; c++) {
          const v = corners[u * 3 + c]! * 3;
          near = Math.abs(seed[0]! * pts[v]! + seed[1]! * pts[v + 1]! + seed[2]! * pts[v + 2]! - seed[3]!) <= dist;
        }
        if (!near) continue;
        visited[u] = 1;
        group.push(corners[u * 3]!, corners[u * 3 + 1]!, corners[u * 3 + 2]!);
        stack.push(u);
      }
    }
  }
  return groups;
}

/** Facettes vues d'un mesh : triangles vus, soudés, regroupés en polygones plans. */
export function mergeMeshFacets(
  mesh: FacetSourceMesh,
  view: ExportView,
  tolerances: MergeTolerances = DEFAULT_MERGE_TOLERANCES,
): MergeResult {
  const triangles = Math.floor(mesh.positions.length / 9);
  const kept = visibleTriangles(mesh, view);
  if (kept.length === 0) return { facets: [], triangles, trianglesInView: 0, fallbackGroups: 0 };
  const welded = weld(mesh.positions, kept);
  const groups: { group: Group; building: number; part?: FacetPart }[] = mesh.facetIndex
    ? facetGroups(mesh, kept, welded)
    : coplanarGroups(kept, welded, tolerances).map((group) => ({ group, building: -1 }));
  const facets: SceneFacet[] = [];
  let fallbackGroups = 0;
  for (const { group, building, part } of groups) {
    let polygons = groupPolygons(group, welded, mesh, building);
    if (!polygons) {
      fallbackGroups++;
      polygons = trianglePolygons(group, welded, mesh, building);
    }
    facets.push(...(part ? polygons.map((f) => ({ ...f, part })) : polygons));
  }
  return { facets, triangles, trianglesInView: kept.length, fallbackGroups };
}
