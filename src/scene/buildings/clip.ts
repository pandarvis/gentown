/**
 * Découpe des emprises par le rectangle de la zone : la ville se lit comme un bloc net,
 * comme une maquette, sans bâtiment qui dépasse au bord.
 *
 * Méthode (Weiler-Atherton réduit à une fenêtre rectangulaire, convexe) :
 * 1. chaque anneau (contour trigonométrique, cours horaires : l'intérieur est toujours à
 *    gauche) est coupé en **chaînes** : morceaux d'anneau à l'intérieur du rectangle, qui
 *    entrent par un point du bord et sortent par un autre ;
 * 2. les chaînes sont recousues le long du bord du rectangle, parcouru dans le sens
 *    trigonométrique : de la sortie d'une chaîne, on suit le bord (coins compris) jusqu'à
 *    l'entrée la plus proche. Chaque anneau recousu est le contour d'un morceau ;
 * 3. les anneaux entièrement dedans sont gardés tels quels (les cours vont dans le
 *    morceau qui les contient), ceux entièrement dehors disparaissent ; un bâtiment qui
 *    couvre toute la zone devient le rectangle.
 *
 * Contrairement à Sutherland-Hodgman, une emprise concave qui sort et rentre plusieurs
 * fois donne plusieurs morceaux séparés, sans arête aller-retour le long du bord.
 * Les points sur le bord comptent comme dehors : un côté posé sur le bord est refait par
 * le recousage, un sommet qui touche le bord donne une sortie et une entrée confondues.
 *
 * Module pur, sans three.js.
 */
import { pointInRing, signedArea } from '../../data/buildings/geometry';
import type { FootprintPolygon, Ring } from '../../data/buildings';
import type { LocalBBox, LocalPoint } from '../../geo/types';

/** Paramètre de segment (sans unité) en dessous duquel on prend l'extrémité elle-même. */
const T_EPSILON = 1e-9;

/** Distance (m) sous laquelle deux points sont confondus. */
const POINT_EPSILON_M = 1e-7;

/** Écart d'arrondi (m) sous lequel un point de coupe est collé au bord. */
const SNAP_M = 1e-9;

/** Une chaîne : morceau d'anneau dans le rectangle, du bord (entrée) au bord (sortie). */
interface Chain {
  readonly points: LocalPoint[];
  /** Position de l'entrée, de la sortie, le long du bord (m, sens trigonométrique). */
  readonly entry: number;
  readonly exit: number;
  used: boolean;
}

/** Rectangle et son périmètre, avec les fonctions de bord. */
class ClipWindow {
  readonly width: number;
  readonly height: number;
  readonly perimeter: number;
  /** Coins dans le sens trigonométrique, avec leur position le long du bord. */
  readonly corners: readonly { readonly point: LocalPoint; readonly at: number }[];

  constructor(readonly box: LocalBBox) {
    const { minX, minY, maxX, maxY } = box;
    this.width = maxX - minX;
    this.height = maxY - minY;
    this.perimeter = 2 * (this.width + this.height);
    this.corners = [
      { point: { x: minX, y: minY }, at: 0 },
      { point: { x: maxX, y: minY }, at: this.width },
      { point: { x: maxX, y: maxY }, at: this.width + this.height },
      { point: { x: minX, y: maxY }, at: 2 * this.width + this.height },
    ];
  }

  /** Strictement à l'intérieur (un point du bord est dehors). */
  inside(p: LocalPoint): boolean {
    const { minX, minY, maxX, maxY } = this.box;
    return p.x > minX && p.x < maxX && p.y > minY && p.y < maxY;
  }

  /**
   * Point ramené dans le rectangle fermé et collé au bord s'il en est à un arrondi près :
   * les points de coupe sont exactement sur le bord.
   */
  clamp(p: LocalPoint): LocalPoint {
    const { minX, minY, maxX, maxY } = this.box;
    const snap = (v: number, min: number, max: number): number =>
      v <= min + SNAP_M ? min : v >= max - SNAP_M ? max : v;
    const x = snap(p.x, minX, maxX);
    const y = snap(p.y, minY, maxY);
    return x === p.x && y === p.y ? p : { x, y };
  }

  /** Position d'un point du bord le long du périmètre (côté le plus proche). */
  along(p: LocalPoint): number {
    const { minX, minY, maxX, maxY } = this.box;
    const bottom = Math.abs(p.y - minY);
    const right = Math.abs(p.x - maxX);
    const top = Math.abs(p.y - maxY);
    const left = Math.abs(p.x - minX);
    const nearest = Math.min(bottom, right, top, left);
    if (nearest === bottom) return p.x - minX;
    if (nearest === right) return this.width + (p.y - minY);
    if (nearest === top) return this.width + this.height + (maxX - p.x);
    return 2 * this.width + this.height + (maxY - p.y);
  }

