/**
 * Parties cachées : de facettes qui se recouvrent sur la pièce (`ExportFacet`) aux seules
 * parties visibles, sans aucun recouvrement.
 *
 * **Méthode** (exacte point par point, voir `README.md`) :
 *
 * 1. Pour chaque facette `A`, la « proximité » de son plan `k_A(x, y)` est une fonction
 *    **affine** de la position sur la pièce (`ExportView.planeNearness` : `−profondeur` en
 *    orthographique, `1 / profondeur` en perspective). Une autre facette `B` est devant `A`
 *    là où `k_B − k_A > 0` : un **demi-plan** de la pièce.
 * 2. Partie visible de `A` = `A − ⋃_B (B ∩ {B devant A})`, par opérations booléennes
 *    (Clipper, coordonnées entières au centième de mm ; par lots de 3 000 sommets
 *    d'occultants pour que chaque étape reste courte) : les volumes qui se recoupent
 *    (tourelle engagée dans un mur, toits mitoyens) sont donc traités exactement, sans
 *    dépendre d'un ordre de tri.
 * 3. **Élimination précoce** : seules les facettes dont la boîte recouvre celle de `A`
 *    (grille sur la pièce) et qui peuvent être devant (profondeur minimale) sont lues ;
 *    `B` entièrement devant sur la zone commune est prise telle quelle, entièrement
 *    derrière est ignorée (test aux quatre coins : la différence est affine) ; sinon,
 *    `B` est coupée par la droite « devant / derrière » (Sutherland-Hodgman).
 * 4. Les facettes sont traitées de l'avant vers l'arrière. La relation « devant » étant
 *    transitive point par point, une facette **entièrement cachée** ne sert plus
 *    d'occultant (ce qu'elle cacherait l'est déjà par ce qui la cache). Une facette plus
 *    petite que le seuil des miettes n'est pas découpée (il ne peut rien en rester).
 *
 * **Tolérances** : calcul booléen sur une grille de 0,01 mm (la précision du fichier) ;
 * deux plans à moins de `depthToleranceM` (1 mm) l'un de l'autre sont à égalité, départagés
 * par l'ordre d'entrée (la facette venue plus tard est devant : routes sur le relief) ;
 * miettes visibles et trous de moins de `minAreaMm2` (0,05 mm²) supprimés.
 *
 * Module pur, sans WebGL.
 */
import type { ExportFrame } from '../exportFrame';
import type { ExportFacet } from './collectFacets';
import { ClipperLib, type ExPolygons, type IntPath } from './clipper';
import { ExportView } from './view';

/** Un point sur la pièce (mm, origine en haut à gauche, y vers le bas). */
export interface MmPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Un morceau visible d'une facette : un contour fermé (premier point non répété) et ses
 * trous, aux centièmes de mm. Contour dans le sens trigonométrique tel qu'on le voit (aire
 * signée négative dans ce repère à y descendant), trous dans l'autre sens.
 */
export interface VisiblePiece {
  readonly outer: readonly MmPoint[];
  readonly holes: readonly (readonly MmPoint[])[];
  /** Aire (mm², trous déduits). */
  readonly areaMm2: number;
}

/** Une facette et ses morceaux visibles (au moins un). */
export interface VisibleFacet {
  readonly facet: ExportFacet;
  readonly pieces: readonly VisiblePiece[];
}

/** Réglages du calcul des parties cachées. */
export interface HiddenPartsOptions {
  /** Miettes : morceaux visibles et trous de moins de cette aire supprimés (mm², 0,05 par défaut). */
  readonly minAreaMm2?: number;
  /** Deux plans plus proches que cela sont à égalité (m, 0,001 par défaut). */
  readonly depthToleranceM?: number;
}

export const DEFAULT_HIDDEN_PARTS_OPTIONS: Required<HiddenPartsOptions> = {
  minAreaMm2: 0.05,
  depthToleranceM: 0.001,
};

