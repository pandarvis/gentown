/**
 * Plan des façades du mode Détaillé : pour chaque bâtiment extrudé, ce que reçoit chaque
 * mur (fenêtres, porte, soubassement, corniche) et les coins des bandes en saillie. La
 * géométrie est dans `facade.ts`. Voir « Façades du mode Détaillé » dans `README.md`.
 *
 * Fonctions pures, sans WebGL.
 */
import type { Building, FootprintPolygon, Ring } from '../../data/buildings';
import type { LocalBBox, LocalPoint } from '../../geo/types';
import { interiorPoint } from './detailedRoof';
import { sourcePart } from './roofPlan';
import { buildingRandom } from './seed';
import type { BuildingSceneCategory } from './types';

/** Dimensions d'une ouverture type (m). */
export interface OpeningSize {
  readonly widthM: number;
  readonly heightM: number;
}

/** Trame des fenêtres d'un type de bâtiment. */
export interface WindowStyle extends OpeningSize {
  /** Écart moyen entre deux axes de fenêtres (m) ; ± 10 % tirés par bâtiment. */
  readonly pitchM: number;
}

/**
 * Réglages (et budget) des façades du mode Détaillé. Les murs mitoyens, coupés par le bord
 * de la zone ou trop courts n'ont pas de fenêtre ; le nombre de fenêtres par mur est borné.
 */
export const FACADE_SETTINGS = {
  /** Longueur minimale (m) d'un mur pour recevoir des fenêtres ou une porte. */
  minWallLengthM: 2.5,
  /** Nombre maximal de fenêtres par rangée (donc par étage) d'un mur. */
  maxWindowsPerWall: 12,
  /** Mur mitoyen : son milieu est à moins de cette distance (m) d'une autre emprise. */
  partyWallDistanceM: 0.5,
  /** Hauteur d'un étage (m) quand la BD TOPO ne donne pas le nombre d'étages. */
  floorHeightM: 3,
  /** Hauteur minimale d'un étage (m) : un nombre d'étages BD TOPO plus grand est ramené. */
  minFloorHeightM: 2.2,
  /** Hauteur minimale (m, sol → gouttière) pour un soubassement et une corniche. */
  minBandsHeightM: 2.2,
  /** Soubassement : bande au pied du mur, de la base jusqu'à `heightM` au-dessus du sol. */
  plinth: { heightM: 0.35, depthM: 0.05 },
  /** Corniche : débord sous la gouttière, sur `heightM`. */
  cornice: { heightM: 0.3, depthM: 0.18 },
  /** Coin d'une bande plus long que ce rapport × son débord (angle trop aigu) : bande retirée sur les deux murs. */
  maxMiterRatio: 2.5,
  /** Profondeur des fenêtres (m, creux dans le mur). */
  windowDepthM: 0.15,
  /** Profondeur des portes (m). */
  doorDepthM: 0.2,
  /** Distance minimale (m) entre une ouverture et le bout du mur. */
  cornerMarginM: 0.45,
  /** Hauteur minimale d'une porte (m) : en dessous (rez-de-chaussée trop bas), pas de porte. */
  minDoorHeightM: 1.6,
  /**
   * Budget : distance (m) au point de vue (`FacadeContext.focus`) au-delà de laquelle un
   * bâtiment n'a pas de façades (murs extrudés, toit détaillé gardé). À 1 km de côté, toute
   * la zone en a ; à 3 km, le disque autour du point de vue (voir les mesures du README).
   */
  maxDistanceM: 750,
  /** Distance (m) dans laquelle chercher une rue devant un mur pour y placer la porte. */
  streetSearchM: 40,
  /** Fenêtres : maisons plus hautes que larges, immeubles en trame régulière plus serrée. */
  windows: {
    maison: { widthM: 0.85, heightM: 1.25, pitchM: 3.2 },
    immeuble: { widthM: 1.0, heightM: 1.5, pitchM: 2.6 },
  } satisfies Record<'maison' | 'immeuble', WindowStyle>,
  /** Porte d'une maison, entrée d'un immeuble. */
  doors: {
    maison: { widthM: 0.95, heightM: 2.15 },
    immeuble: { widthM: 1.5, heightM: 2.5 },
  } satisfies Record<'maison' | 'immeuble', OpeningSize>,
} as const;

export type FacadeSettings = typeof FACADE_SETTINGS;

