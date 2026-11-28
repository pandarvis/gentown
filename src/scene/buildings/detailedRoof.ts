/**
 * Géométrie des toits du mode « Détaillé » : pans (deux pans, croupe, toits composés),
 * pignons et toits plats avec acrotère, d'après le plan de `planRoof` (`roofPlan.ts`).
 *
 * Un toit à pans est un **champ de hauteurs** au-dessus de la gouttière. Chaque aile
 * (rectangle orienté) est une « tente » : le minimum de ses plans inclinés (deux pour
 * deux pans, quatre pour une croupe). Le toit est le **maximum** des tentes (et de la
 * gouttière, pour un toit composé) : faîtages, arêtiers et noues en découlent. Chaque pan
 * est la partie de l'emprise où son plan donne le toit : intersection de demi-plans
 * (régions convexes), moins celles où une autre aile est plus haute. Le dessus de chaque
 * mur suit ce champ : la partie au-dessus de la gouttière est un **pignon**, polygone
 * vertical dans le plan du mur. Le volume est fermé quelle que soit l'emprise (trapèze,
 * L, côté découpé au bord de la zone…).
 *
 * Logique pure, sans WebGL. Voir « Toits du mode Détaillé » dans `README.md`.
 */
import { ShapeUtils, Vector2 } from 'three';
import type { FootprintPolygon } from '../../data/buildings';
import { signedArea } from '../../data/buildings/geometry';
import type { LocalPoint } from '../../geo/types';
import type { OrientedRect } from './orientedRect';
import { flatRoof, triangulatePolygon } from './roof';
import {
  planRoofCached,
  ROOF_KINDS,
  ROOF_REASONS,
  ROOF_SETTINGS,
  sourcePart,
  type RoofKind,
  type RoofPlan,
  type RoofReason,
} from './roofPlan';
import { isValidPolygon } from './simplify';
import type { Facet, LocalPoint3, RoofBuilder } from './types';

/**
 * Surface (m²) sous laquelle un triangle ou un morceau est jugé plat et ignoré : 0,01 mm²,
 * au-dessus de la précision des positions de la scène (Float32, ~0,1 mm à 3 km), et assez
 * petit pour que les miettes gardées ferment le volume (aux coins des toits composés).
 */
export const MIN_TRIANGLE_AREA_M2 = 1e-8;
/** Hauteur (m) sous laquelle le toit est à la gouttière (pas de pignon). */
const MIN_GABLE_HEIGHT_M = 1e-6;

