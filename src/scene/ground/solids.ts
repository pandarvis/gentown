/**
 * Volumes fermés à facettes planes pour les ponts : prismes droits (piles, avant-becs,
 * parapets, culées) et tympans d'arche (maçonnerie entre le tablier et l'intrados).
 *
 * Chaque volume est **fermé** : chaque arête est partagée par exactement deux triangles,
 * parcourue dans les deux sens (normales vers l'extérieur). Les faces sont des triangles
 * ou des quadrilatères plans coupés en deux triangles : facettes planes, prêtes pour
 * l'export SVG. Module pur, sans WebGL.
 */
import { localToScene, type ScenePoint } from '../../geo/sceneAxes';
import type { LocalPoint } from '../../geo/types';
import { TriangleBuffer, UP } from './mesh';

/** Direction « vers le bas » de la scène. */
export const DOWN: ScenePoint = { x: 0, y: -1, z: 0 };

/** Vecteur de scène d'un déplacement local (`dx` est, `dy` nord, `up` altitude). */
export function sceneVector(dx: number, dy: number, up = 0): ScenePoint {
  return { x: dx, y: up, z: 0 - dy };
}

function signedArea(ring: readonly LocalPoint[]): number {
  let twice = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % n]!;
    twice += p.x * q.y - q.x * p.y;
  }
  return twice / 2;
}

/**
 * Prisme droit d'emprise convexe `footprint` (au moins trois points, dans un sens
 * quelconque) : fond horizontal à `bottom`, dessus à `top` (une altitude commune, ou une
 * par sommet : dessus incliné, coupé en triangles plans).
 */
export function addPrism(
  out: TriangleBuffer,
  footprint: readonly LocalPoint[],
  bottom: number,
  top: number | readonly number[],
): void {
  const n = footprint.length;
  if (n < 3) return;
  const ring = signedArea(footprint) >= 0 ? footprint : [...footprint].reverse();
  const tops =
    typeof top === 'number' ? ring.map(() => top) : signedArea(footprint) >= 0 ? top : [...top].reverse();
  const b = ring.map((p) => localToScene(p, bottom));
  const t = ring.map((p, i) => localToScene(p, tops[i]!));
  for (let k = 1; k + 1 < n; k++) {
    out.add(b[0]!, b[k]!, b[k + 1]!, DOWN);
    out.add(t[0]!, t[k]!, t[k + 1]!, UP);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const p = ring[i]!;
    const q = ring[j]!;
    // Anneau dans le sens trigonométrique : l'extérieur est à droite de chaque arête.
    const facing = sceneVector(q.y - p.y, -(q.x - p.x));
    out.addQuad(b[i]!, b[j]!, t[j]!, t[i]!, facing);
  }
}

/**
 * Repère d'une travée : origine `origin` (repère local), axe horizontal unitaire `axis`
 * le long du pont ; `side` est la normale gauche. Un point de la travée est donné par
 * son abscisse `t` le long de l'axe et son décalage `w` vers la gauche.
 */
export interface SpanFrame {
  readonly origin: LocalPoint;
  readonly axis: LocalPoint;
}

/** Point local d'abscisse `t` et de décalage latéral `w` (gauche positive). */
export function framePoint(frame: SpanFrame, t: number, w: number): LocalPoint {
  const { origin, axis } = frame;
  return { x: origin.x + axis.x * t - axis.y * w, y: origin.y + axis.y * t + axis.x * w };
}

/** Emprise rectangulaire `[t0, t1] × [−halfWidth, +halfWidth]` dans le repère. */
export function frameRectangle(frame: SpanFrame, t0: number, t1: number, halfWidth: number): LocalPoint[] {
  return [
    framePoint(frame, t0, -halfWidth),
    framePoint(frame, t1, -halfWidth),
    framePoint(frame, t1, halfWidth),
    framePoint(frame, t0, halfWidth),
  ];
}

/** Point du profil d'une arche : abscisse `t` dans la travée, altitude de scène `y`. */
export interface ProfilePoint {
  readonly t: number;
  readonly y: number;
}