/**
 * Ce qu'est un mur :
 * - `facade` : fenêtres (et peut-être la porte), soubassement, corniche ;
 * - `courte` : trop court pour une fenêtre, soubassement et corniche seulement ;
 * - `mitoyen` : collé à un autre bâtiment, mur nu ;
 * - `coupe` : sur le bord de la zone (section de la découpe), mur nu.
 */
export type WallKind = 'facade' | 'courte' | 'mitoyen' | 'coupe';

/**
 * Une ouverture dans un mur : `t` le long du mur depuis `a` (m), `z` en altitude (m).
 * `vitrine` : vitrine d'une devanture (petits volumes, `extras.ts`), à la place des fenêtres
 * du rez-de-chaussée.
 */
export interface Opening {
  readonly kind: 'fenetre' | 'porte' | 'vitrine';
  readonly t0: number;
  readonly t1: number;
  readonly z0: number;
  readonly z1: number;
  /** Profondeur du creux (m). */
  readonly depth: number;
}

/** Le plan d'un mur `ring[i] → ring[i + 1]`. */
export interface WallPlan {
  readonly kind: WallKind;
  /** Soubassement et corniche (faux pour un mur nu, ou près d'un angle trop aigu). */
  readonly bands: boolean;
  /** Fenêtres puis porte, s'il y en a. */
  readonly openings: readonly Opening[];
}

/** Le plan d'un anneau d'emprise (contour ou cour). */
export interface RingPlan {
  readonly points: Ring;
  readonly walls: readonly WallPlan[];
  /**
   * Coins des bandes en saillie, au sommet `points[i]` (entre le mur `i − 1` et le mur
   * `i`) : intersection des deux murs décalés de leur débord (0 pour un mur sans bande).
   * `null` si le bâtiment n'a pas de bandes.
   */
  readonly plinthCorners: readonly LocalPoint[] | null;
  readonly corniceCorners: readonly LocalPoint[] | null;
}

/** Le plan des façades d'un bâtiment. */
export interface BuildingFacadePlan {
  readonly building: Building;
  readonly category: BuildingSceneCategory;
  readonly ground: number;
  readonly base: number;
  readonly eave: number;
  /** Altitudes du haut du soubassement et du bas de la corniche, `null` sans bandes (bâtiment trop bas). */
  readonly plinthTop: number | null;
  readonly corniceBottom: number | null;
  /** Nombre d'étages retenu. */
  readonly floors: number;
  /** Rangées de fenêtres (altitudes du bas et du haut), une par étage qui en a la place. */
  readonly rows: readonly { readonly z0: number; readonly z1: number }[];
  /** Anneaux, dans l'ordre des polygones puis contour, cours. */
  readonly rings: readonly (readonly RingPlan[])[];
}

/** Comptes des façades (mode Détaillé), dans `stats.facades`. */
export interface FacadeStats {
  /** Bâtiments qui ont reçu des façades. */
  buildings: number;
  /** Murs par sorte. */
  readonly walls: Record<WallKind, number>;
  windows: number;
  doors: number;
  /** Murs dont les bandes ont été retirées (angle trop aigu, mur trop court entre deux angles). */
  bandFallbacks: number;
  /** Bâtiments sans façades car trop loin du point de vue (`maxDistanceM`). */
  beyondDistance: number;
}

export function emptyFacadeStats(): FacadeStats {
  return { buildings: 0, walls: { facade: 0, courte: 0, mitoyen: 0, coupe: 0 }, windows: 0, doors: 0, bandFallbacks: 0, beyondDistance: 0 };
}

/** Ce que les façades connaissent de la ville : voisins (murs mitoyens), rues (portes), zone (murs coupés). */
export interface FacadeContext {
  /** Tous les bâtiments de la zone (emprises d'origine) : un mur collé à l'un d'eux est mitoyen. */
  readonly buildings: readonly Building[];
  /** Axes des rues (OpenStreetMap) : la porte va sur le mur le plus proche d'une rue. */
  readonly streets?: readonly (readonly LocalPoint[])[] | null;
  /** Rectangle de la découpe : un mur posé dessus est une coupe. */
  readonly zone?: LocalBBox | null;
  /**
   * Point de vue (repère local) : seuls les bâtiments à moins de `maxDistanceM` (centre de
   * leur emprise) ont des façades. `null` (défaut) : pas de limite.
   */
  readonly focus?: LocalPoint | null;
}