/** Plan d'un pan : hauteur au-dessus de la gouttière `a·x + b·y + c` (repère local). */
export interface RoofPlane {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

/** Champ de hauteurs d'un toit à pans. */
export interface PitchedField {
  /** Plans de chaque aile (la hauteur d'une aile est le minimum de ses plans). */
  readonly wings: readonly (readonly RoofPlane[])[];
  /** Vrai si le toit ne descend jamais sous la gouttière (toit composé : `max(0, …)`). */
  readonly floor: boolean;
  /** Pente (tangente) des pans. */
  readonly slope: number;
}

const ZERO_PLANE: RoofPlane = { a: 0, b: 0, c: 0 };

/**
 * Plans d'une aile de pente `k` : `k · (c₀ − α·s − β·t)` dans le repère du rectangle
 * (`s` le long du faîtage, `t` en travers), réécrits en `a·x + b·y + c`.
 */
function wingPlanes(rect: OrientedRect, hip: boolean, k: number): RoofPlane[] {
  const u = rect.axis;
  const v = { x: -u.y, y: u.x };
  const cu = rect.center.x * u.x + rect.center.y * u.y;
  const cv = rect.center.x * v.x + rect.center.y * v.y;
  const plane = (alpha: number, beta: number, c0: number): RoofPlane => ({
    a: -k * (alpha * u.x + beta * v.x),
    b: -k * (alpha * u.y + beta * v.y),
    c: k * (c0 + alpha * cu + beta * cv),
  });
  const planes = [plane(0, 1, rect.halfWidth), plane(0, -1, rect.halfWidth)];
  // Presque carré : pyramide exacte (un faîtage de quelques nanomètres ne donnerait que des miettes).
  const halfLength = rect.halfLength - rect.halfWidth < 1e-6 ? rect.halfWidth : rect.halfLength;
  if (hip) planes.push(plane(1, 0, halfLength), plane(-1, 0, halfLength));
  return planes;
}

/** Champ de hauteurs d'un plan à pans, `null` pour un toit plat. */
export function pitchedField(plan: RoofPlan): PitchedField | null {
  if (plan.wings.length === 0 || !(plan.rise > 0)) return null;
  const width = Math.max(...plan.wings.map((w) => w.rect.halfWidth));
  const slope = plan.rise / width;
  return {
    wings: plan.wings.map((w) => wingPlanes(w.rect, w.hip, slope)),
    // Toit composé : les ailes ne couvrent pas forcément toute l'emprise, le reste est à la gouttière.
    floor: plan.kind === 'compose',
    slope,
  };
}

function height(plane: RoofPlane, p: LocalPoint): number {
  return plane.a * p.x + plane.b * p.y + plane.c;
}

/** Hauteur du toit au-dessus de la gouttière au point `p` (maximum des ailes, minimum de leurs plans). */
export function fieldHeight(field: PitchedField, p: LocalPoint): number {
  let max = field.floor ? 0 : -Infinity;
  for (const planes of field.wings) {
    let min = Infinity;
    for (const plane of planes) min = Math.min(min, height(plane, p));
    max = Math.max(max, min);
  }
  return max;
}

function samePlane(p: RoofPlane, q: RoofPlane): boolean {
  return Math.abs(p.a - q.a) < 1e-9 && Math.abs(p.b - q.b) < 1e-9 && Math.abs(p.c - q.c) < 1e-6;
}

/**
 * Point où le côté `p`–`q` coupe la droite `g = 0`. Calcul canonique (extrémités triées) :
 * deux triangles voisins, ou deux pans de part et d'autre de la droite, obtiennent
 * exactement le même point, donc des sommets soudés à l'export.
 */
function crossing(p: LocalPoint, q: LocalPoint, g: (point: LocalPoint) => number): LocalPoint {
  const [u, v] = p.x < q.x || (p.x === q.x && p.y < q.y) ? [p, q] : [q, p];
  const gu = g(u);
  const gv = g(v);
  const r = gu / (gu - gv);
  return { x: u.x + (v.x - u.x) * r, y: u.y + (v.y - u.y) * r };
}

type Constraint = (point: LocalPoint) => number;

/** Sutherland-Hodgman : partie du polygone convexe où `g ≤ 0`. */
function clipConvex(polygon: readonly LocalPoint[], g: Constraint): LocalPoint[] {
  const out: LocalPoint[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i]!;
    const q = polygon[(i + 1) % polygon.length]!;
    const gp = g(p);
    const gq = g(q);
    if (gp <= 0) out.push(p);
    if ((gp < 0 && gq > 0) || (gp > 0 && gq < 0)) out.push(crossing(p, q, g));
  }
  return out;
}

function area2d(polygon: readonly LocalPoint[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/**
 * Morceaux convexes moins la région convexe `{ g ≤ 0 pour tout g }` : pour chaque
 * contrainte, la partie qui la viole est gardée, le reste continue.
 */
function subtract(pieces: readonly LocalPoint[][], constraints: readonly Constraint[]): LocalPoint[][] {
  const out: LocalPoint[][] = [];
  for (const piece of pieces) {
    let rest: LocalPoint[] = piece;
    for (const g of constraints) {
      const outside = clipConvex(rest, (p) => -g(p));
      if (outside.length >= 3 && area2d(outside) >= MIN_TRIANGLE_AREA_M2) out.push(outside);
      rest = clipConvex(rest, g);
      if (rest.length < 3) break;
    }
  }
  return out;
}

function isConvexRing(ring: readonly LocalPoint[]): boolean {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const c = ring[(i + 2) % ring.length]!;
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < 0) return false;
  }
  return true;
}

/** Morceaux convexes d'un polygone : lui-même s'il est convexe sans trou, sinon ses triangles. */
function convexPieces(polygon: FootprintPolygon): LocalPoint[][] {
  if (polygon.holes.length === 0 && isConvexRing(polygon.outer)) return [[...polygon.outer]];
  const triangles = triangulatePolygon(polygon);
  const pieces: LocalPoint[][] = [];
  for (let i = 0; i + 2 < triangles.length; i += 3) pieces.push([triangles[i]!, triangles[i + 1]!, triangles[i + 2]!]);
  return pieces;
}