/**
 * Tympan d'arche : volume de maçonnerie entre le dessous du tablier (`top(t)`, linéaire
 * en `t`) et l'intrados `profile` (de la naissance gauche à la naissance droite, `t`
 * croissant), sur toute la largeur `[−halfWidth, +halfWidth]`.
 *
 * Faces : tête amont et tête aval (trapèzes verticaux, un par segment d'arc), intrados
 * (un quadrilatère par segment), dessus (sous le tablier) et les deux bouts verticaux
 * (contre les piles ou les culées).
 */
export function addSpandrel(
  out: TriangleBuffer,
  frame: SpanFrame,
  halfWidth: number,
  profile: readonly ProfilePoint[],
  top: (t: number) => number,
): void {
  if (profile.length < 2) return;
  const first = profile[0]!;
  const last = profile[profile.length - 1]!;
  const center = { t: (first.t + last.t) / 2, y: Math.min(first.y, last.y) };
  const at = (t: number, w: number, y: number): ScenePoint => localToScene(framePoint(frame, t, w), y);
  const side = sceneVector(-frame.axis.y, frame.axis.x);
  const along = sceneVector(frame.axis.x, frame.axis.y);
  const against = sceneVector(-frame.axis.x, -frame.axis.y);
  const opposite = sceneVector(frame.axis.y, -frame.axis.x);

  for (let j = 0; j + 1 < profile.length; j++) {
    const p = profile[j]!;
    const q = profile[j + 1]!;
    for (const [w, facing] of [
      [halfWidth, side],
      [-halfWidth, opposite],
    ] as const) {
      out.addQuad(at(p.t, w, top(p.t)), at(q.t, w, top(q.t)), at(q.t, w, q.y), at(p.t, w, p.y), facing);
    }
    // Intrados : vers le centre de l'arche, au niveau des naissances (en dessous).
    const mt = (p.t + q.t) / 2;
    const my = (p.y + q.y) / 2;
    const dt = center.t - mt;
    const down = sceneVector(frame.axis.x * dt, frame.axis.y * dt, center.y - my - 1e-3);
    out.addQuad(at(p.t, halfWidth, p.y), at(q.t, halfWidth, q.y), at(q.t, -halfWidth, q.y), at(p.t, -halfWidth, p.y), down);
    out.addQuad(
      at(p.t, halfWidth, top(p.t)),
      at(q.t, halfWidth, top(q.t)),
      at(q.t, -halfWidth, top(q.t)),
      at(p.t, -halfWidth, top(p.t)),
      UP,
    );
  }
  for (const [p, facing] of [
    [first, against],
    [last, along],
  ] as const) {
    out.addQuad(at(p.t, halfWidth, p.y), at(p.t, -halfWidth, p.y), at(p.t, -halfWidth, top(p.t)), at(p.t, halfWidth, top(p.t)), facing);
  }
}

/** Forme d'arche : plein cintre (demi-cercle), brisée (deux arcs, pointe en clé), surbaissée (arc de cercle). */
export type ArchShape = 'plein-cintre' | 'brise' | 'surbaisse';

/** Flèche minimale d'une arche brisée, en demi-ouvertures ; en dessous, arc surbaissé. */
export const MIN_POINTED_RISE = 0.4;

/** Flèche de chaque moitié d'un arc brisé surbaissé, en fraction de sa corde. */
export const POINTED_SAGITTA = 0.12;

/** Profil d'une arche centré sur sa clé : `dx` de −a à +a, `dy` ≥ 0 au-dessus des naissances. */
export interface ArchProfile {
  /** Forme réellement construite (une arche trop basse pour sa forme devient surbaissée). */
  readonly shape: ArchShape;
  readonly points: readonly { readonly dx: number; readonly dy: number }[];
}

