/**
 * Ponts en 3D low poly : tablier fermé, piles jusqu'au fond, arches en maçonnerie.
 *
 * ## Chaînes
 *
 * Un pont OSM est souvent saisi en plusieurs chemins `bridge=*` bout à bout (changement de
 * nombre de voies…). Les chemins dont les extrémités se touchent (un seul autre chemin
 * au même point) forment une **chaîne** : un seul pont, dont le tablier va en ligne
 * droite (en altitude) de l'altitude du relief à une extrémité de la chaîne à celle de
 * l'autre. Ses deux bouts sont donc à l'altitude des routes qui y arrivent (même relief,
 * même surélévation `offsets.route`) : pas de marche au raccord.
 *
 * ## Structure (`bridgeDesignOf`)
 *
 * - **Maçonnerie** (`arches`) : `bridge:structure=arch`, ou matériau
 *   (`bridge:material`, sinon `material`) `brick`, `stone` ou `masonry`, ou
 *   `bridge=aqueduct`. Une arche en plein cintre tous les `MASONRY_SPAN_M` mètres environ.
 * - **Tablier sur piles** (`tablier`) : tous les autres (`bridge:structure=beam`,
 *   `truss`, `suspension`…, ou pas d'étiquette : la plupart des ponts OSM). Une pile tous
 *   les `BEAM_SPAN_M` mètres environ ; un pont plus court que 1,5 travée n'a pas de pile
 *   et repose sur ses deux bouts (au niveau du sol).
 * - `layer` n'est pas utilisé : c'est un ordre de superposition, pas une hauteur.
 *
 * Travées égales : `n = max(1, round(longueur / travée type))` ouvertures, `n − 1` piles.
 *
 * ## Appuis
 *
 * - **Fond** (`BridgeBed.floor`) : dans une surface d'eau, le plus bas du relief et du
 *   lit creusé sous le plan d'eau (`level − TERRAIN_WATER_DEPTH_M`, comme le terrain de
 *   `src/scene/terrain/`) ; ailleurs, le relief. Les piles descendent `PIER_EMBED_M` sous
 *   le point le plus bas du fond sous leur emprise : elles ne flottent jamais.
 * - **Dessus** (`BridgeBed.surface`) : le plan d'eau dessiné, ou le relief. Les arches
 *   naissent au moins `ARCH_SPRING_CLEARANCE_M` au-dessus du plus bas de ce dessus sous
 *   l'ouverture ; une ouverture trop basse pour une arche (`MIN_ARCH_RISE_M`) devient un
 *   mur plein jusqu'au fond (travée de rive au ras de la berge).
 * - Tablier sur piles : une pile dont la hauteur libre sous le tablier est inférieure à
 *   `MIN_PIER_CLEARANCE_M` n'est pas construite (le tablier y est au ras du sol).
 */
import { pointInRing } from '../../data/osm/geometry';
import type { LocalPolygon, OsmRoad, OsmTags } from '../../data/osm/types';
import { localToScene } from '../../geo/sceneAxes';
import type { LocalPoint } from '../../geo/types';
import { TERRAIN_WATER_DEPTH_M } from '../terrain/water';
import { TriangleBuffer, UP } from './mesh';
import type { GroundSampler } from './relief';
import { cumulativeLengths, ribbonSections, type RibbonSection } from './shapes';
import {
  addPrism,
  addSpandrel,
  archProfile,
  DOWN,
  framePoint,
  frameRectangle,
  sceneVector,
  type ArchShape,
  type SpanFrame,
} from './solids';
import type { WaterPlane } from './water';

/** Ouverture type d'une arche de pont en maçonnerie (m) : 10 à 20 m en ville. */
export const MASONRY_SPAN_M = 15;
/** Travée type d'un tablier sur piles (m) : poutres béton ou acier courantes. */
export const BEAM_SPAN_M = 30;
/** Épaisseur d'une pile de tablier, le long du pont (m). */
export const BEAM_PIER_THICKNESS_M = 1.2;
/** Profondeur des piles sous le fond (m) : ancrage, aucun jour visible au pied. */
export const PIER_EMBED_M = 0.5;
/** Hauteur libre minimale pour construire une pile de tablier (m). */
export const MIN_PIER_CLEARANCE_M = 1;
/** Hauteur minimale des naissances d'arche au-dessus de l'eau ou du sol (m). */
export const ARCH_SPRING_CLEARANCE_M = 0.3;
/** Flèche minimale d'une arche (m) ; en dessous, l'ouverture est murée. */
export const MIN_ARCH_RISE_M = 1;
/** Nombre de segments d'une arche générique (low poly). */
export const ARCH_SEGMENTS = 6;