function triangleArea(a: LocalPoint3, b: LocalPoint3, c: LocalPoint3): number {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;
  const vx = c.x - a.x;
  const vy = c.y - a.y;
  const vz = c.z - a.z;
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}

/** Éventail d'un polygone convexe 3D, sans triangle plat. */
function fan(polygon: readonly LocalPoint3[], out: LocalPoint3[]): void {
  for (let i = 1; i + 1 < polygon.length; i++) {
    const a = polygon[0]!;
    const b = polygon[i]!;
    const c = polygon[i + 1]!;
    if (triangleArea(a, b, c) >= MIN_TRIANGLE_AREA_M2) out.push(a, b, c);
  }
}

/**
 * Ajoute à chaque côté des morceaux d'une facette les sommets des autres morceaux posés
 * dessus : pas de jonction en T dans une facette (l'export les soude en un polygone).
 */
function insertTouchingVertices(pieces: readonly LocalPoint[][]): LocalPoint[][] {
  if (pieces.length < 2) return pieces as LocalPoint[][];
  const all: LocalPoint[] = [];
  const seen = new Set<string>();
  for (const piece of pieces) {
    for (const p of piece) {
      const key = `${p.x},${p.y}`;
      if (!seen.has(key)) {
        seen.add(key);
        all.push(p);
      }
    }
  }
  return pieces.map((piece) => {
    const out: LocalPoint[] = [];
    for (let i = 0; i < piece.length; i++) {
      const p = piece[i]!;
      const q = piece[(i + 1) % piece.length]!;
      out.push(p);
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const length2 = dx * dx + dy * dy;
      if (length2 === 0) continue;
      const on: { r: number; point: LocalPoint }[] = [];
      for (const x of all) {
        const r = ((x.x - p.x) * dx + (x.y - p.y) * dy) / length2;
        if (r <= 1e-9 || r >= 1 - 1e-9) continue;
        const distance = Math.abs((x.x - p.x) * dy - (x.y - p.y) * dx) / Math.sqrt(length2);
        if (distance < 1e-7) on.push({ r, point: x });
      }
      on.sort((u, v) => u.r - v.r);
      out.push(...on.map((o) => o.point));
    }
    return out;
  });
}

/** Pans : une facette par plan (plans confondus de deux ailes réunis), la partie de l'emprise où ce plan donne le toit. */
function panFacets(polygon: FootprintPolygon, field: PitchedField, eave: number): Facet[] {
  const pieces = convexPieces(polygon);
  const groups: { plane: RoofPlane; pieces: LocalPoint[][] }[] = [];
  const groupOf = (plane: RoofPlane): { plane: RoofPlane; pieces: LocalPoint[][] } => {
    let group = groups.find((g) => samePlane(g.plane, plane));
    if (!group) {
      group = { plane, pieces: [] };
      groups.push(group);
    }
    return group;
  };
  const { wings } = field;
  // À égalité, l'aile de plus petit numéro l'emporte ; la gouttière (toit composé) perd toujours.
  wings.forEach((planes, i) => {
    planes.forEach((plane, k) => {
      const own: Constraint[] = planes.filter((_, m) => m !== k).map((other) => (p) => height(plane, p) - height(other, p));
      if (field.floor) own.push((p) => -height(plane, p));
      const higher: Constraint[][] = [];
      let hidden = false;
      wings.forEach((others, j) => {
        if (j === i || hidden) return;
        // L'aile `j` est plus haute là où tous ses plans dépassent celui-ci.
        const constraints: Constraint[] = [];
        for (const other of others) {
          if (samePlane(other, plane)) {
            if (j < i) continue; // à égalité, `j` l'emporte : contrainte toujours vraie
            return; // à égalité, ce plan l'emporte : `j` n'est jamais plus haute
          }
          constraints.push((p) => height(plane, p) - height(other, p));
        }
        if (constraints.length === 0) hidden = true;
        else higher.push(constraints);
      });
      if (hidden) return;
      const group = groupOf(plane);
      for (const piece of pieces) {
        let region: LocalPoint[] = piece;
        for (const g of own) {
          region = clipConvex(region, g);
          if (region.length < 3) break;
        }
        if (region.length < 3 || area2d(region) < MIN_TRIANGLE_AREA_M2) continue;
        let parts = [region];
        for (const constraints of higher) parts = subtract(parts, constraints);
        group.pieces.push(...parts);
      }
    });
  });
  if (field.floor) {
    // Gouttière : là où aucune aile ne monte (petits redents d'un toit composé).
    const group = groupOf(ZERO_PLANE);
    for (const piece of pieces) {
      let parts = [piece];
      for (const planes of wings) parts = subtract(parts, planes.map((plane) => (p: LocalPoint) => -height(plane, p)));
      group.pieces.push(...parts);
    }
  }
  const facets: Facet[] = [];
  for (const { plane, pieces: parts } of groups) {
    const triangles: LocalPoint3[] = [];
    for (const part of insertTouchingVertices(parts)) {
      fan(
        part.map((p) => ({ x: p.x, y: p.y, z: eave + height(plane, p) })),
        triangles,
      );
    }
    if (triangles.length > 0) facets.push({ triangles });
  }
  return facets;
}