/** Ce que reçoit le plan d'un bâtiment. */
export interface FacadePlanInput {
  readonly building: Building;
  readonly category: BuildingSceneCategory;
  /** Emprise simplifiée et découpée (celle des murs). */
  readonly polygons: readonly FootprintPolygon[];
  readonly ground: number;
  readonly base: number;
  readonly eave: number;
}

/** Segments rangés dans une grille régulière, pour les recherches de proximité. */
export class SegmentGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly coords: number[] = [];
  private readonly owners: string[] = [];

  constructor(private readonly cell: number) {}

  private key(ix: number, iy: number): number {
    return (ix + 0x8000) * 0x10000 + (iy + 0x8000);
  }

  add(a: LocalPoint, b: LocalPoint, owner: string): void {
    const index = this.owners.length;
    this.coords.push(a.x, a.y, b.x, b.y);
    this.owners.push(owner);
    const c = this.cell;
    for (let ix = Math.floor(Math.min(a.x, b.x) / c); ix <= Math.floor(Math.max(a.x, b.x) / c); ix++) {
      for (let iy = Math.floor(Math.min(a.y, b.y) / c); iy <= Math.floor(Math.max(a.y, b.y) / c); iy++) {
        const k = this.key(ix, iy);
        const list = this.cells.get(k);
        if (list) list.push(index);
        else this.cells.set(k, [index]);
      }
    }
  }

  /**
   * Le point de segment le plus proche de `p` à moins de `radius`, parmi ceux qu'accepte
   * `accept` (propriétaire, point le plus proche), ou `null`.
   */
  nearest(
    p: LocalPoint,
    radius: number,
    accept: (owner: string, closest: LocalPoint) => boolean = () => true,
  ): { distance: number; point: LocalPoint } | null {
    const c = this.cell;
    let best: { distance: number; point: LocalPoint } | null = null;
    for (let ix = Math.floor((p.x - radius) / c); ix <= Math.floor((p.x + radius) / c); ix++) {
      for (let iy = Math.floor((p.y - radius) / c); iy <= Math.floor((p.y + radius) / c); iy++) {
        const list = this.cells.get(this.key(ix, iy));
        if (!list) continue;
        for (const index of list) {
          const ax = this.coords[index * 4]!;
          const ay = this.coords[index * 4 + 1]!;
          const dx = this.coords[index * 4 + 2]! - ax;
          const dy = this.coords[index * 4 + 3]! - ay;
          const l2 = dx * dx + dy * dy;
          const r = l2 > 0 ? Math.min(1, Math.max(0, ((p.x - ax) * dx + (p.y - ay) * dy) / l2)) : 0;
          const point = { x: ax + r * dx, y: ay + r * dy };
          const distance = Math.hypot(point.x - p.x, point.y - p.y);
          if (distance > radius || (best && distance >= best.distance)) continue;
          if (!accept(this.owners[index]!, point)) continue;
          best = { distance, point };
        }
      }
    }
    return best;
  }

  /** Vrai si le segment `a → b` touche ou croise un segment de la grille qu'accepte `accept` (propriétaire). */
  crosses(a: LocalPoint, b: LocalPoint, accept: (owner: string) => boolean = () => true): boolean {
    const c = this.cell;
    const seen = new Set<number>();
    for (let ix = Math.floor(Math.min(a.x, b.x) / c); ix <= Math.floor(Math.max(a.x, b.x) / c); ix++) {
      for (let iy = Math.floor(Math.min(a.y, b.y) / c); iy <= Math.floor(Math.max(a.y, b.y) / c); iy++) {
        const list = this.cells.get(this.key(ix, iy));
        if (!list) continue;
        for (const index of list) {
          if (seen.has(index)) continue;
          seen.add(index);
          const p = { x: this.coords[index * 4]!, y: this.coords[index * 4 + 1]! };
          const q = { x: this.coords[index * 4 + 2]!, y: this.coords[index * 4 + 3]! };
          if (segmentsTouch(a, b, p, q) && accept(this.owners[index]!)) return true;
        }
      }
    }
    return false;
  }
}