/** Structure d'un pont : arches en maçonnerie, ou tablier sur piles. */
export type BridgeStructure = 'arches' | 'tablier';

/** Paramètres d'un pont à construire. */
export interface BridgeDesign {
  readonly structure: BridgeStructure;
  /** Nombre d'ouvertures (arches ou travées) ; `spans − 1` piles. */
  readonly spans: number;
  /** Épaisseur des piles le long du pont (m). */
  readonly pierThickness: number;
  /** Largeur des piles en travers du pont (m). */
  readonly pierWidth: number;
  /** Largeur du tablier (m) ; `null` : la largeur OSM de chaque chemin. */
  readonly deckWidth: number | null;
  /** Épaisseur du tablier (m). */
  readonly deckThickness: number;
  /** Forme de chaque arche, dans l'ordre de la chaîne (`arches` seulement). */
  readonly archShapes: readonly ArchShape[];
  /** Flèche voulue d'une arche brisée, en demi-ouvertures (> 1). */
  readonly pointedRise: number;
  /** Segments de chaque arche. */
  readonly archSegments: number;
  /** Maçonnerie entre la clé et le dessous du tablier (m). */
  readonly crownThickness: number;
  /** Avant-becs triangulaires des deux côtés de chaque pile : saillie et hauteur relative. */
  readonly cutwater: { readonly length: number; readonly riseFraction: number } | null;
  /** Parapets de part et d'autre du tablier. */
  readonly parapet: { readonly height: number; readonly thickness: number } | null;
}

/** Un chemin OSM dans une chaîne, orienté dans le sens de la chaîne. */
export interface BridgePiece {
  readonly road: OsmRoad;
  readonly line: readonly LocalPoint[];
  /** Abscisse de son premier point le long de la chaîne (m). */
  readonly start: number;
}

/** Pont : chemins OSM bout à bout. */
export interface BridgeChain {
  readonly pieces: readonly BridgePiece[];
  /** Axe complet de la chaîne. */
  readonly line: readonly LocalPoint[];
  readonly lengths: readonly number[];
  readonly length: number;
  /** Plus grande largeur des chemins (m). */
  readonly width: number;
}

const keyOf = (p: LocalPoint): string => `${p.x.toFixed(2)},${p.y.toFixed(2)}`;

/**
 * Regroupe les chemins de pont en chaînes. Deux chemins sont enchaînés quand une
 * extrémité de l'un est une extrémité de l'autre et d'aucun troisième (une fourche
 * reste trois ponts séparés).
 */
export function chainBridges(items: readonly { road: OsmRoad; line: readonly LocalPoint[]; width: number }[]): BridgeChain[] {
  const ends = new Map<string, { i: number; end: 0 | 1 }[]>();
  items.forEach((item, i) => {
    for (const end of [0, 1] as const) {
      const key = keyOf(end === 0 ? item.line[0]! : item.line[item.line.length - 1]!);
      const list = ends.get(key) ?? [];
      list.push({ i, end });
      ends.set(key, list);
    }
  });
  const partner = (i: number, end: 0 | 1): { i: number; end: 0 | 1 } | null => {
    const line = items[i]!.line;
    const list = ends.get(keyOf(end === 0 ? line[0]! : line[line.length - 1]!))!;
    if (list.length !== 2) return null;
    const other = list.find((e) => e.i !== i || e.end !== end)!;
    return other.i === i ? null : other;
  };

  const visited = new Set<number>();
  const chains: BridgeChain[] = [];
  const walk = (first: number, entry: 0 | 1): void => {
    const pieces: { road: OsmRoad; line: LocalPoint[]; width: number }[] = [];
    let current: { i: number; end: 0 | 1 } | null = { i: first, end: entry };
    while (current && !visited.has(current.i)) {
      visited.add(current.i);
      const item = items[current.i]!;
      const line = current.end === 0 ? [...item.line] : [...item.line].reverse();
      pieces.push({ road: item.road, line, width: item.width });
      current = partner(current.i, current.end === 0 ? 1 : 0);
    }
    const line: LocalPoint[] = [];
    const out: BridgePiece[] = [];
    for (const piece of pieces) {
      const start = line.length === 0 ? 0 : cumulativeLengths(line)[line.length - 1]!;
      out.push({ road: piece.road, line: piece.line, start });
      line.push(...(line.length === 0 ? piece.line : piece.line.slice(1)));
    }
    const lengths = cumulativeLengths(line);
    chains.push({
      pieces: out,
      line,
      lengths,
      length: lengths[lengths.length - 1]!,
      width: Math.max(...pieces.map((p) => p.width)),
    });
  };
  // D'abord les chaînes ouvertes, depuis un bout libre ; puis les boucles éventuelles.
  items.forEach((_, i) => {
    if (visited.has(i)) return;
    if (partner(i, 0) === null) walk(i, 0);
    else if (partner(i, 1) === null) walk(i, 1);
  });
  items.forEach((_, i) => {
    if (!visited.has(i)) walk(i, 0);
  });
  return chains;
}

