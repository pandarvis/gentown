/**
 * La caméra du cadrage (`cameraFromExportFrame`) réduite à ce dont l'export a besoin :
 * passage scène → repère de la caméra, profondeur, coordonnées normalisées, position en
 * millimètres sur la pièce, plans du volume de vue.
 *
 * Profondeur : distance le long du regard, depuis la caméra (m), en perspective comme en
 * orthographique (`−z` dans le repère de la caméra). C'est elle qui est bornée par
 * `near` et `far`.
 *
 * Module pur, sans WebGL.
 */
import { cameraFromExportFrame, type ExportFrame } from '../exportFrame';
import type { ScenePoint } from '../../geo/sceneAxes';

/** Plans du volume de vue (bits d'un « code de sortie »). */
export const OUT_LEFT = 1;
export const OUT_RIGHT = 2;
export const OUT_BOTTOM = 4;
export const OUT_TOP = 8;
export const OUT_NEAR = 16;
export const OUT_FAR = 32;

/** Point dans le repère de la caméra : `x` à droite, `y` en haut, `depth` le long du regard (m). */
export interface ViewPoint {
  x: number;
  y: number;
  depth: number;
}

/** Caméra de l'export, prête pour le calcul. */
export class ExportView {
  readonly ortho: boolean;
  readonly near: number;
  readonly far: number;
  readonly widthMm: number;
  readonly heightMm: number;
  /** Position de la caméra (scène, m). */
  readonly position: ScenePoint;
  /** Regard (scène, unitaire). */
  readonly direction: ScenePoint;
  /** Matrice scène → caméra (colonnes, comme three.js). */
  private readonly v: Float64Array;
  /** Matrice de projection (colonnes). */
  private readonly p: Float64Array;

  constructor(readonly frame: ExportFrame) {
    const camera = cameraFromExportFrame(frame);
    this.ortho = frame.camera.projection === 'orthographique';
    this.near = frame.camera.near;
    this.far = frame.camera.far;
    this.widthMm = frame.format.widthMm;
    this.heightMm = frame.format.heightMm;
    this.v = Float64Array.from(camera.matrixWorldInverse.elements);
    this.p = Float64Array.from(camera.projectionMatrix.elements);
    const w = camera.matrixWorld.elements;
    this.position = { x: w[12]!, y: w[13]!, z: w[14]! };
    const len = Math.hypot(w[8]!, w[9]!, w[10]!);
    this.direction = { x: -w[8]! / len, y: -w[9]! / len, z: -w[10]! / len };
  }

  /** Scène → repère de la caméra. */
  toView(x: number, y: number, z: number, out: ViewPoint = { x: 0, y: 0, depth: 0 }): ViewPoint {
    const v = this.v;
    out.x = v[0]! * x + v[4]! * y + v[8]! * z + v[12]!;
    out.y = v[1]! * x + v[5]! * y + v[9]! * z + v[13]!;
    out.depth = -(v[2]! * x + v[6]! * y + v[10]! * z + v[14]!);
    return out;
  }

  /** Direction de la scène → repère de la caméra (rotation seule). */
  directionToView(d: ScenePoint): { x: number; y: number; z: number } {
    const v = this.v;
    return {
      x: v[0]! * d.x + v[4]! * d.y + v[8]! * d.z,
      y: v[1]! * d.x + v[5]! * d.y + v[9]! * d.z,
      z: v[2]! * d.x + v[6]! * d.y + v[10]! * d.z,
    };
  }

  /** Plans du volume de vue que le point (repère caméra) ne respecte pas (0 : dedans). */
  outcode(q: ViewPoint): number {
    const p = this.p;
    const z = -q.depth;
    const cx = p[0]! * q.x + p[4]! * q.y + p[8]! * z + p[12]!;
    const cy = p[1]! * q.x + p[5]! * q.y + p[9]! * z + p[13]!;
    const w = p[3]! * q.x + p[7]! * q.y + p[11]! * z + p[15]!;
    let code = 0;
    if (cx < -w) code |= OUT_LEFT;
    if (cx > w) code |= OUT_RIGHT;
    if (cy < -w) code |= OUT_BOTTOM;
    if (cy > w) code |= OUT_TOP;
    if (q.depth < this.near) code |= OUT_NEAR;
    if (q.depth > this.far) code |= OUT_FAR;
    return code;
  }