/** Comptes et durée du calcul. */
export interface HiddenPartsStats {
  /** Facettes reçues. */
  readonly facets: number;
  /** Facettes dont il reste au moins un morceau visible. */
  readonly visibleFacets: number;
  /** Facettes entièrement cachées (ou réduites à des miettes). */
  readonly hiddenFacets: number;
  /** Morceaux visibles écrits. */
  readonly pieces: number;
  /** Morceaux de moins de `minAreaMm2` supprimés. */
  readonly crumbs: number;
  /** Trous de moins de `minAreaMm2` bouchés. */
  readonly filledHoles: number;
  /** Occultants lus (paires facette / facette devant elle en partie au moins). */
  readonly occluders: number;
  /** Dont opérations booléennes (Clipper), ms. */
  readonly booleanMs: number;
  /** Plus longue opération booléenne (ms) : ce que dure au plus une étape sans pause possible. */
  readonly slowestMs: number;
  readonly ms: number;
}

export interface HiddenPartsResult {
  /** Dans l'ordre des facettes reçues. */
  readonly facets: VisibleFacet[];
  readonly stats: HiddenPartsStats;
}

/** Unités de Clipper par millimètre : la grille de calcul est le centième de mm. */
export const CLIPPER_SCALE = 100;

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Coefficients affines `a·x + b·y + c`. */
interface Affine {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

/** Facette prête pour le calcul. */
interface Prepared {
  readonly index: number;
  /** Anneaux (mm) : contour puis trous. */
  readonly rings: MmPoint[][];
  /** Pour chaque anneau de `rings` : vrai pour un contour, faux pour un trou. */
  readonly outers: boolean[];
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly depthMin: number;
  readonly depthMax: number;
  readonly depthMean: number;
  readonly k: Affine | null;
  alive: boolean;
}

function bounds(rings: readonly (readonly MmPoint[])[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const ring of rings) {
    for (const p of ring) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
  }
  return { x0, y0, x1, y1 };
}

/** Plan moyen de la facette (normale, décalage moyen sur le contour 3D). */
function planeOf(facet: ExportFacet, view: ExportView): Affine | null {
  const n = facet.normal;
  const pts = facet.polygon3d.outer;
  if (pts.length === 0) return null;
  let offset = 0;
  for (const p of pts) offset += n.x * p.x + n.y * p.y + n.z * p.z;
  return view.planeNearness(n, offset / pts.length);
}

/** Anneau (mm) → chemin Clipper (entiers), sans doublons consécutifs. */
function toInt(ring: readonly MmPoint[]): IntPath {
  const out: IntPath = [];
  for (const p of ring) {
    const X = Math.round(p.x * CLIPPER_SCALE);
    const Y = Math.round(p.y * CLIPPER_SCALE);
    const last = out[out.length - 1];
    if (last && last.X === X && last.Y === Y) continue;
    out.push({ X, Y });
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (out.length > 1 && first && last && first.X === last.X && first.Y === last.Y) out.pop();
  return out;
}

/** Chemin Clipper → anneau (mm, centièmes exacts). */
function toMm(path: IntPath): MmPoint[] {
  return path.map((p) => ({ x: p.X / CLIPPER_SCALE, y: p.Y / CLIPPER_SCALE }));
}

/**
 * Sutherland-Hodgman : la partie de l'anneau où `g(x, y) > 0`. Un anneau concave peut
 * donner des arêtes aller-retour le long de la droite (aire nulle) : sans effet sur la
 * réunion des occultants (règle « non nulle »), qui est seule à les utiliser.
 */
function clipRingHalfPlane(ring: readonly MmPoint[], g: Affine): MmPoint[] {
  const out: MmPoint[] = [];
  const n = ring.length;
  if (n === 0) return out;
  let prev = ring[n - 1]!;
  let gp = g.a * prev.x + g.b * prev.y + g.c;
  for (const cur of ring) {
    const gc = g.a * cur.x + g.b * cur.y + g.c;
    if (gc > 0) {
      if (gp <= 0) {
        const t = gp / (gp - gc);
        out.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t });
      }
      out.push(cur);
    } else if (gp > 0) {
      const t = gp / (gp - gc);
      out.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t });
    }
    prev = cur;
    gp = gc;
  }
  return out;
}

/** Grille de la pièce : facettes par case (boîtes englobantes). */
class Grid {
  private readonly cells: number[][];
  private readonly nx: number;
  private readonly ny: number;
  private readonly size: number;