/** Point et direction (unitaire) de la chaîne à l'abscisse `s`. */
export function chainPointAt(chain: Pick<BridgeChain, 'line' | 'lengths'>, s: number): { point: LocalPoint; direction: LocalPoint } {
  const { line, lengths } = chain;
  let i = 1;
  while (i < line.length - 1 && lengths[i]! < s) i++;
  const a = line[i - 1]!;
  const b = line[i]!;
  const len = lengths[i]! - lengths[i - 1]!;
  const t = len > 0 ? Math.min(Math.max((s - lengths[i - 1]!) / len, 0), 1) : 0;
  return {
    point: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
    direction: len > 0 ? { x: (b.x - a.x) / len, y: (b.y - a.y) / len } : { x: 1, y: 0 },
  };
}

// --- Structure -------------------------------------------------------------------------

const MASONRY_MATERIALS: ReadonlySet<string> = new Set(['brick', 'stone', 'masonry']);

/** Vrai si les étiquettes décrivent un pont en maçonnerie à arches (voir l'en-tête). */
export function isMasonryBridge(tags: OsmTags): boolean {
  const structure = tags['bridge:structure'];
  if (structure !== undefined) return structure === 'arch';
  const material = tags['bridge:material'] ?? tags.material;
  return (material !== undefined && MASONRY_MATERIALS.has(material)) || tags.bridge === 'aqueduct';
}

/** Paramètres d'un pont ordinaire (catégorie `route`), d'après ses étiquettes et sa longueur. */
export function bridgeDesignOf(chain: BridgeChain, deckThickness: number): BridgeDesign {
  const masonry = chain.pieces.some((p) => isMasonryBridge(p.road.tags));
  const span = masonry ? MASONRY_SPAN_M : BEAM_SPAN_M;
  const spans = Math.max(1, Math.round(chain.length / span));
  return {
    structure: masonry ? 'arches' : 'tablier',
    spans,
    pierThickness: masonry ? Math.min(Math.max((0.15 * chain.length) / spans, 1.5), 4) : BEAM_PIER_THICKNESS_M,
    pierWidth: masonry ? chain.width : Math.max(1, chain.width * 0.7),
    deckWidth: null,
    deckThickness,
    archShapes: Array.from({ length: spans }, () => 'plein-cintre' as const),
    pointedRise: 1.15,
    archSegments: ARCH_SEGMENTS,
    crownThickness: 0.6,
    cutwater: null,
    parapet: null,
  };
}

// --- Fond et dessus ------------------------------------------------------------------

/** Ce qu'il y a sous un pont : fond (lit ou terrain) et dessus (eau dessinée ou terrain). */
export interface BridgeBed {
  /** Altitude de scène du fond : lit de la rivière (creusé) ou terrain. */
  floor(p: LocalPoint): number;
  /** Altitude de scène du dessus : plan d'eau dessiné, ou terrain. */
  surface(p: LocalPoint): number;
}

function inside(p: LocalPoint, polygon: LocalPolygon): boolean {
  return pointInRing(p, polygon.outer) && !polygon.holes.some((h) => pointInRing(p, h));
}

