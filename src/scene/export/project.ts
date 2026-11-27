/**
 * D'un polygone plan de la scène à ses morceaux sur la pièce : découpe par les plans
 * proche et lointain, projection par la caméra du cadrage, découpe par les bords du
 * cadre, passage en millimètres, profondeur de chaque sommet.
 *
 * Les deux découpes réutilisent `clipPolygonToBox` (Weiler-Atherton sur un rectangle,
 * `src/scene/buildings/clip.ts`) : un polygone concave qui sort et rentre donne plusieurs
 * morceaux fermés, sans arête aller-retour le long du bord ; un trou coupé par le bord
 * devient une encoche.
 *
 * - **Proche / lointain** : dans le plan de la facette, avec pour coordonnées
 *   (profondeur, position le long de l'autre axe du plan) ; les plans de coupe y sont
 *   deux droites `profondeur = near` et `profondeur = far`, bords d'un rectangle.
 * - **Bords du cadre** : en coordonnées normalisées, sur le carré [−1, 1]², après la
 *   projection (tous les points sont alors devant la caméra : la projection garde les
 *   droites et le sens de parcours).
 *
 * Un sommet créé par la découpe (sur un bord du cadre, un coin) reçoit la profondeur
 * exacte du plan de la facette sous ce point.
 *
 * Module pur, sans WebGL.
 */
import type { FootprintPolygon } from '../../data/buildings';
import type { ScenePoint } from '../../geo/sceneAxes';
import { clipPolygonToBox } from '../buildings';
import type { SceneFacet } from './merge';
import { ringArea } from './rings';
import { OUT_FAR, OUT_NEAR, type ExportView, type ViewPoint } from './view';

/** Sommet d'un polygone sur la pièce : position (mm, origine en haut à gauche) et profondeur (m). */
export interface PiecePoint {
  /** Vers la droite de la pièce (mm). */
  readonly x: number;
  /** Vers le bas de la pièce (mm). */
  readonly y: number;
  /** Distance à la caméra le long du regard (m). */
  readonly depth: number;
}

/** Un morceau projeté d'une facette. */
export interface ProjectedPiece {
  readonly outer: PiecePoint[];
  readonly holes: PiecePoint[][];
  readonly depth: { readonly min: number; readonly max: number; readonly mean: number };
  /** Aire sur la pièce (mm²). */
  readonly areaMm2: number;
  /** Vrai si la facette a été découpée (proche, lointain ou bords du cadre). */
  readonly clipped: boolean;
}

/** Point 2D qui garde son sommet d'origine (les découpes renvoient les points non coupés tels quels). */
interface Tagged {
  readonly x: number;
  readonly y: number;
  readonly src?: ScenePoint;
  readonly depth?: number;
}

type Polygon3 = { readonly outer: readonly ScenePoint[]; readonly holes: readonly (readonly ScenePoint[])[] };

const dot = (a: ScenePoint, b: ScenePoint): number => a.x * b.x + a.y * b.y + a.z * b.z;

/** Aire (mm²) sous laquelle un morceau est ignoré (miette de découpe). */
const MIN_AREA_MM2 = 1e-6;

/** Découpe par les plans proche et lointain, dans le plan de la facette. */
function clipDepth(f: SceneFacet, view: ExportView): Polygon3[] {
  const n = f.normal;
  const dir = view.direction;
  const cam = view.position;
  const depthOf = (p: ScenePoint): number => (p.x - cam.x) * dir.x + (p.y - cam.y) * dir.y + (p.z - cam.z) * dir.z;
  // Pente de la profondeur dans le plan : g = dir − (dir · n) n.
  const dn = dot(dir, n);
  const gx = dir.x - dn * n.x;
  const gy = dir.y - dn * n.y;
  const gz = dir.z - dn * n.z;
  const gl = Math.hypot(gx, gy, gz);
  const o = f.outer[0]!;
  if (gl < 1e-9) {
    // Plan face à la caméra : profondeur constante.
    const d = depthOf(o);
    return d > view.near && d < view.far ? [f] : [];
  }
  const e1 = { x: gx / gl, y: gy / gl, z: gz / gl };
  const e2 = { x: n.y * e1.z - n.z * e1.y, y: n.z * e1.x - n.x * e1.z, z: n.x * e1.y - n.y * e1.x };
  const d0 = depthOf(o);
  let span = 1;
  const to2 = (p: ScenePoint): Tagged => {
    const q = (p.x - o.x) * e2.x + (p.y - o.y) * e2.y + (p.z - o.z) * e2.z;
    span = Math.max(span, Math.abs(q));
    return { x: depthOf(p), y: q, src: p };
  };
  const polygon: FootprintPolygon = { outer: f.outer.map(to2), holes: f.holes.map((h) => h.map(to2)) };
  const back = (t: Tagged): ScenePoint => {
    if (t.src) return t.src;
    const s = (t.x - d0) / gl;
    return { x: o.x + e1.x * s + e2.x * t.y, y: o.y + e1.y * s + e2.y * t.y, z: o.z + e1.z * s + e2.z * t.y };
  };
  return clipPolygonToBox(polygon, { minX: view.near, maxX: view.far, minY: -2 * span, maxY: 2 * span }).map((piece) => ({
    outer: piece.outer.map((p) => back(p as Tagged)),
    holes: piece.holes.map((h) => h.map((p) => back(p as Tagged))),
  }));
}