/** Vrai si les segments `a–b` et `p–q` ont un point commun. */
export function segmentsTouch(a: LocalPoint, b: LocalPoint, p: LocalPoint, q: LocalPoint): boolean {
  const cross = (o: LocalPoint, u: LocalPoint, v: LocalPoint): number => (u.x - o.x) * (v.y - o.y) - (u.y - o.y) * (v.x - o.x);
  const d1 = cross(p, q, a);
  const d2 = cross(p, q, b);
  const d3 = cross(a, b, p);
  const d4 = cross(a, b, q);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const eps = 1e-12;
  const within = (o: LocalPoint, u: LocalPoint, v: LocalPoint): boolean =>
    Math.min(o.x, u.x) - eps <= v.x && v.x <= Math.max(o.x, u.x) + eps && Math.min(o.y, u.y) - eps <= v.y && v.y <= Math.max(o.y, u.y) + eps;
  return (
    (Math.abs(d1) < eps && within(p, q, a)) ||
    (Math.abs(d2) < eps && within(p, q, b)) ||
    (Math.abs(d3) < eps && within(a, b, p)) ||
    (Math.abs(d4) < eps && within(a, b, q))
  );
}

/** Index des emprises (murs mitoyens) et des rues d'une ville, partagé par les façades et les petits volumes. */
export interface FacadeIndex {
  /** Côtés des emprises d'origine de tous les bâtiments, propriétaire `identifiant#partie`. */
  readonly neighbors: SegmentGrid;
  /** Tronçons des axes des rues. */
  readonly streets: SegmentGrid;
  /** Vrai si la ville a des rues (sinon les choix « côté rue » se rabattent sur tous les murs). */
  readonly hasStreets: boolean;
}

const FACADE_INDEXES = new WeakMap<FacadeContext, FacadeIndex>();

/** Index d'un contexte, construit une fois par objet `context` (façades et petits volumes le partagent). */
export function facadeIndex(context: FacadeContext): FacadeIndex {
  const known = FACADE_INDEXES.get(context);
  if (known) return known;
  const neighbors = new SegmentGrid(10);
  for (const building of context.buildings) {
    building.footprint.forEach((part, k) => {
      for (const ring of [part.outer, ...part.holes]) {
        for (let i = 0; i < ring.length; i++) neighbors.add(ring[i]!, ring[(i + 1) % ring.length]!, `${building.id}#${k}`);
      }
    });
  }
  const streets = new SegmentGrid(20);
  let hasStreets = false;
  for (const line of context.streets ?? []) {
    for (let i = 0; i + 1 < line.length; i++) {
      streets.add(line[i]!, line[i + 1]!, '');
      hasStreets = true;
    }
  }
  const index: FacadeIndex = { neighbors, streets, hasStreets };
  FACADE_INDEXES.set(context, index);
  return index;
}

/** Repère d'un mur `a → b` : direction `u`, normale extérieure `n` (à droite), longueur. */
export function wallFrame(a: LocalPoint, b: LocalPoint): { ux: number; uy: number; nx: number; ny: number; length: number } {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  return { ux, uy, nx: uy, ny: -ux, length };
}

/**
 * Coin au sommet `v` entre le mur entrant `prev → v` décalé de `dIn` et le mur sortant
 * `v → next` décalé de `dOut` (vers l'extérieur) ; `null` si l'angle est trop aigu (coin
 * plus loin que `maxRatio` × le plus grand débord) ou si les murs sont alignés avec des
 * débords différents.
 */
export function bandCorner(prev: LocalPoint, v: LocalPoint, next: LocalPoint, dIn: number, dOut: number, maxRatio: number): LocalPoint | null {
  if (dIn === 0 && dOut === 0) return v;
  const i = wallFrame(prev, v);
  const o = wallFrame(v, next);
  const denom = i.ux * o.nx + i.uy * o.ny;
  let s: number;
  if (Math.abs(denom) < 1e-9) {
    if (dIn !== dOut) return null;
    s = 0;
  } else {
    s = (dOut - dIn * (i.nx * o.nx + i.ny * o.ny)) / denom;
  }
  const p = { x: v.x + i.nx * dIn + i.ux * s, y: v.y + i.ny * dIn + i.uy * s };
  if (Math.hypot(p.x - v.x, p.y - v.y) > maxRatio * Math.max(dIn, dOut)) return null;
  return p;
}