/** Tous les plans du champ (et la gouttière pour un toit composé). */
function allPlanes(field: PitchedField): RoofPlane[] {
  return [...field.wings.flat(), ...(field.floor ? [ZERO_PLANE] : [])];
}

/**
 * Pignons au-dessus d'un mur `a → b` (extérieur à droite) : de la gouttière au toit, avec
 * un sommet à chaque pli du toit (faîtage, arêtier, noue). Un polygone vertical par
 * portion où le toit est au-dessus de la gouttière ; aucun si le mur est tout à la gouttière.
 */
function gablePolygons(a: LocalPoint, b: LocalPoint, field: PitchedField, eave: number, planes: readonly RoofPlane[]): LocalPoint3[][] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const samples: { r: number; p: LocalPoint }[] = [
    { r: 0, p: a },
    { r: 1, p: b },
  ];
  for (let i = 0; i < planes.length; i++) {
    for (let j = i + 1; j < planes.length; j++) {
      if (samePlane(planes[i]!, planes[j]!)) continue;
      const g = (p: LocalPoint): number => height(planes[i]!, p) - height(planes[j]!, p);
      const ga = g(a);
      const gb = g(b);
      if (!((ga < 0 && gb > 0) || (ga > 0 && gb < 0))) continue;
      const p = crossing(a, b, g);
      samples.push({ r: ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2, p });
    }
  }
  samples.sort((u, v) => u.r - v.r);
  // Points confondus (plusieurs plis au même endroit, à 1 nm près) : un seul ; les extrémités restent.
  const close = 1e-9 / Math.sqrt(length2);
  const profile: { r: number; p: LocalPoint; h: number }[] = [];
  for (const s of samples) {
    if (s.r !== 1 && profile.length > 0 && s.r - profile[profile.length - 1]!.r < close) continue;
    if (s.r === 1) while (profile.length > 1 && 1 - profile[profile.length - 1]!.r < close) profile.pop();
    const h = Math.max(0, fieldHeight(field, s.p));
    profile.push({ ...s, h: h <= MIN_GABLE_HEIGHT_M ? 0 : h });
  }
  // Points alignés (croisement de deux plans cachés sous un troisième) : retirés.
  const kept: { r: number; p: LocalPoint; h: number }[] = [profile[0]!];
  for (let i = 1; i < profile.length; i++) {
    const s = profile[i]!;
    const next = profile[i + 1];
    if (next) {
      const prev = kept[kept.length - 1]!;
      const expected = prev.h + ((next.h - prev.h) * (s.r - prev.r)) / (next.r - prev.r);
      if (Math.abs(s.h - expected) <= 1e-9) continue;
    }
    kept.push(s);
  }
  // Une portion par suite de points au-dessus de la gouttière (bornée par ses points à la gouttière).
  const polygons: LocalPoint3[][] = [];
  let start = 0;
  while (start < kept.length - 1) {
    if (kept[start]!.h === 0 && kept[start + 1]!.h === 0) {
      start++;
      continue;
    }
    let end = start + 1;
    while (end < kept.length - 1 && kept[end]!.h > 0) end++;
    const first = kept[start]!;
    const last = kept[end]!;
    const polygon: LocalPoint3[] = [
      { x: first.p.x, y: first.p.y, z: eave },
      { x: last.p.x, y: last.p.y, z: eave },
    ];
    for (let k = end; k >= start; k--) {
      const s = kept[k]!;
      if (s.h > 0) polygon.push({ x: s.p.x, y: s.p.y, z: eave + s.h });
    }
    polygons.push(polygon);
    start = end;
  }
  return polygons;
}