/** Fond et dessus d'après le relief et les plans d'eau (`waterPlanes`). */
export function createBridgeBed(sampler: GroundSampler, water: readonly WaterPlane[]): BridgeBed {
  const offset = sampler.options.offsets.eau;
  const planeAt = (p: LocalPoint): WaterPlane | undefined => water.find((w) => inside(p, w.polygon));
  return {
    floor(p) {
      const ground = sampler.groundY(p.x, p.y);
      const plane = planeAt(p);
      return plane ? Math.min(ground, plane.level - TERRAIN_WATER_DEPTH_M) : ground;
    },
    surface(p) {
      const plane = planeAt(p);
      return plane ? plane.level + offset : sampler.groundY(p.x, p.y);
    },
  };
}

// --- Construction --------------------------------------------------------------------

/** Pile construite. */
export interface BuiltPier {
  /** Centre de la pile (repère local). */
  readonly center: LocalPoint;
  /** Emprise au sol de la pile (sans avant-becs). */
  readonly footprint: readonly LocalPoint[];
  /** Pied de la pile (altitude de scène). */
  readonly bottom: number;
  /** Tête de la pile (sous le tablier). */
  readonly top: number;
}

/** Ouverture construite : arche, ou mur plein si trop basse. */
export interface BuiltOpening {
  readonly kind: ArchShape | 'mur' | 'travee';
  /** Abscisses de début et de fin le long de la chaîne (m). */
  readonly from: number;
  readonly to: number;
  /** Naissances et clé de l'arche (altitudes de scène), absentes pour un mur ou une travée. */
  readonly spring?: number;
  readonly crown?: number;
}

/** Résumé d'un pont construit (`userData.bridgeList` du groupe « routes »). */
export interface BuiltBridge {
  readonly osmIds: readonly string[];
  readonly name?: string;
  readonly structure: BridgeStructure;
  /** Monument reconnu (« Pont-Vieux »), sinon absent. */
  readonly monument?: string;
  readonly length: number;
  /** Altitude de scène du dessus du tablier à ses deux bouts. */
  readonly deckEnds: readonly [number, number];
  /** Axe du tablier (repère local), du premier au dernier point de la chaîne : l'altitude du dessus y est linéaire. */
  readonly axis: readonly LocalPoint[];
  /** Demi-largeur praticable du tablier, entre les parapets (m) : la vue piéton y marche. */
  readonly walkHalfWidth: number;
  readonly piers: readonly BuiltPier[];
  readonly openings: readonly BuiltOpening[];
}

/**
 * Tablier fermé le long des sections : dessus, et si `thickness > 0` dessous, flancs et
 * bouts. `altitudes` : dessus du tablier à chaque section.
 */
export function addDeck(
  sections: readonly RibbonSection[],
  altitudes: readonly number[],
  thickness: number,
  out: TriangleBuffer,
): void {
  const n = sections.length;
  const top = (s: RibbonSection, side: 'left' | 'right', i: number) => localToScene(s[side], altitudes[i]!);
  const low = (s: RibbonSection, side: 'left' | 'right', i: number) => localToScene(s[side], altitudes[i]! - thickness);
  for (let i = 0; i + 1 < n; i++) {
    const s0 = sections[i]!;
    const s1 = sections[i + 1]!;
    out.addQuad(top(s0, 'left', i), top(s0, 'right', i), top(s1, 'right', i + 1), top(s1, 'left', i + 1), UP);
    if (thickness <= 0) continue;
    out.addQuad(low(s0, 'left', i), low(s0, 'right', i), low(s1, 'right', i + 1), low(s1, 'left', i + 1), DOWN);
    for (const side of ['left', 'right'] as const) {
      const sign = side === 'left' ? 1 : -1;
      // Normale du tronçon (pas celle de l'onglet) : facette verticale vers l'extérieur.
      const dx = s1.center.x - s0.center.x;
      const dy = s1.center.y - s0.center.y;
      const facing = sceneVector(-dy * sign, dx * sign);
      out.addQuad(top(s0, side, i), top(s1, side, i + 1), low(s1, side, i + 1), low(s0, side, i), facing);
    }
  }
  if (thickness <= 0 || n < 2) return;
  for (const [i, j] of [
    [0, 1],
    [n - 1, n - 2],
  ] as const) {
    const s = sections[i]!;
    const facing = sceneVector(s.center.x - sections[j]!.center.x, s.center.y - sections[j]!.center.y);
    out.addQuad(top(s, 'left', i), top(s, 'right', i), low(s, 'right', i), low(s, 'left', i), facing);
  }
}