  constructor(widthMm: number, heightMm: number, count: number) {
    // Environ 4 facettes par case en moyenne, cases de 1 mm au moins, 256 de côté au plus.
    const side = Math.max(4, Math.min(256, Math.ceil(Math.sqrt(count / 4))));
    this.size = Math.max(1, Math.max(widthMm, heightMm) / side);
    this.nx = Math.max(1, Math.ceil(widthMm / this.size));
    this.ny = Math.max(1, Math.ceil(heightMm / this.size));
    this.cells = Array.from({ length: this.nx * this.ny }, () => []);
  }

  private range(x0: number, y0: number, x1: number, y1: number): [number, number, number, number] {
    const clamp = (v: number, n: number): number => Math.min(n - 1, Math.max(0, Math.floor(v / this.size)));
    return [clamp(x0, this.nx), clamp(y0, this.ny), clamp(x1, this.nx), clamp(y1, this.ny)];
  }

  insert(index: number, x0: number, y0: number, x1: number, y1: number): void {
    const [i0, j0, i1, j1] = this.range(x0, y0, x1, y1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.cells[j * this.nx + i]!.push(index);
  }

  /** Appelle `visit` pour chaque facette des cases touchées (une fois chacune grâce à `stamp`). */
  query(x0: number, y0: number, x1: number, y1: number, stamp: Int32Array, mark: number, visit: (index: number) => void): void {
    const [i0, j0, i1, j1] = this.range(x0, y0, x1, y1);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        for (const index of this.cells[j * this.nx + i]!) {
          if (stamp[index] === mark) continue;
          stamp[index] = mark;
          visit(index);
        }
      }
    }
  }
}

/** Un occultant : ses anneaux (entiers, orientés pour la règle « non nulle ») et sa boîte. */
interface Occluder {
  readonly paths: IntPath[];
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Sommets d'occultants par opération booléenne : au-delà, le calcul d'une facette est fait en plusieurs lots. */
const CHUNK_VERTICES = 3000;

function intBounds(paths: readonly IntPath[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const path of paths) {
    for (const p of path) {
      if (p.X < x0) x0 = p.X;
      if (p.X > x1) x1 = p.X;
      if (p.Y < y0) y0 = p.Y;
      if (p.Y > y1) y1 = p.Y;
    }
  }
  return { x0, y0, x1, y1 };
}

/** Aire signée (mm²) d'un anneau, repère de la pièce. */
function signedArea(ring: readonly MmPoint[]): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    s += ring[j]!.x * ring[i]!.y - ring[i]!.x * ring[j]!.y;
  }
  return s / 2;
}

/**
 * Calcul pas à pas, commun aux versions directe et par tranches : le générateur rend `true`
 * après chaque facette, `false` entre deux lots d'occultants d'une même facette.
 */