/** Vrai si le mur `a → b` est posé sur un bord du rectangle de la zone (côté de coupe). */
function onZoneEdge(a: LocalPoint, b: LocalPoint, zone: LocalBBox): boolean {
  const eps = 1e-6;
  const same = (u: number, v: number, w: number): boolean => Math.abs(u - w) < eps && Math.abs(v - w) < eps;
  return same(a.x, b.x, zone.minX) || same(a.x, b.x, zone.maxX) || same(a.y, b.y, zone.minY) || same(a.y, b.y, zone.maxY);
}

/** Style des ouvertures d'une catégorie de scène (`null` : pas d'ouvertures, les monuments). */
function styleOf(category: BuildingSceneCategory): 'maison' | 'immeuble' | null {
  return category === 'maison' || category === 'immeuble' ? category : null;
}

/** Nombre d'étages retenu : BD TOPO, sinon hauteur ÷ `floorHeightM` ; jamais sous `minFloorHeightM` par étage. */
export function facadeFloors(building: Building, settings: FacadeSettings = FACADE_SETTINGS): number {
  const estimated = Math.max(1, Math.round(building.height / settings.floorHeightM));
  const floors = building.floors !== null && building.floors > 0 ? Math.round(building.floors) : estimated;
  return Math.max(1, Math.min(floors, Math.floor(building.height / settings.minFloorHeightM)));
}

/** Rangées de fenêtres : une par étage, dans la hauteur de l'étage, entre soubassement et corniche. */
function windowRows(
  ground: number,
  height: number,
  floors: number,
  style: WindowStyle,
  low: number,
  high: number,
): { z0: number; z1: number }[] {
  const rows: { z0: number; z1: number }[] = [];
  const floor = height / floors;
  for (let k = 0; k < floors; k++) {
    const bottom = ground + k * floor;
    const h = Math.min(style.heightM, floor - 1);
    let z0 = bottom + (floor - h) * 0.6;
    let z1 = z0 + h;
    z0 = Math.max(z0, low + 0.2);
    z1 = Math.min(z1, high - 0.15, bottom + floor - 0.2);
    if (z1 - z0 < 0.6) continue;
    rows.push({ z0, z1 });
  }
  return rows;
}

/**
 * Crée le planificateur des façades d'une ville : index des emprises (murs mitoyens) et
 * des rues (portes), puis `plan(input)` pour chaque bâtiment extrudé. `null` pour un
 * bâtiment sans façade (constructions légères, catégorie `autre`).
 */