/** Triangule un polygone vertical (dans le plan du mur `a → b`), triangles tournés vers l'extérieur. */
function triangulateWallPolygon(polygon: readonly LocalPoint3[], a: LocalPoint, b: LocalPoint): LocalPoint3[] {
  const out: LocalPoint3[] = [];
  if (polygon.length === 3) {
    fan(polygon, out);
    return out;
  }
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  const flat = polygon.map((p) => new Vector2((p.x - a.x) * ux + (p.y - a.y) * uy, p.z));
  for (const [i, j, k] of ShapeUtils.triangulateShape(flat, [])) {
    let p = polygon[i!]!;
    let q = polygon[j!]!;
    const r = polygon[k!]!;
    const u = flat[i!]!;
    const v = flat[j!]!;
    const w = flat[k!]!;
    // Sens trigonométrique dans le plan (le long du mur, vers le haut) = normale vers l'extérieur.
    if ((v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x) < 0) [p, q] = [q, p];
    if (triangleArea(p, q, r) >= MIN_TRIANGLE_AREA_M2) out.push(p, q, r);
  }
  return out;
}

/** Toit à pans d'un morceau d'emprise : pans, puis pignons de chaque côté (cours comprises). */
export function pitchedRoofFacets(polygon: FootprintPolygon, field: PitchedField, eave: number): Facet[] {
  const facets = panFacets(polygon, field, eave);
  const planes = allPlanes(field);
  for (const ring of [polygon.outer, ...polygon.holes]) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      for (const gable of gablePolygons(a, b, field, eave, planes)) {
        const triangles = triangulateWallPolygon(gable, a, b);
        if (triangles.length > 0) facets.push({ triangles });
      }
    }
  }
  return facets;
}

/**
 * Anneau décalé de `d` m vers l'intérieur du polygone (à gauche de chaque côté : contour
 * trigonométrique, trous horaires), à onglets. `null` si un angle est trop aigu ou qu'un
 * côté s'inverse.
 */
function insetRing(ring: readonly LocalPoint[], d: number): LocalPoint[] | null {
  const n = ring.length;
  const out: LocalPoint[] = [];
  for (let i = 0; i < n; i++) {
    const prev = ring[(i + n - 1) % n]!;
    const cur = ring[i]!;
    const next = ring[(i + 1) % n]!;
    const l1 = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const l2 = Math.hypot(next.x - cur.x, next.y - cur.y);
    if (!(l1 > 0 && l2 > 0)) return null;
    const n1 = { x: -(cur.y - prev.y) / l1, y: (cur.x - prev.x) / l1 };
    const n2 = { x: -(next.y - cur.y) / l2, y: (next.x - cur.x) / l2 };
    const denominator = 1 + n1.x * n2.x + n1.y * n2.y;
    if (denominator < 0.3) return null; // pointe trop aiguë : onglet démesuré
    out.push({ x: cur.x + (d * (n1.x + n2.x)) / denominator, y: cur.y + (d * (n1.y + n2.y)) / denominator });
  }
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const a2 = out[i]!;
    const b2 = out[(i + 1) % n]!;
    // Côté décalé dans le même sens que l'original, et pas réduit à rien.
    if ((b2.x - a2.x) * (b.x - a.x) + (b2.y - a2.y) * (b.y - a.y) <= 0.01) return null;
  }
  return out;
}

const reversed = (ring: readonly LocalPoint[]): LocalPoint[] => [...ring].reverse();

/**
 * Toit plat avec acrotère : sommet du muret à la gouttière (bande de `parapetThicknessM`
 * le long de chaque anneau), faces intérieures du muret, toit creusé `parapetDepthM` plus
 * bas. `null` si le décalage de l'emprise n'est pas valide (pointe, côté trop court…) :
 * toit plat simple à la place.
 */