function* hiddenPartsSteps(
  facets: readonly ExportFacet[],
  frame: ExportFrame,
  options: HiddenPartsOptions,
  result: { facets: VisibleFacet[]; stats?: HiddenPartsStats },
): Generator<boolean, void, void> {
  const started = now();
  const minArea = options.minAreaMm2 ?? DEFAULT_HIDDEN_PARTS_OPTIONS.minAreaMm2;
  const tolerance = options.depthToleranceM ?? DEFAULT_HIDDEN_PARTS_OPTIONS.depthToleranceM;
  const view = new ExportView(frame);
  const minAreaUnits = minArea * CLIPPER_SCALE * CLIPPER_SCALE;

  const prepared: Prepared[] = facets.map((facet, index) => {
    const rings = [facet.outer.map((p) => ({ x: p.x, y: p.y })), ...facet.holes.map((h) => h.map((p) => ({ x: p.x, y: p.y })))];
    const b = bounds(rings);
    return {
      index,
      rings,
      outers: rings.map((_, i) => i === 0),
      ...b,
      depthMin: facet.depth.min,
      depthMax: facet.depth.max,
      depthMean: facet.depth.mean,
      k: planeOf(facet, view),
      alive: true,
    };
  });

  yield false;
  const grid = new Grid(view.widthMm, view.heightMm, prepared.length);
  for (const p of prepared) if (p.k) grid.insert(p.index, p.x0, p.y0, p.x1, p.y1);

  // De l'avant vers l'arrière (profondeur minimale), à égalité dans l'ordre reçu.
  const order = prepared
    .filter((p) => p.k !== null)
    .sort((a, b) => a.depthMin - b.depthMin || a.index - b.index);
  yield false;

  const visible: (VisibleFacet | null)[] = facets.map(() => null);
  const stamp = new Int32Array(prepared.length).fill(-1);
  const clipper = new ClipperLib.Clipper();
  clipper.StrictlySimple = true;
  let crumbs = 0;
  let filledHoles = 0;
  let occluderCount = 0;
  let pieceCount = 0;
  let booleanMs = 0;
  let slowestMs = 0;

  for (const A of order) {
    // Plus petite que le seuil des miettes : rien de visible ne peut en rester (sa partie
    // visible est incluse en elle). Inutile de la découper ; elle occulte toujours.
    if (facets[A.index]!.areaMm2 < minArea) {
      crumbs++;
      yield true;
      continue;
    }
    const kA = A.k!;
    const occluders: Occluder[] = [];
    grid.query(A.x0, A.y0, A.x1, A.y1, stamp, A.index, (j) => {
      if (j === A.index) return;
      const B = prepared[j]!;
      if (!B.alive || !B.k) return;
      // Boîtes disjointes, ou B entièrement derrière A.
      if (B.x0 >= A.x1 || B.x1 <= A.x0 || B.y0 >= A.y1 || B.y1 <= A.y0) return;
      if (B.depthMin > A.depthMax + tolerance) return;
      // g > 0 : B devant A (au-delà de la tolérance ; à égalité, la facette venue plus tard).
      const tau = view.ortho ? tolerance : tolerance / Math.max(1e-9, A.depthMean * B.depthMean);
      const g: Affine = {
        a: B.k.a - kA.a,
        b: B.k.b - kA.b,
        c: B.k.c - kA.c + (B.index > A.index ? tau : -tau),
      };
      const x0 = Math.max(A.x0, B.x0);
      const x1 = Math.min(A.x1, B.x1);
      const y0 = Math.max(A.y0, B.y0);
      const y1 = Math.min(A.y1, B.y1);
      const c00 = g.a * x0 + g.b * y0 + g.c;
      const c10 = g.a * x1 + g.b * y0 + g.c;
      const c01 = g.a * x0 + g.b * y1 + g.c;
      const c11 = g.a * x1 + g.b * y1 + g.c;
      const gMax = Math.max(c00, c10, c01, c11);
      if (gMax <= 0) return; // B derrière A partout sur la zone commune
      const whole = Math.min(c00, c10, c01, c11) > 0;
      const paths: IntPath[] = [];
      B.rings.forEach((ring, r) => {
        const path = toInt(whole ? ring : clipRingHalfPlane(ring, g));
        if (path.length < 3) return;
        // Règle « non nulle » pour la réunion : contours dans un sens, trous dans l'autre.
        if (ClipperLib.Clipper.Orientation(path) !== B.outers[r]) path.reverse();
        paths.push(path);
      });
      if (paths.length === 0) return;
      occluderCount++;
      occluders.push({ paths, ...intBounds(paths) });
    });

    // A − (lot 1) − (lot 2)… : même résultat qu'en une fois, mais chaque opération reste
    // courte (pause possible entre deux lots) et l'on s'arrête dès que tout est caché ; les
    // occultants qui ne touchent plus la boîte du reste sont sautés.
    let current: IntPath[] = A.rings.map(toInt).filter((p) => p.length >= 3);
    let polygons: ExPolygons = [];
    let next = 0;
    for (;;) {
      const cb = intBounds(current);
      const chunk: IntPath[] = [];
      let vertices = 0;
      while (next < occluders.length && vertices < CHUNK_VERTICES) {
        const o = occluders[next++]!;
        if (o.x0 >= cb.x1 || o.x1 <= cb.x0 || o.y0 >= cb.y1 || o.y1 <= cb.y0) continue;
        for (const path of o.paths) {
          chunk.push(path);
          vertices += path.length;
        }
      }
      const last = next >= occluders.length;
      const tb = now();
      clipper.Clear();
      clipper.AddPaths(current, ClipperLib.PolyType.ptSubject, true);
      if (chunk.length > 0) clipper.AddPaths(chunk, ClipperLib.PolyType.ptClip, true);
      if (last) {
        const tree = new ClipperLib.PolyTree();
        clipper.Execute(ClipperLib.ClipType.ctDifference, tree, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftNonZero);
        polygons = ClipperLib.JS.PolyTreeToExPolygons(tree);
      } else {
        const out: IntPath[] = [];
        clipper.Execute(ClipperLib.ClipType.ctDifference, out, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftNonZero);
        current = out;
      }
      const spent = now() - tb;
      booleanMs += spent;
      if (spent > slowestMs) slowestMs = spent;
      if (last || current.length === 0) break;
      yield false;
    }

    const pieces: VisiblePiece[] = [];
    for (const polygon of polygons) {
      const outerArea = Math.abs(ClipperLib.Clipper.Area(polygon.outer));
      let area = outerArea;
      const holes: MmPoint[][] = [];
      for (const hole of polygon.holes) {
        const holeArea = Math.abs(ClipperLib.Clipper.Area(hole));
        if (holeArea < minAreaUnits) {
          filledHoles++;
          continue;
        }
        area -= holeArea;
        const ring = toMm(hole);
        if (signedArea(ring) < 0) ring.reverse();
        holes.push(ring);
      }
      if (area < minAreaUnits) {
        crumbs++;
        continue;
      }
      const outer = toMm(polygon.outer);
      if (signedArea(outer) > 0) outer.reverse();
      pieces.push({ outer, holes, areaMm2: area / (CLIPPER_SCALE * CLIPPER_SCALE) });
    }

    if (polygons.length === 0) {
      // Entièrement cachée : n'occulte plus rien (ce qu'elle cacherait l'est déjà).
      A.alive = false;
    }
    if (pieces.length > 0) {
      visible[A.index] = { facet: facets[A.index]!, pieces };
      pieceCount += pieces.length;
    }
    yield true;
  }

  result.facets = visible.filter((v): v is VisibleFacet => v !== null);
  result.stats = {
    facets: facets.length,
    visibleFacets: result.facets.length,
    hiddenFacets: facets.length - result.facets.length,
    pieces: pieceCount,
    crumbs,
    filledHoles,
    occluders: occluderCount,
    booleanMs,
    slowestMs,
    ms: now() - started,
  };
}