export function createFacadePlanner(
  context: FacadeContext,
  settings: FacadeSettings = FACADE_SETTINGS,
  stats: FacadeStats | null = null,
): (input: FacadePlanInput) => BuildingFacadePlan | null {
  const { neighbors, streets } = facadeIndex(context);
  const zone = context.zone ?? null;
  const focus = context.focus ?? null;

  return (input) => {
    const { building, category, polygons, ground, base, eave } = input;
    if (building.lightweight || building.category === 'autre') return null;
    if (focus) {
      const cx = (building.bounds.minX + building.bounds.maxX) / 2;
      const cy = (building.bounds.minY + building.bounds.maxY) / 2;
      if (Math.hypot(cx - focus.x, cy - focus.y) > settings.maxDistanceM) {
        if (stats) stats.beyondDistance++;
        return null;
      }
    }
    const style = styleOf(category);
    const height = eave - ground;
    const bands = height >= settings.minBandsHeightM;
    const plinthTop = bands ? ground + settings.plinth.heightM : null;
    const corniceBottom = bands ? eave - settings.cornice.heightM : null;
    const floors = facadeFloors(building, settings);
    const windowStyle = style ? settings.windows[style] : null;
    const rows = windowStyle
      ? windowRows(ground, height, floors, windowStyle, plinthTop ?? ground, corniceBottom ?? eave)
      : [];
    // Hasard stable, une graine par famille : largeur des fenêtres, trame, place de la porte.
    const widthFactor = 1 + (buildingRandom(building.id, 'fenetres') - 0.5) * 0.16;
    const pitchFactor = 1 + (buildingRandom(building.id, 'trame') - 0.5) * 0.2;

    // Sorte de chaque mur.
    const kinds: WallKind[][][] = polygons.map((polygon) => {
      const k = building.footprint.indexOf(
        building.footprint.length === 1 ? building.footprint[0]! : sourcePart(building, interiorPoint(polygon)),
      );
      const own = `${building.id}#${k}`;
      return [polygon.outer, ...polygon.holes].map((ring) =>
        ring.map((a, i): WallKind => {
          const b = ring[(i + 1) % ring.length]!;
          if (zone && onZoneEdge(a, b, zone)) return 'coupe';
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          if (neighbors.nearest(mid, settings.partyWallDistanceM, (owner) => owner !== own)) return 'mitoyen';
          return Math.hypot(b.x - a.x, b.y - a.y) < settings.minWallLengthM ? 'courte' : 'facade';
        }),
      );
    });

    // Fenêtres de chaque mur de façade.
    const openings: Opening[][][][] = polygons.map((polygon, p) =>
      [polygon.outer, ...polygon.holes].map((ring, r) =>
        ring.map((a, i): Opening[] => {
          if (kinds[p]![r]![i] !== 'facade' || !windowStyle) return [];
          const length = Math.hypot(ring[(i + 1) % ring.length]!.x - a.x, ring[(i + 1) % ring.length]!.y - a.y);
          return windowColumns(length, windowStyle, widthFactor, pitchFactor, settings).flatMap(({ t0, t1 }) =>
            rows.map((row): Opening => ({ kind: 'fenetre', t0, t1, z0: row.z0, z1: row.z1, depth: settings.windowDepthM })),
          );
        }),
      ),
    );

    // Porte : une par bâtiment, au rez-de-chaussée du mur de façade (contour) le plus proche d'une rue.
    if (style) placeDoor(building, style, polygons, kinds, openings, streets, ground, height, floors, plinthTop, corniceBottom, eave, settings);

    const rings = polygons.map((polygon, p) =>
      [polygon.outer, ...polygon.holes].map((points, r): RingPlan => {
        const wallKinds = kinds[p]![r]!;
        const withBands = wallKinds.map((kind) => bands && (kind === 'facade' || kind === 'courte'));
        const corners = bands ? ringBandCorners(points, withBands, settings) : { plinth: null, cornice: null, fallbacks: 0 };
        if (stats) stats.bandFallbacks += corners.fallbacks;
        return {
          points,
          walls: wallKinds.map((kind, i) => ({ kind, bands: withBands[i]!, openings: openings[p]![r]![i]! })),
          plinthCorners: corners.plinth,
          corniceCorners: corners.cornice,
        };
      }),
    );

    if (stats) {
      stats.buildings++;
      for (const ring of rings.flat()) {
        for (const wall of ring.walls) {
          stats.walls[wall.kind]++;
          for (const o of wall.openings) {
            if (o.kind === 'porte') stats.doors++;
            else if (o.kind === 'fenetre') stats.windows++;
          }
        }
      }
    }
    return { building, category, ground, base, eave, plinthTop, corniceBottom, floors, rows, rings };
  };
}

/** Axes des fenêtres d'une rangée : trame régulière sur la longueur du mur, marges aux bouts. */
function windowColumns(
  length: number,
  style: WindowStyle,
  widthFactor: number,
  pitchFactor: number,
  settings: FacadeSettings,
): { t0: number; t1: number }[] {
  const width = style.widthM * widthFactor;
  let n = Math.min(settings.maxWindowsPerWall, Math.max(1, Math.floor(length / (style.pitchM * pitchFactor))));
  // Chaque fenêtre garde au moins la marge d'angle de chaque côté dans sa travée.
  while (n > 0 && length / n < width + 2 * settings.cornerMarginM) n--;
  const slot = length / Math.max(n, 1);
  const out: { t0: number; t1: number }[] = [];
  for (let j = 0; j < n; j++) {
    const c = (j + 0.5) * slot;
    out.push({ t0: c - width / 2, t1: c + width / 2 });
  }
  return out;
}

/**
 * Place la porte : mur de façade d'un contour (pas d'une cour) qui regarde la rue la plus
 * proche, sinon le plus long ; dans une travée tirée au hasard (maison) ou au milieu
 * (immeuble) ; les fenêtres du rez-de-chaussée qu'elle chevauche sont retirées.
 */