/** Points d'échantillonnage le long d'un segment, au plus tous les `step` mètres. */
function samplesAlong(a: LocalPoint, b: LocalPoint, step: number): LocalPoint[] {
  const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
  return Array.from({ length: count + 1 }, (_, k) => ({
    x: a.x + ((b.x - a.x) * k) / count,
    y: a.y + ((b.y - a.y) * k) / count,
  }));
}

/** Ouvertures égales et centres des piles le long d'une chaîne de longueur `length`. */
export function layoutSpans(
  length: number,
  spans: number,
  pierThickness: number,
): { openings: { from: number; to: number }[]; piers: number[] } {
  let n = Math.max(1, Math.floor(spans));
  // Une ouverture doit rester plus large qu'une pile.
  while (n > 1 && (length - (n - 1) * pierThickness) / n < pierThickness) n--;
  const opening = (length - (n - 1) * pierThickness) / n;
  const openings = Array.from({ length: n }, (_, i) => ({
    from: i * (opening + pierThickness),
    to: i * (opening + pierThickness) + opening,
  }));
  const piers = Array.from({ length: n - 1 }, (_, k) => (k + 1) * opening + (k + 0.5) * pierThickness);
  return { openings, piers };
}

/**
 * Construit un pont (tablier, piles, arches, avant-becs, parapets) dans `out`.
 *
 * `offset` : surélévation du tablier au-dessus du relief à ses deux bouts (celle des
 * routes, pour le raccord).
 */