/**
 * Profil low poly d'une arche de demi-ouverture `a` et de flèche `rise` (hauteur de la
 * clé au-dessus des naissances), en `segments` segments (pair, au moins 2).
 *
 * - `plein-cintre` : demi-cercle, flèche = `a` ;
 * - `brise` : deux arcs de cercle qui se coupent en pointe à la clé. Flèche ≥ `a` : arcs
 *   centrés sur la ligne des naissances (tangents à la verticale aux naissances) ;
 *   flèche plus petite (arc brisé surbaissé) : chaque moitié est un arc tendu sur la
 *   corde naissance – clé (`POINTED_SAGITTA`) ;
 * - `surbaisse` : un arc de cercle passant par les naissances et la clé.
 *
 * Un plein cintre sans la place d'une demi-ouverture, ou une arche brisée de flèche
 * inférieure à `MIN_POINTED_RISE` demi-ouverture, devient surbaissé ; une flèche plus
 * grande que `a` pour un plein cintre est ramenée à `a`.
 */
export function archProfile(a: number, rise: number, shape: ArchShape, segments: number): ArchProfile {
  const n = Math.max(2, Math.round(segments / 2) * 2);
  let actual: ArchShape = shape;
  let h = rise;
  if (shape === 'plein-cintre') {
    // Tolérance : une flèche calculée égale à `a` à l'arrondi près reste un plein cintre.
    if (h >= a * (1 - 1e-6)) h = a;
    else actual = 'surbaisse';
  } else if (shape === 'brise' && h < a * MIN_POINTED_RISE) {
    actual = 'surbaisse';
  }
  const points: { dx: number; dy: number }[] = [];
  if (actual === 'brise' && h < a) {
    // Arc brisé surbaissé : chaque moitié est un arc de cercle tendu sur la corde
    // naissance – clé, de flèche `POINTED_SAGITTA` × corde, bombé vers l'extérieur.
    const chord = Math.hypot(a, h);
    const s = POINTED_SAGITTA * chord;
    const r = (chord * chord) / (8 * s) + s / 2;
    // Normale extérieure de la corde (−a, 0) → (0, h) : vers le haut et la gauche.
    const nx = -h / chord;
    const ny = a / chord;
    const cx = -a / 2 - nx * (r - s);
    const cy = h / 2 - ny * (r - s);
    const start = Math.atan2(0 - cy, -a - cx);
    let sweep = Math.atan2(h - cy, 0 - cx) - start;
    // Petit arc (côté bombé) : moins d'un demi-tour.
    if (sweep > Math.PI) sweep -= 2 * Math.PI;
    if (sweep < -Math.PI) sweep += 2 * Math.PI;
    const half: { dx: number; dy: number }[] = [];
    for (let k = 0; k <= n / 2; k++) {
      const theta = start + (sweep * k) / (n / 2);
      half.push({ dx: cx + r * Math.cos(theta), dy: cy + r * Math.sin(theta) });
    }
    half[0] = { dx: -a, dy: 0 };
    half[half.length - 1] = { dx: 0, dy: h };
    points.push(...half, ...half.slice(0, -1).reverse().map((p) => ({ dx: -p.dx, dy: p.dy })));
  } else if (actual === 'brise') {
    // Arc gauche centré en (c, 0) : il passe par (−a, 0) et par la clé (0, h).
    const c = (h * h - a * a) / (2 * a);
    const r = a + c;
    const end = Math.atan2(h, -c);
    const half: { dx: number; dy: number }[] = [];
    for (let k = 0; k <= n / 2; k++) {
      const theta = Math.PI + ((end - Math.PI) * k) / (n / 2);
      half.push({ dx: c + r * Math.cos(theta), dy: r * Math.sin(theta) });
    }
    half[0] = { dx: -a, dy: 0 };
    half[half.length - 1] = { dx: 0, dy: h };
    points.push(...half, ...half.slice(0, -1).reverse().map((p) => ({ dx: -p.dx, dy: p.dy })));
  } else {
    // Cercle de centre (0, h − r) passant par (±a, 0) et (0, h).
    const r = (a * a + h * h) / (2 * h);
    const start = Math.atan2(r - h, -a);
    const end = Math.PI - start;
    for (let k = 0; k <= n; k++) {
      const theta = start + ((end - start) * k) / n;
      points.push({ dx: r * Math.cos(theta), dy: h - r + r * Math.sin(theta) });
    }
    points[0] = { dx: -a, dy: 0 };
    points[n] = { dx: a, dy: 0 };
    points[n / 2] = { dx: 0, dy: h };
  }
  return { shape: actual, points };
}