  /** Distance le long du bord, dans le sens trigonométrique, de `from` à `to` (dans [0, P[). */
  forward(from: number, to: number): number {
    const d = (((to - from) % this.perimeter) + this.perimeter) % this.perimeter;
    // Même point à l'arrondi près : pas un tour complet.
    return d > this.perimeter - POINT_EPSILON_M ? 0 : d;
  }

  /**
   * Partie du segment [a, b] dans le rectangle fermé (Liang-Barsky) : paramètres
   * `[t0, t1]`, ou `null` si le segment ne le touche pas.
   */
  clipSegment(a: LocalPoint, b: LocalPoint): [number, number] | null {
    const { minX, minY, maxX, maxY } = this.box;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    let t0 = 0;
    let t1 = 1;
    const p = [-dx, dx, -dy, dy];
    const q = [a.x - minX, maxX - a.x, a.y - minY, maxY - a.y];
    for (let k = 0; k < 4; k++) {
      const pk = p[k]!;
      const qk = q[k]!;
      if (pk === 0) {
        if (qk < 0) return null;
        continue;
      }
      const r = qk / pk;
      if (pk < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
    }
    return t0 <= t1 ? [t0, t1] : null;
  }

  /** Point du segment au paramètre `t`, ramené dans le rectangle ; extrémités exactes. */
  pointAt(a: LocalPoint, b: LocalPoint, t: number): LocalPoint {
    if (t <= T_EPSILON) return this.clamp(a);
    if (t >= 1 - T_EPSILON) return this.clamp(b);
    return this.clamp({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
}

/** Ce que donne un anneau : entièrement dedans, ou des chaînes (éventuellement aucune). */
type RingCut = { readonly inside: true } | { readonly inside: false; readonly chains: Chain[] };

function makeChain(win: ClipWindow, points: LocalPoint[]): Chain {
  return {
    points,
    entry: win.along(points[0]!),
    exit: win.along(points[points.length - 1]!),
    used: false,
  };
}

/** Coupe un anneau en chaînes intérieures au rectangle. */
function cutRing(win: ClipWindow, ring: Ring): RingCut {
  const n = ring.length;
  const flags = ring.map((p) => win.inside(p));
  const start = flags.indexOf(false);
  if (start < 0) return { inside: true };

  const chains: Chain[] = [];
  let current: LocalPoint[] | null = null;
  // On part d'un sommet dehors : aucune chaîne n'est à cheval sur le début de l'anneau.
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    const j = (i + 1) % n;
    const a = ring[i]!;
    const b = ring[j]!;
    const aIn = flags[i]!;
    const bIn = flags[j]!;
    if (aIn && bIn) {
      current!.push(b);
    } else if (aIn) {
      // Sortie : a est strictement dedans, le segment touche donc le rectangle.
      const t1 = win.clipSegment(a, b)?.[1] ?? 0;
      current!.push(win.pointAt(a, b, t1));
      chains.push(makeChain(win, current!));
      current = null;
    } else if (bIn) {
      const t0 = win.clipSegment(a, b)?.[0] ?? 1;
      current = [win.pointAt(a, b, t0), b];
    } else {
      // Deux sommets dehors : le côté peut traverser le rectangle (coin coupé).
      const span = win.clipSegment(a, b);
      if (!span || span[1] - span[0] <= T_EPSILON) continue;
      const p0 = win.pointAt(a, b, span[0]);
      const p1 = win.pointAt(a, b, span[1]);
      // Un côté posé sur le bord n'est pas une traversée : le recousage le refait.
      if (!win.inside({ x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 })) continue;
      chains.push(makeChain(win, [p0, p1]));
    }
  }
  return { inside: false, chains };
}

function samePoint(a: LocalPoint, b: LocalPoint): boolean {
  return Math.abs(a.x - b.x) <= POINT_EPSILON_M && Math.abs(a.y - b.y) <= POINT_EPSILON_M;
}

/** Vrai si le point est sur le bord du rectangle. */
function onEdge(win: ClipWindow, p: LocalPoint): boolean {
  const { minX, minY, maxX, maxY } = win.box;
  return p.x === minX || p.x === maxX || p.y === minY || p.y === maxY;
}

/**
 * Nettoie un anneau recousu : points confondus fusionnés, points du bord alignés avec
 * leurs voisins retirés (un mur de coupe d'un seul tenant par côté).
 */
function cleanRing(win: ClipWindow, points: LocalPoint[]): LocalPoint[] {
  const ring: LocalPoint[] = [];
  for (const p of points) {
    if (ring.length === 0 || !samePoint(ring[ring.length - 1]!, p)) ring.push(p);
  }
  while (ring.length > 1 && samePoint(ring[0]!, ring[ring.length - 1]!)) ring.pop();
  let changed = true;
  while (changed && ring.length > 3) {
    changed = false;
    for (let i = 0; i < ring.length && ring.length > 3; i++) {
      const p = ring[i]!;
      if (!onEdge(win, p)) continue;
      const prev = ring[(i + ring.length - 1) % ring.length]!;
      const next = ring[(i + 1) % ring.length]!;
      const sameX = prev.x === p.x && next.x === p.x;
      const sameY = prev.y === p.y && next.y === p.y;
      if (sameX || sameY) {
        ring.splice(i, 1);
        changed = true;
        i--;
      }
    }
  }
  return ring;
}

/** Recoud les chaînes le long du bord : un anneau trigonométrique par morceau. */
function stitch(win: ClipWindow, chains: Chain[]): LocalPoint[][] {
  const rings: LocalPoint[][] = [];
  for (const first of chains) {
    if (first.used) continue;
    const points: LocalPoint[] = [];
    let chain = first;
    // Au plus une visite par chaîne : garde-fou contre une boucle sans fin.
    for (let guard = 0; guard <= chains.length; guard++) {
      chain.used = true;
      points.push(...chain.points);
      let next: Chain = first;
      let best = win.forward(chain.exit, first.entry);
      for (const candidate of chains) {
        if (candidate.used) continue;
        const d = win.forward(chain.exit, candidate.entry);
        if (d < best) {
          best = d;
          next = candidate;
        }
      }
      // Coins du rectangle passés entre la sortie et l'entrée suivante.
      const corners = win.corners
        .map((corner) => ({ corner, d: win.forward(chain.exit, corner.at) }))
        .filter(({ d }) => d > POINT_EPSILON_M && d < best - POINT_EPSILON_M)
        .sort((u, v) => u.d - v.d);
      for (const { corner } of corners) points.push(corner.point);
      if (next === first) break;
      chain = next;
    }
    const ring = cleanRing(win, points);
    if (ring.length >= 3 && signedArea(ring) > 0) rings.push(ring);
  }
  return rings;
}

/** Vrai si toute l'emprise est dans le rectangle (rien à découper). */
function footprintInside(win: ClipWindow, footprint: readonly FootprintPolygon[]): boolean {
  return footprint.every(({ outer }) => outer.every((p) => win.inside(p)));
}

/** Découpe un polygone (contour et cours) par le rectangle : zéro, un ou plusieurs morceaux. */
export function clipPolygonToBox(polygon: FootprintPolygon, box: LocalBBox): FootprintPolygon[] {
  return clipWith(new ClipWindow(box), polygon);
}

function clipWith(win: ClipWindow, polygon: FootprintPolygon): FootprintPolygon[] {
  const outerCut = cutRing(win, polygon.outer);
  if (outerCut.inside) return [polygon]; // les cours sont dans le contour, donc dedans aussi

  const chains = [...outerCut.chains];
  const insideHoles: Ring[] = [];
  /** Cours sans chaîne qui entourent tout le rectangle. */
  let rectangleInHole = false;
  const center = { x: (win.box.minX + win.box.maxX) / 2, y: (win.box.minY + win.box.maxY) / 2 };
  for (const hole of polygon.holes) {
    const cut = cutRing(win, hole);
    if (cut.inside) insideHoles.push(hole);
    else if (cut.chains.length > 0) chains.push(...cut.chains);
    else if (pointInRing(center, hole)) rectangleInHole = true;
  }

  let outers: LocalPoint[][];
  if (chains.length > 0) {
    outers = stitch(win, chains);
  } else if (!rectangleInHole && pointInRing(center, polygon.outer)) {
    // Le bâtiment couvre toute la zone.
    outers = [win.corners.map((c) => c.point)];
  } else {
    return [];
  }

  const pieces = outers.map((outer) => ({ outer, holes: [] as Ring[] }));
  for (const hole of insideHoles) {
    const piece = pieces.find(({ outer }) => pointInRing(hole[0]!, outer));
    piece?.holes.push(hole);
  }
  return pieces;
}

/** Résultat de `clipFootprint`. */
export interface ClippedFootprint {
  /** Morceaux dans le rectangle (contours trigonométriques, cours horaires). */
  readonly polygons: FootprintPolygon[];
  /** Vrai si l'emprise dépassait du rectangle et a été découpée. */
  readonly clipped: boolean;
}

/**
 * Découpe une emprise par le rectangle `box` (repère local). Une emprise entièrement
 * dedans est renvoyée telle quelle (`clipped: false`) ; entièrement dehors, elle ne
 * donne aucun morceau.
 */
export function clipFootprint(footprint: readonly FootprintPolygon[], box: LocalBBox): ClippedFootprint {
  const win = new ClipWindow(box);
  if (footprintInside(win, footprint)) return { polygons: [...footprint], clipped: false };
  return { polygons: footprint.flatMap((polygon) => clipWith(win, polygon)), clipped: true };
}