export function addBridge(
  chain: BridgeChain,
  design: BridgeDesign,
  sampler: GroundSampler,
  bed: BridgeBed,
  offset: number,
  out: TriangleBuffer,
): Omit<BuiltBridge, 'monument'> {
  const first = chain.line[0]!;
  const last = chain.line[chain.line.length - 1]!;
  const startY = sampler.groundY(first.x, first.y) + offset;
  const endY = sampler.groundY(last.x, last.y) + offset;
  const L = chain.length;
  const deckAt = (s: number): number => (L > 0 ? startY + ((endY - startY) * Math.min(Math.max(s, 0), L)) / L : startY);
  const thickness = design.deckThickness;
  const deckBottom = (s: number): number => deckAt(s) - thickness;

  // Tablier, chemin par chemin.
  for (const piece of chain.pieces) {
    const width = design.deckWidth ?? Math.max(piece.road.width, 1);
    const sections = ribbonSections(piece.line, width / 2);
    const lengths = cumulativeLengths(piece.line);
    const altitudes = lengths.map((d) => deckAt(piece.start + d));
    addDeck(sections, altitudes, thickness, out);
    if (design.parapet) addParapets(piece.line, width / 2, altitudes, design.parapet, thickness, out);
  }

  const halfWidth = (design.deckWidth ?? chain.width) / 2;
  const layout = layoutSpans(L, design.spans, design.pierThickness);
  const openings: BuiltOpening[] = [];

  // Ouvertures : arches (maçonnerie) ou travées libres (tablier).
  for (const [index, { from, to }] of layout.openings.entries()) {
    if (design.structure === 'tablier') {
      openings.push({ kind: 'travee', from, to });
      continue;
    }
    const a = chainPointAt(chain, from).point;
    const b = chainPointAt(chain, to).point;
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    if (chord < 1e-6) continue;
    const frame: SpanFrame = { origin: a, axis: { x: (b.x - a.x) / chord, y: (b.y - a.y) / chord } };
    const top = (t: number): number => deckBottom(from + ((to - from) * t) / chord);
    const samples = samplesAlong(a, b, 2);
    const base = Math.min(...samples.map((p) => bed.surface(p)));
    const half = chord / 2;
    const crown = top(half) - design.crownThickness;
    const shape = design.archShapes[index] ?? 'plein-cintre';
    const wanted = shape === 'brise' ? design.pointedRise * half : shape === 'plein-cintre' ? half : 0.5 * half;
    const spring = Math.max(base + ARCH_SPRING_CLEARANCE_M, crown - wanted);
    const rise = crown - spring;
    if (rise < MIN_ARCH_RISE_M) {
      // Ouverture trop basse : mur plein jusqu'au fond.
      const bottom = Math.min(...samples.map((p) => bed.floor(p))) - PIER_EMBED_M;
      addPrism(out, frameRectangle(frame, 0, chord, halfWidth), bottom, [top(0), top(chord), top(chord), top(0)]);
      openings.push({ kind: 'mur', from, to });
      continue;
    }
    const profile = archProfile(half, rise, shape, design.archSegments);
    const points = profile.points.map((p) => {
      const t = half + p.dx;
      return { t, y: Math.min(spring + p.dy, top(t) - 0.05) };
    });
    addSpandrel(out, frame, halfWidth, points, top);
    openings.push({ kind: profile.shape, from, to, spring, crown: spring + rise });
  }

  // Piles : du fond au dessous du tablier.
  const piers: BuiltPier[] = [];
  for (const [k, s] of layout.piers.entries()) {
    const { point, direction } = chainPointAt(chain, s);
    const frame: SpanFrame = { origin: point, axis: direction };
    const p = design.pierThickness / 2;
    const footprint = frameRectangle(frame, -p, p, design.pierWidth / 2);
    const floor = Math.min(...[point, ...footprint].map((q) => bed.floor(q)));
    const bottom = floor - PIER_EMBED_M;
    const top = Math.max(deckBottom(s - p), deckBottom(s + p));
    if (design.structure === 'tablier' && Math.min(deckBottom(s - p), deckBottom(s + p)) - bed.surface(point) < MIN_PIER_CLEARANCE_M) {
      continue;
    }
    addPrism(out, footprint, bottom, top);
    piers.push({ center: point, footprint, bottom, top });

    if (design.cutwater) {
      const springs = [openings[k]?.spring, openings[k + 1]?.spring].filter((v): v is number => v !== undefined);
      const crowns = [openings[k]?.crown, openings[k + 1]?.crown].filter((v): v is number => v !== undefined);
      const spring = springs.length ? Math.min(...springs) : bottom;
      const crownMin = crowns.length ? Math.min(...crowns) : top;
      const cutTop = Math.min(spring + (crownMin - spring) * design.cutwater.riseFraction, top - 0.5);
      if (cutTop <= bottom + 0.5) continue;
      const w = design.pierWidth / 2;
      for (const sign of [1, -1] as const) {
        const tri = [
          framePoint(frame, -p, sign * w),
          framePoint(frame, p, sign * w),
          framePoint(frame, 0, sign * (w + design.cutwater.length)),
        ];
        // Chaperon : dessus incliné vers la pointe.
        addPrism(out, tri, bottom, [cutTop, cutTop, cutTop - Math.min(1, design.cutwater.length / 3)]);
      }
    }
  }

  const name = chain.pieces.map((piece) => piece.road.name).find((n) => n !== undefined);
  return {
    osmIds: chain.pieces.map((piece) => piece.road.osmId),
    ...(name === undefined ? {} : { name }),
    structure: design.structure,
    length: L,
    deckEnds: [startY, endY],
    axis: chain.line,
    walkHalfWidth: Math.max(0.5, halfWidth - (design.parapet?.thickness ?? 0)),
    piers,
    openings,
  };
}

/** Parapets de part et d'autre du tablier, un prisme par tronçon. */
function addParapets(
  line: readonly LocalPoint[],
  halfWidth: number,
  altitudes: readonly number[],
  parapet: { readonly height: number; readonly thickness: number },
  deckThickness: number,
  out: TriangleBuffer,
): void {
  const outer = ribbonSections(line, halfWidth);
  const inner = ribbonSections(line, Math.max(halfWidth - parapet.thickness, 0.05));
  for (let i = 0; i + 1 < line.length; i++) {
    const h0 = altitudes[i]! + parapet.height;
    const h1 = altitudes[i + 1]! + parapet.height;
    const bottom = Math.min(altitudes[i]!, altitudes[i + 1]!) - deckThickness / 2;
    for (const side of ['left', 'right'] as const) {
      addPrism(
        out,
        [outer[i]![side], outer[i + 1]![side], inner[i + 1]![side], inner[i]![side]],
        bottom,
        [h0, h1, h1, h0],
      );
    }
  }
}