  /** Coordonnées normalisées (x, y ∈ [−1, 1] : le cadre) d'un point devant la caméra. */
  toNdc(q: ViewPoint): { x: number; y: number } {
    const p = this.p;
    const z = -q.depth;
    const cx = p[0]! * q.x + p[4]! * q.y + p[8]! * z + p[12]!;
    const cy = p[1]! * q.x + p[5]! * q.y + p[9]! * z + p[13]!;
    const w = p[3]! * q.x + p[7]! * q.y + p[11]! * z + p[15]!;
    return { x: cx / w, y: cy / w };
  }

  /** Coordonnées normalisées → millimètres sur la pièce (origine en haut à gauche). */
  ndcToMm(x: number, y: number): { x: number; y: number } {
    return { x: ((x + 1) / 2) * this.widthMm, y: ((1 - y) / 2) * this.heightMm };
  }

  /** Millimètres sur la pièce → coordonnées normalisées. */
  mmToNdc(x: number, y: number): { x: number; y: number } {
    return { x: (2 * x) / this.widthMm - 1, y: 1 - (2 * y) / this.heightMm };
  }

  /**
   * « Proximité » du plan `normal · P = offset` (scène) en chaque point de la pièce :
   * coefficients `(a, b, c)` tels que `k(x, y) = a·x + b·y + c` (x, y en mm sur la pièce)
   * **croît vers la caméra**. `k` est exactement affine sur la pièce : `−profondeur` en
   * orthographique, `1 / profondeur` en perspective (l'inverse de la profondeur d'un plan
   * est affine en coordonnées écran). Deux plans se comparent donc point par point par une
   * différence affine : la frontière « devant / derrière » est une droite sur la pièce.
   * `null` si le plan est vu exactement par la tranche.
   */
  planeNearness(normal: ScenePoint, offset: number): { a: number; b: number; c: number } | null {
    const n = this.directionToView(normal);
    const v = this.v;
    const c = offset + n.x * v[12]! + n.y * v[13]! + n.z * v[14]!;
    const p = this.p;
    // ndcX = 2x / W − 1 ; ndcY = 1 − 2y / H.
    const ax = 2 / this.widthMm;
    const ay = -2 / this.heightMm;
    if (this.ortho) {
      if (Math.abs(n.z) < 1e-12) return null;
      // X = (ndcX − p12) / p0 ; Y = (ndcY − p13) / p5 ; depth = (n.x X + n.y Y − c) / n.z.
      const kx = n.x / (p[0]! * n.z);
      const ky = n.y / (p[5]! * n.z);
      const k0 = (n.x * (-1 - p[12]!)) / (p[0]! * n.z) + (n.y * (1 - p[13]!)) / (p[5]! * n.z) - c / n.z;
      return { a: -kx * ax, b: -ky * ay, c: -k0 };
    }
    if (Math.abs(c) < 1e-12) return null;
    // 1 / depth = (n.x rx + n.y ry − n.z) / c, rx = (ndcX + p8) / p0, ry = (ndcY + p9) / p5.
    const kx = n.x / (p[0]! * c);
    const ky = n.y / (p[5]! * c);
    const k0 = (n.x * (-1 + p[8]!)) / (p[0]! * c) + (n.y * (1 + p[9]!)) / (p[5]! * c) - n.z / c;
    return { a: kx * ax, b: ky * ay, c: k0 };
  }

  /**
   * Profondeur, au point `(x, y)` du cadre (coordonnées normalisées), du plan
   * `normal · P = offset` (scène). `null` si le plan est vu par la tranche.
   */
  depthOnPlane(ndcX: number, ndcY: number, normal: ScenePoint, offset: number): number | null {
    // Plan dans le repère de la caméra : n' · P' = c', avec P' = V · P.
    const n = this.directionToView(normal);
    const v = this.v;
    // c' = offset + n' · t, où t est la translation de V (V = [R | t], n' = R n).
    const c = offset + n.x * v[12]! + n.y * v[13]! + n.z * v[14]!;
    const p = this.p;
    if (this.ortho) {
      // x' = (ndc − p12) / p0 ; y' = (ndc − p13) / p5 ; z' = −depth.
      const x = (ndcX - p[12]!) / p[0]!;
      const y = (ndcY - p[13]!) / p[5]!;
      if (Math.abs(n.z) < 1e-12) return null;
      return (n.x * x + n.y * y - c) / n.z;
    }
    // Perspective (sans décalage) : x' = (ndc + p8) · depth / p0 ; y' = (ndc + p9) · depth / p5.
    const rx = (ndcX + p[8]!) / p[0]!;
    const ry = (ndcY + p[9]!) / p[5]!;
    const denom = n.x * rx + n.y * ry - n.z;
    if (Math.abs(denom) < 1e-12) return null;
    return c / denom;
  }
}