/** Morceaux sur la pièce d'une facette vue (aucun si elle est hors du volume de vue). */
export function projectFacet(f: SceneFacet, view: ExportView): ProjectedPiece[] {
  const q: ViewPoint = { x: 0, y: 0, depth: 0 };
  let all = ~0;
  let any = 0;
  for (const ring of [f.outer, ...f.holes]) {
    for (const p of ring) {
      const code = view.outcode(view.toView(p.x, p.y, p.z, q));
      all &= code;
      any |= code;
    }
  }
  if (all !== 0) return [];
  let polygons: Polygon3[] = [f];
  let clipped = false;
  if (any & (OUT_NEAR | OUT_FAR)) {
    polygons = clipDepth(f, view);
    clipped = true;
  }
  const offset = dot(f.normal, f.outer[0]!);
  const pieces: ProjectedPiece[] = [];
  for (const polygon of polygons) {
    let outside = false;
    const toNdc = (p: ScenePoint): Tagged => {
      view.toView(p.x, p.y, p.z, q);
      const ndc = view.toNdc(q);
      if (ndc.x < -1 || ndc.x > 1 || ndc.y < -1 || ndc.y > 1) outside = true;
      return { x: ndc.x, y: ndc.y, depth: q.depth };
    };
    const ndc: FootprintPolygon = { outer: polygon.outer.map(toNdc), holes: polygon.holes.map((h) => h.map(toNdc)) };
    const parts = outside ? clipPolygonToBox(ndc, { minX: -1, minY: -1, maxX: 1, maxY: 1 }) : [ndc];
    for (const part of parts) {
      const piece = toPiece(part, view, f.normal, offset, clipped || outside);
      if (piece) pieces.push(piece);
    }
  }
  return pieces;
}

/** Un morceau en coordonnées normalisées → sur la pièce (mm), avec les profondeurs. */
function toPiece(part: FootprintPolygon, view: ExportView, normal: ScenePoint, offset: number, clipped: boolean): ProjectedPiece | null {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let count = 0;
  const convert = (ring: readonly Tagged[]): PiecePoint[] =>
    ring.map((t) => {
      let depth = t.depth;
      if (depth === undefined) {
        // Point créé par la découpe : profondeur du plan de la facette sous ce point.
        const d = view.depthOnPlane(t.x, t.y, normal, offset);
        depth = Math.min(view.far, Math.max(view.near, d ?? view.near));
      }
      min = Math.min(min, depth);
      max = Math.max(max, depth);
      sum += depth;
      count++;
      const mm = view.ndcToMm(t.x, t.y);
      return { x: mm.x, y: mm.y, depth };
    });
  const outer = convert(part.outer as readonly Tagged[]);
  const holes = part.holes.map((h) => convert(h as readonly Tagged[]));
  // Sur la pièce, l'axe y descend : un contour trigonométrique à l'écran a une aire signée négative.
  const areaMm2 = -ringArea(outer) - holes.reduce((s, h) => s + ringArea(h), 0);
  if (!(areaMm2 > MIN_AREA_MM2) || outer.length < 3) return null;
  return { outer, holes, depth: { min, max, mean: sum / count }, areaMm2, clipped };
}