/**
 * Parties visibles des facettes : chacune découpée par celles qui sont devant elle. Aucune
 * des pièces rendues n'en recouvre une autre (à la grille de 0,01 mm près). Une facette
 * entièrement cachée est absente ; une facette visible en plusieurs morceaux en a plusieurs.
 */
export function removeHiddenParts(facets: readonly ExportFacet[], frame: ExportFrame, options: HiddenPartsOptions = {}): HiddenPartsResult {
  const result: { facets: VisibleFacet[]; stats?: HiddenPartsStats } = { facets: [] };
  for (const _ of hiddenPartsSteps(facets, frame, options, result));
  return { facets: result.facets, stats: result.stats! };
}

/** Réglages de `removeHiddenPartsAsync`. */
export interface HiddenPartsAsyncOptions extends HiddenPartsOptions {
  /** Rend la main (par défaut : une tâche `setTimeout(0)`). */
  pause?(): Promise<void>;
  /** Annule le calcul (la promesse est rompue par une `AbortError`). */
  readonly signal?: AbortSignal;
  /** Avancement, de 0 à 1 (facettes traitées). */
  onProgress?(fraction: number): void;
  /** Durée de calcul entre deux pauses (ms, 25 par défaut). */
  readonly sliceMs?: number;
}

const defaultPause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Comme `removeHiddenParts`, par tranches de `sliceMs` : l'interface reste fluide. */
export async function removeHiddenPartsAsync(
  facets: readonly ExportFacet[],
  frame: ExportFrame,
  options: HiddenPartsAsyncOptions = {},
): Promise<HiddenPartsResult> {
  const pause = options.pause ?? defaultPause;
  const slice = Math.max(1, options.sliceMs ?? 25);
  const check = (): void => {
    if (options.signal?.aborted) throw new DOMException('Calcul des parties cachées annulé.', 'AbortError');
  };
  check();
  const result: { facets: VisibleFacet[]; stats?: HiddenPartsStats } = { facets: [] };
  let done = 0;
  let sliceStart = now();
  for (const facetDone of hiddenPartsSteps(facets, frame, options, result)) {
    if (facetDone) done++;
    if (now() - sliceStart >= slice) {
      options.onProgress?.(done / Math.max(1, facets.length));
      await pause();
      check();
      sliceStart = now();
    }
  }
  options.onProgress?.(1);
  return { facets: result.facets, stats: result.stats! };
}