function placeDoor(
  building: Building,
  style: 'maison' | 'immeuble',
  polygons: readonly FootprintPolygon[],
  kinds: WallKind[][][],
  openings: Opening[][][][],
  streets: SegmentGrid,
  ground: number,
  height: number,
  floors: number,
  plinthTop: number | null,
  corniceBottom: number | null,
  eave: number,
  settings: FacadeSettings,
): void {
  const size = settings.doors[style];
  const z0 = plinthTop ?? ground;
  const z1 = Math.min(z0 + size.heightM, ground + height / floors - 0.15, (corniceBottom ?? eave) - 0.15);
  if (z1 - z0 < settings.minDoorHeightM) return;
  const candidates: { p: number; i: number; length: number; street: number }[] = [];
  polygons.forEach((polygon, p) => {
    const ring = polygon.outer;
    ring.forEach((a, i) => {
      if (kinds[p]![0]![i] !== 'facade') return;
      const b = ring[(i + 1) % ring.length]!;
      const { nx, ny, length } = wallFrame(a, b);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      // Seulement une rue devant le mur (du côté extérieur).
      const hit = streets.nearest(mid, settings.streetSearchM, (_, q) => (q.x - mid.x) * nx + (q.y - mid.y) * ny > 0);
      candidates.push({ p, i, length, street: hit ? hit.distance : Infinity });
    });
  });
  if (candidates.length === 0) return;
  candidates.sort((u, v) => u.street - v.street || v.length - u.length);
  const best = candidates[0]!;
  const length = best.length;
  const wallOpenings = openings[best.p]![0]![best.i]!;
  // Travées : celles des fenêtres (axes des fenêtres du rez-de-chaussée ou de l'étage), sinon le milieu.
  const axes = [...new Set(wallOpenings.map((o) => (o.t0 + o.t1) / 2))].sort((u, v) => u - v);
  const slots = axes.length > 0 ? axes : [length / 2];
  const index = style === 'immeuble' ? Math.floor((slots.length - 1) / 2) : Math.floor(buildingRandom(building.id, 'porte') * slots.length);
  const centre = slots[Math.min(index, slots.length - 1)]!;
  const margin = settings.cornerMarginM;
  const width = Math.min(size.widthM, length - 2 * margin, 2 * (centre - margin), 2 * (length - margin - centre));
  if (width < 0.8) return;
  const t0 = centre - width / 2;
  const t1 = centre + width / 2;
  const kept = wallOpenings.filter((o) => o.z0 >= z1 + 0.2 || o.t1 <= t0 - 0.3 || o.t0 >= t1 + 0.3);
  kept.push({ kind: 'porte', t0, t1, z0, z1, depth: settings.doorDepthM });
  openings[best.p]![0]![best.i] = kept;
}

/**
 * Coins des bandes (soubassement, corniche) d'un anneau. Un coin impossible (angle trop
 * aigu, murs alignés de débords différents) ou un mur décalé qui se retourne (trop court
 * entre deux angles rentrants) retire les bandes des murs concernés, jusqu'à ce que tout
 * tienne.
 */
function ringBandCorners(
  points: Ring,
  withBands: boolean[],
  settings: FacadeSettings,
): { plinth: LocalPoint[]; cornice: LocalPoint[]; fallbacks: number } {
  const n = points.length;
  let fallbacks = 0;
  for (;;) {
    const plinth: LocalPoint[] = [];
    const cornice: LocalPoint[] = [];
    const bad = new Set<number>();
    for (let i = 0; i < n; i++) {
      const prev = points[(i - 1 + n) % n]!;
      const v = points[i]!;
      const next = points[(i + 1) % n]!;
      const wIn = (i - 1 + n) % n;
      for (const [d, out] of [
        [settings.plinth.depthM, plinth],
        [settings.cornice.depthM, cornice],
      ] as const) {
        const corner = bandCorner(prev, v, next, withBands[wIn] ? d : 0, withBands[i] ? d : 0, settings.maxMiterRatio);
        if (!corner) {
          if (withBands[wIn]) bad.add(wIn);
          if (withBands[i]) bad.add(i);
        }
        out.push(corner ?? v);
      }
    }
    // Un mur décalé doit garder son sens (et au moins 5 cm).
    for (let i = 0; i < n; i++) {
      if (!withBands[i]) continue;
      const a = points[i]!;
      const b = points[(i + 1) % n]!;
      const { ux, uy } = wallFrame(a, b);
      for (const corners of [plinth, cornice]) {
        const s = corners[i]!;
        const e = corners[(i + 1) % n]!;
        if ((e.x - s.x) * ux + (e.y - s.y) * uy < 0.05) bad.add(i);
      }
    }
    if (bad.size === 0) return { plinth, cornice, fallbacks };
    for (const i of bad) withBands[i] = false;
    fallbacks += bad.size;
  }
}