export function parapetRoofFacets(polygon: FootprintPolygon, eave: number): Facet[] | null {
  const d = ROOF_SETTINGS.parapetThicknessM;
  const floor = eave - ROOF_SETTINGS.parapetDepthM;
  const outer = insetRing(polygon.outer, d);
  const holes = polygon.holes.map((hole) => insetRing(hole, d));
  if (!outer || holes.some((hole) => hole === null)) return null;
  const inner: FootprintPolygon = { outer, holes: holes as LocalPoint[][] };
  if (!isValidPolygon(inner) || signedArea(outer) <= 0) return null;

  const lift = (points: readonly LocalPoint[], z: number): LocalPoint3[] => points.map((p) => ({ x: p.x, y: p.y, z }));
  // Sommet du muret : la bande entre chaque anneau et son décalé, une seule facette.
  const strips: FootprintPolygon[] = [
    { outer: polygon.outer, holes: [reversed(outer)] },
    ...polygon.holes.map((hole, h) => ({ outer: reversed(inner.holes[h]!), holes: [hole] })),
  ];
  const top = strips.flatMap((strip) => lift(triangulatePolygon(strip), eave));
  const facets: Facet[] = [{ triangles: top }];
  // Faces intérieures du muret, tournées vers le toit (à gauche de chaque côté décalé).
  for (const ring of [inner.outer, ...inner.holes]) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const a0 = { x: a.x, y: a.y, z: floor };
      const b0 = { x: b.x, y: b.y, z: floor };
      const a1 = { x: a.x, y: a.y, z: eave };
      const b1 = { x: b.x, y: b.y, z: eave };
      facets.push({ triangles: [b0, a0, a1, b0, a1, b1] });
    }
  }
  facets.push({ triangles: lift(triangulatePolygon(inner), floor) });
  return facets;
}

/** Comptes des toits du mode Détaillé, par partie d'emprise construite (`stats.roofs`). */
export interface RoofStats {
  readonly byKind: Record<RoofKind, number>;
  readonly byReason: Record<RoofReason, number>;
  /** Toits avec acrotère prévus mais construits plats (décalage de l'emprise impossible). */
  parapetFallbacks: number;
}

export function emptyRoofStats(): RoofStats {
  return {
    byKind: Object.fromEntries(ROOF_KINDS.map((kind) => [kind, 0])) as Record<RoofKind, number>,
    byReason: Object.fromEntries(ROOF_REASONS.map((reason) => [reason, 0])) as Record<RoofReason, number>,
    parapetFallbacks: 0,
  };
}

/** Un point à l'intérieur d'un morceau d'emprise (centre de son premier triangle). */
export function interiorPoint(polygon: FootprintPolygon): LocalPoint {
  const [a, b, c] = triangulatePolygon(polygon);
  if (!a || !b || !c) return polygon.outer[0]!;
  return { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
}

/**
 * Fonction de toit du mode Détaillé (`RoofBuilder`). Le toit de chaque partie est choisi
 * sur l'emprise **entière** d'origine (`building.footprint`, `planRoof`), puis construit
 * sur les morceaux simplifiés et découpés (`input.polygons`) : un bâtiment coupé au bord
 * de la zone garde son faîtage, et le côté de coupe reçoit son pignon (volume fermé).
 * `stats` reçoit les comptes (une fois par partie d'emprise).
 */
export function createDetailedRoof(stats?: RoofStats): RoofBuilder {
  return ({ building, polygons, eaveAltitude, baseAltitude }) => {
    const facets: Facet[] = [];
    const plans = new Map<FootprintPolygon, RoofPlan>();
    for (const polygon of polygons) {
      const part = building.footprint.length === 1 ? building.footprint[0]! : sourcePart(building, interiorPoint(polygon));
      let plan = plans.get(part);
      if (!plan) {
        plan = planRoofCached(building, part);
        plans.set(part, plan);
        if (stats) {
          stats.byKind[plan.kind]++;
          stats.byReason[plan.reason]++;
        }
      }
      const field = pitchedField(plan);
      if (field) {
        facets.push(...pitchedRoofFacets(polygon, field, eaveAltitude));
        continue;
      }
      const parapet =
        plan.kind === 'acrotere' && building.height > ROOF_SETTINGS.parapetDepthM + 1 ? parapetRoofFacets(polygon, eaveAltitude) : null;
      if (plan.kind === 'acrotere' && !parapet && stats) stats.parapetFallbacks++;
      facets.push(...(parapet ?? flatRoof({ building, polygons: [polygon], eaveAltitude, baseAltitude })));
    }
    return facets;
  };
}

/** Toit du mode Détaillé, sans comptes. */
export const detailedRoof: RoofBuilder = createDetailedRoof();
