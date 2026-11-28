/**
 * Petits volumes du mode Détaillé (ticket 3/4 de l'epic « Bâtiments détaillés ») :
 * **cheminées** et **lucarnes** sur les toits à pans, **balcons** sur les immeubles,
 * **devantures** (vitrines, bandeau d'enseigne) au rez-de-chaussée des bâtiments
 * commerciaux. La géométrie est dans `extrasGeometry.ts`. Voir « Petits volumes du mode
 * Détaillé » dans `README.md`.
 *
 * Appelé une fois par bâtiment extrudé (`DetailBuilders.extras`), après le plan des façades
 * et avant les murs : devantures et balcons modifient ce plan (vitrines à la place des
 * fenêtres du rez-de-chaussée, portes-fenêtres derrière les balcons) ; cheminées et
 * lucarnes relisent le plan du toit (`planRoof`, `fieldHeight`). Hasard stable par
 * bâtiment (`buildingRandom`), une graine par famille.
 *
 * Fonctions pures, sans WebGL.
 */
import type { Building, FootprintPolygon } from '../../data/buildings';
import { pointInRing, signedArea } from '../../data/buildings/geometry';
import type { LocalBBox, LocalPoint } from '../../geo/types';
import { fieldHeight, interiorPoint, pitchedField, type PitchedField, type RoofPlane } from './detailedRoof';
import { balconyFacets, dormerFacets, prismFacets, type DormerShape, type PlaneFrame } from './extrasGeometry';
import {
  FACADE_SETTINGS,
  facadeIndex,
  segmentsTouch,
  wallFrame,
  type BuildingFacadePlan,
  type FacadeContext,
  type FacadeIndex,
  type Opening,
} from './facadePlan';
import { planRoofCached, sourcePart, type RoofPlan } from './roofPlan';
import { buildingRandom } from './seed';
import type { BuildingSceneCategory, Facet } from './types';

/** Intervalle `[min, max]` d'une valeur tirée au hasard (stable). */
type Range = readonly [number, number];

/**
 * Réglages (et budget) des petits volumes. Longueurs en mètres, angles en degrés, chances
 * dans [0, 1] (tirages stables par bâtiment).
 */
export const EXTRAS_SETTINGS = {
  /**
   * Budget : distance (m) au point de vue (`FacadeContext.focus`) au-delà de laquelle un
   * bâtiment n'a pas de petits volumes (la même que celle des façades).
   */
  maxDistanceM: FACADE_SETTINGS.maxDistanceM,
  /** Cheminées : maisons et petits immeubles à toit à pans, près du faîtage. */
  chimneys: {
    /** Gouttière au plus à cette hauteur du sol (petits immeubles). */
    maxEaveHeightM: 16,
    /** Emprise (m²) à partir de laquelle un bâtiment a une cheminée, puis deux. */
    areaForOneM2: 35,
    areaForTwoM2: 140,
    /** Chance d'en avoir une de moins. */
    skipChance: 0.25,
    /** Section : le long du faîtage × en travers (± `sizeJitter`). */
    lengthM: { maison: 0.6, immeuble: 0.9 },
    widthM: { maison: 0.5, immeuble: 0.6 },
    sizeJitter: 0.15,
    /** Distance du centre de la cheminée au faîtage. */
    ridgeOffsetM: [0.2, 0.9] as Range,
    /** Hauteur du haut de la cheminée au-dessus du faîtage. */
    aboveRidgeM: [0.5, 0.9] as Range,
    /** Base enfoncée sous le pan (au plus bas de la section). */
    sinkM: 0.3,
    /** Distance minimale aux murs (bords de l'emprise). */
    wallMarginM: 0.4,
    /** Écart minimal à une lucarne. */
    dormerGapM: 0.3,
  },
  /** Lucarnes : sur les toits à pans assez hauts et assez longs. */
  dormers: {
    /** Hauteur minimale du faîtage de l'aile principale au-dessus de la gouttière. */
    minRiseM: 1.6,
    /** Longueur minimale du faîtage (longueur de l'aile principale). */
    minRidgeLengthM: 6,
    /** Chance qu'un toit qui s'y prête en ait ; chance d'en avoir sur les deux pans. */
    chance: 0.6,
    bothSidesChance: 0.5,
    /** Largeur (± `widthJitter`), hauteur de la face avant au-dessus du pan, retrait depuis l'égout. */
    widthM: 1.3,
    widthJitter: 0.1,
    frontHeightM: 1.05,
    setbackM: 0.6,
    /** Petit toit à deux pans : pente. Appentis : chance, pente rapportée à celle du pan. */
    gablePitchDeg: 35,
    shedChance: 0.35,
    shedSlopeRatio: 0.4,
    /** Le petit toit s'enfonce de tant sous le pan à l'arrière ; le dessous, de tant sous le pan à l'avant. */
    buryM: 0.15,
    sinkM: 0.3,
    /** L'arrière reste à cette distance du faîtage ; profondeur maximale. */
    ridgeGapM: 0.35,
    maxDepthM: 4.5,
    /** Écart minimal entre deux lucarnes, marge aux bouts du faîtage, marge aux murs. */
    minGapM: 1.2,
    endMarginM: 0.5,
    wallMarginM: 0.3,
    /** Sans fenêtres de façade à suivre : une lucarne tous les tant de mètres. */
    uniformPitchM: 3.5,
    maxPerPan: 3,
    maxPerBuilding: 6,
    /** Fenêtre de la face avant : marges sur les côtés, en bas (au-dessus du pan), en haut ; creux. */
    window: { sideM: 0.22, sillM: 0.2, headM: 0.15, depthM: 0.12, minHeightM: 0.45 },
  },
  /** Balcons : immeubles seulement, murs de façade côté rue. */
  balconies: {
    /** Chance qu'un immeuble en ait. */
    chance: 0.55,
    /** Saillie, tirée par bâtiment. */
    depthM: [0.8, 1.2] as Range,
    slabThicknessM: 0.18,
    /** Dessus de la dalle au-dessus du plancher de l'étage. */
    slabAboveFloorM: 0.1,
    /** Garde-corps plein : hauteur au-dessus de la dalle, épaisseur. */
    parapetHeightM: 1.0,
    parapetThicknessM: 0.08,
    /** Débord de chaque côté de la fenêtre. */
    sideM: 0.35,
    /** Chance de chaque étage (au-dessus du rez-de-chaussée) d'avoir des balcons. */
    floorChance: 0.45,
    /** Une rue à moins de tant devant le mur (sans rues connues : tous les murs de façade). */
    streetSearchM: 25,
    /** Marge aux bouts du mur ; écart minimal aux autres ouvertures et aux autres bâtiments. */
    wallEndMarginM: 0.2,
    clearanceM: 0.15,
    maxPerBuilding: 16,
  },
  /** Devantures : rez-de-chaussée des bâtiments à usage commercial (BD TOPO), murs côté rue. */
  shopfronts: {
    /** Usages BD TOPO (`usage_1` ou `usage_2`, donc aussi les usages mixtes) qui ont des devantures. */
    usages: ['Commercial et services'] as readonly string[],
    minWallLengthM: 3,
    /** Allège au-dessus du soubassement. */
    sillM: 0.3,
    /** Largeur d'une vitrine (une par travée) ; trumeau minimal entre deux vitrines ; écart à la porte. */
    maxWidthM: 3.2,
    minWidthM: 1.2,
    pierM: 0.4,
    doorGapM: 0.3,
    /** Hauteur d'une vitrine. */
    minHeightM: 1.8,
    maxHeightM: 2.8,
    /** Creux des vitrines. */
    depthM: 0.25,
    streetSearchM: 25,
    /** Bandeau d'enseigne : hauteur, saillie, écart à la vitrine, sous les fenêtres de l'étage et la corniche, débord, marge aux bouts du mur. */
    sign: { heightM: 0.45, depthM: 0.08, gapM: 0.12, belowWindowsM: 0.15, belowCorniceM: 0.1, overhangM: 0.15, wallMarginM: 0.15 },
  },
} as const;

export type ExtrasSettings = typeof EXTRAS_SETTINGS;

/** Comptes des petits volumes (mode Détaillé), dans `stats.extras`. */
export interface ExtrasStats {
  /** Bâtiments qui ont reçu au moins un petit volume. */
  buildings: number;
  chimneys: number;
  dormers: number;
  balconies: number;
  /** Murs à devanture (un bandeau d'enseigne ou plus), vitrines (chacune à la place d'une fenêtre). */
  shopfronts: number;
  vitrines: number;
  /** Bâtiments sans petits volumes car trop loin du point de vue (`maxDistanceM`). */
  beyondDistance: number;
}

export function emptyExtrasStats(): ExtrasStats {
  return { buildings: 0, chimneys: 0, dormers: 0, balconies: 0, shopfronts: 0, vitrines: 0, beyondDistance: 0 };
}

/** Ce que reçoit le constructeur des petits volumes pour un bâtiment extrudé. */
export interface ExtrasInput {
  readonly building: Building;
  readonly category: BuildingSceneCategory;
  /** Emprise simplifiée et découpée (celle des murs et du toit). */
  readonly polygons: readonly FootprintPolygon[];
  readonly ground: number;
  readonly base: number;
  readonly eave: number;
  /** Plan des façades (`null` : murs extrudés, ni balcons ni devantures). */
  readonly facade: BuildingFacadePlan | null;
}

/** Résultat : le plan des façades à construire (modifié par les devantures et les balcons) et les facettes des volumes. */
export interface ExtrasResult {
  readonly facade: BuildingFacadePlan | null;
  readonly facets: readonly Facet[];
}

/** Constructeur des petits volumes (`DetailBuilders.extras`). */
export interface ExtrasBuilder {
  /** `null` : bâtiment sans petits volumes (plan des façades inchangé). */
  readonly build: (input: ExtrasInput) => ExtrasResult | null;
}

/** Réglages de `createExtrasBuilder` au-delà du contexte. */
export interface ExtrasOptions {
  /** `false` : ni cheminées ni lucarnes (toit inconnu, `options.roof`). Défaut : oui. */
  readonly roofs?: boolean;
}

const lerp = (range: Range, r: number): number => range[0] + (range[1] - range[0]) * r;

/** Distance d'un point au segment `a–b`. */
function segmentDistance(p: LocalPoint, a: LocalPoint, b: LocalPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const r = l2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(a.x + r * dx - p.x, a.y + r * dy - p.y);
}

/** Vrai si `p` est dans le polygone (hors des cours), à au moins `margin` de chacun de ses côtés. */
function insideWithMargin(p: LocalPoint, polygon: FootprintPolygon, margin: number): boolean {
  if (!pointInRing(p, polygon.outer) || polygon.holes.some((hole) => pointInRing(p, hole))) return false;
  for (const ring of [polygon.outer, ...polygon.holes]) {
    for (let i = 0; i < ring.length; i++) if (segmentDistance(p, ring[i]!, ring[(i + 1) % ring.length]!) < margin) return false;
  }
  return true;
}

function insideZone(points: readonly LocalPoint[], zone: LocalBBox | null): boolean {
  if (!zone) return true;
  return points.every((p) => p.x >= zone.minX && p.x <= zone.maxX && p.y >= zone.minY && p.y <= zone.maxY);
}

/** Hauteur d'un plan de toit au-dessus de la gouttière. */
function planeHeight(plane: RoofPlane, p: LocalPoint): number {
  return plane.a * p.x + plane.b * p.y + plane.c;
}

/** Hauteur de la « tente » d'une aile (minimum de ses plans) au-dessus de la gouttière. */
function tentHeight(planes: readonly RoofPlane[], p: LocalPoint): number {
  let min = Infinity;
  for (const plane of planes) min = Math.min(min, planeHeight(plane, p));
  return min;
}

/** Repère de l'aile principale d'un toit à pans : `s` le long du faîtage, `τ` en travers (signé). */
interface WingFrame {
  readonly plan: RoofPlan;
  readonly field: PitchedField;
  readonly polygon: FootprintPolygon;
  /** Indice du polygone dans `input.polygons` (et dans `facade.rings`). */
  readonly index: number;
  readonly center: LocalPoint;
  readonly u: LocalPoint;
  readonly v: LocalPoint;
  readonly halfLength: number;
  readonly halfWidth: number;
  /** Pente (tangente) des pans. */
  readonly slope: number;
  at(s: number, tau: number): LocalPoint;
}

/** Les ailes principales des toits à pans du bâtiment, une par morceau d'emprise, la plus grande d'abord. */
function pitchedWings(building: Building, polygons: readonly FootprintPolygon[]): WingFrame[] {
  const out: WingFrame[] = [];
  polygons.forEach((polygon, index) => {
    const part = building.footprint.length === 1 ? building.footprint[0]! : sourcePart(building, interiorPoint(polygon));
    const plan = planRoofCached(building, part);
    const field = pitchedField(plan);
    if (!field || !plan.rect) return;
    const { center, axis: u, halfLength, halfWidth } = plan.rect;
    const v = { x: -u.y, y: u.x };
    out.push({
      plan,
      field,
      polygon,
      index,
      center,
      u,
      v,
      halfLength,
      halfWidth,
      slope: field.slope,
      at: (s, tau) => ({ x: center.x + u.x * s + v.x * tau, y: center.y + u.y * s + v.y * tau }),
    });
  });
  return out.sort((a, b) => signedArea(b.polygon.outer) - signedArea(a.polygon.outer));
}

/** Emprise d'une lucarne dans le repère de son aile (`τ` signé), pour écarter les cheminées. */
interface DormerBox {
  readonly wing: WingFrame;
  readonly s0: number;
  readonly s1: number;
  readonly tau0: number;
  readonly tau1: number;
}

/**
 * Crée le constructeur des petits volumes d'une ville. `context` est celui des façades
 * (même objet : index des emprises et des rues partagé).
 */
export function createExtrasBuilder(
  context: FacadeContext,
  stats: ExtrasStats | null = null,
  options: ExtrasOptions = {},
  settings: ExtrasSettings = EXTRAS_SETTINGS,
): ExtrasBuilder {
  const index = facadeIndex(context);
  const zone = context.zone ?? null;
  const focus = context.focus ?? null;
  const roofs = options.roofs !== false;

  return {
    build(input) {
      const { building, category } = input;
      if (building.lightweight || building.category === 'autre' || building.category === 'monument' || category === 'monument') return null;
      if (focus) {
        const cx = (building.bounds.minX + building.bounds.maxX) / 2;
        const cy = (building.bounds.minY + building.bounds.maxY) / 2;
        if (Math.hypot(cx - focus.x, cy - focus.y) > settings.maxDistanceM) {
          if (stats) stats.beyondDistance++;
          return null;
        }
      }
      const facets: Facet[] = [];
      const counts = { chimneys: 0, dormers: 0, balconies: 0, shopfronts: 0, vitrines: 0 };
      const plan = input.facade;
      // Ouvertures de chaque mur, modifiables (devantures, balcons).
      const openings: Opening[][][][] | null = plan ? plan.rings.map((rings) => rings.map((ring) => ring.walls.map((w) => [...w.openings]))) : null;
      let changed = false;
      if (plan && openings) {
        const shopWalls = shopfronts(input, plan, openings, index, zone, settings, facets, counts);
        balconies(input, plan, openings, shopWalls, index, zone, settings, facets, counts);
        changed = counts.vitrines > 0 || counts.balconies > 0;
      }
      if (roofs) {
        const wings = pitchedWings(building, input.polygons);
        const dormerBoxes = dormers(input, wings, settings, facets, counts);
        chimneys(input, wings, dormerBoxes, settings, facets, counts);
      }
      if (stats) {
        if (facets.length > 0) stats.buildings++;
        stats.chimneys += counts.chimneys;
        stats.dormers += counts.dormers;
        stats.balconies += counts.balconies;
        stats.shopfronts += counts.shopfronts;
        stats.vitrines += counts.vitrines;
      }
      const facade =
        plan && openings && changed
          ? {
              ...plan,
              rings: plan.rings.map((rings, p) =>
                rings.map((ring, r) => ({ ...ring, walls: ring.walls.map((w, i) => ({ ...w, openings: openings[p]![r]![i]! })) })),
              ),
            }
          : plan;
      return { facade, facets };
    },
  };
}

type Counts = { chimneys: number; dormers: number; balconies: number; shopfronts: number; vitrines: number };

/** Murs de façade d'un contour (pas d'une cour), avec leur repère. */
function outerFacadeWalls(plan: BuildingFacadePlan): { p: number; i: number; a: LocalPoint; frame: ReturnType<typeof wallFrame> }[] {
  const out: { p: number; i: number; a: LocalPoint; frame: ReturnType<typeof wallFrame> }[] = [];
  plan.rings.forEach((rings, p) => {
    const ring = rings[0];
    if (!ring) return;
    ring.walls.forEach((wall, i) => {
      if (wall.kind !== 'facade') return;
      const a = ring.points[i]!;
      const b = ring.points[(i + 1) % ring.points.length]!;
      out.push({ p, i, a, frame: wallFrame(a, b) });
    });
  });
  return out;
}

/** Vrai si une rue passe devant le mur (à moins de `radius`, du côté extérieur) ; sans rues connues, toujours. */
function facesStreet(index: FacadeIndex, a: LocalPoint, frame: ReturnType<typeof wallFrame>, radius: number): boolean {
  if (!index.hasStreets) return true;
  const mid = { x: a.x + (frame.ux * frame.length) / 2, y: a.y + (frame.uy * frame.length) / 2 };
  return index.streets.nearest(mid, radius, (_, q) => (q.x - mid.x) * frame.nx + (q.y - mid.y) * frame.ny > 0) !== null;
}

/** Hauteur d'étage et haut du rez-de-chaussée d'un plan de façades. */
function storeys(plan: BuildingFacadePlan): { floor: number; groundTop: number } {
  const floor = (plan.eave - plan.ground) / plan.floors;
  return { floor, groundTop: plan.ground + floor };
}

const centre = (o: Opening): number => (o.t0 + o.t1) / 2;

/**
 * Devantures : sur les murs de façade côté rue d'un bâtiment à usage commercial (ou
 * mixte), chaque fenêtre du rez-de-chaussée devient une vitrine plus large et plus haute
 * (en creux, dans sa travée) ; un bandeau d'enseigne en légère saillie court au-dessus des
 * vitrines (coupé à la porte si elle monte trop haut). Renvoie les murs à devanture.
 */
function shopfronts(
  input: ExtrasInput,
  plan: BuildingFacadePlan,
  openings: Opening[][][][],
  index: FacadeIndex,
  zone: LocalBBox | null,
  settings: ExtrasSettings,
  facets: Facet[],
  counts: Counts,
): Set<string> {
  const walls = new Set<string>();
  const s = settings.shopfronts;
  const { building } = input;
  if (!s.usages.includes(building.usage1 ?? '') && !s.usages.includes(building.usage2 ?? '')) return walls;
  const { groundTop } = storeys(plan);
  const nextRow = plan.rows.find((row) => row.z0 >= groundTop - 1e-9);
  const z0 = (plan.plinthTop ?? plan.ground) + s.sillM;
  const signTop = Math.min(
    nextRow ? nextRow.z0 - s.sign.belowWindowsM : Infinity,
    (plan.corniceBottom ?? plan.eave) - s.sign.belowCorniceM,
    z0 + s.maxHeightM + s.sign.gapM + s.sign.heightM,
  );
  const signBottom = signTop - s.sign.heightM;
  const z1 = signBottom - s.sign.gapM;
  if (z1 - z0 < s.minHeightM) return walls;
  const margin = FACADE_SETTINGS.cornerMarginM;

  for (const { p, i, a, frame } of outerFacadeWalls(plan)) {
    const length = frame.length;
    if (length < s.minWallLengthM || !facesStreet(index, a, frame, s.streetSearchM)) continue;
    const list = openings[p]![0]![i]!;
    const windows = list.filter((o) => o.kind === 'fenetre');
    const ground = windows.filter((o) => o.z0 < groundTop);
    if (ground.length === 0) continue;
    const axes = [...new Set(windows.map(centre))].sort((u, v) => u - v);
    const spacing = axes.length > 1 ? Math.min(...axes.slice(1).map((c, k) => c - axes[k]!)) : length;
    const door = list.find((o) => o.kind === 'porte') ?? null;
    const replaced = new Set<Opening>();
    const vitrines: Opening[] = [];
    for (const w of ground) {
      const c = centre(w);
      let half = Math.min(s.maxWidthM / 2, (spacing - s.pierM) / 2, c - margin, length - margin - c);
      if (door && door.z0 < z1) half = Math.min(half, Math.abs(c - centre(door)) - (door.t1 - door.t0) / 2 - s.doorGapM);
      if (2 * half < s.minWidthM) continue;
      replaced.add(w);
      vitrines.push({ kind: 'vitrine', t0: c - half, t1: c + half, z0, z1, depth: s.depthM });
    }
    if (vitrines.length === 0) continue;

    // Bandeau d'enseigne : au-dessus des vitrines, d'un seul tenant sauf si la porte monte jusqu'à lui.
    const doorBlocks = door !== null && door.z1 > signBottom - 0.05;
    const bands: [number, number][] = [];
    for (const v of vitrines) {
      const t0 = Math.max(s.sign.wallMarginM, v.t0 - s.sign.overhangM);
      const t1 = Math.min(length - s.sign.wallMarginM, v.t1 + s.sign.overhangM);
      const last = bands[bands.length - 1];
      if (last && !(doorBlocks && door!.t0 >= last[1] && door!.t1 <= t0)) last[1] = t1;
      else bands.push([t0, t1]);
    }
    const signs: LocalPoint[][] = bands.map(([t0, t1]) => {
      const at = (t: number, n: number): LocalPoint => ({ x: a.x + frame.ux * t + frame.nx * n, y: a.y + frame.uy * t + frame.ny * n });
      return [at(t0, 0), at(t1, 0), at(t1, s.sign.depthM), at(t0, s.sign.depthM)];
    });
    if (!signs.every((sign) => insideZone(sign, zone))) continue;

    openings[p]![0]![i] = [...list.filter((o) => !replaced.has(o)), ...vitrines];
    for (const sign of signs) facets.push(...prismFacets(sign, signBottom, signTop, 'devanture'));
    walls.add(`${p}:${i}`);
    counts.shopfronts++;
    counts.vitrines += vitrines.length;
  }
  return walls;
}

/**
 * Balcons : immeubles d'au moins deux étages, murs de façade côté rue (jamais mitoyens,
 * coupés ni sur cour), à certains étages (tirés par bâtiment) et devant certaines fenêtres
 * (toutes, une sur deux, ou un balcon filant sur la rangée) ; la fenêtre derrière un balcon
 * devient une porte-fenêtre. Pas au premier étage au-dessus d'une devanture ; jamais au
 * contact d'une autre ouverture, d'un autre bâtiment, d'un autre mur ou du bord de la zone.
 */
function balconies(
  input: ExtrasInput,
  plan: BuildingFacadePlan,
  openings: Opening[][][][],
  shopWalls: ReadonlySet<string>,
  index: FacadeIndex,
  zone: LocalBBox | null,
  settings: ExtrasSettings,
  facets: Facet[],
  counts: Counts,
): void {
  const s = settings.balconies;
  const { building, category } = input;
  if (category !== 'immeuble' || building.category !== 'immeuble' || plan.floors < 2) return;
  const rnd = (salt: string): number => buildingRandom(building.id, salt);
  if (rnd('balcons') >= s.chance) return;
  const depth = lerp(s.depthM, rnd('balcons-saillie'));
  const r = rnd('balcons-motif');
  const pattern = r < 0.4 ? 'toutes' : r < 0.7 ? 'une-sur-deux' : 'filant';
  const parity = rnd('balcons-parite') < 0.5 ? 0 : 1;
  const floors: number[] = [];
  for (let k = 1; k < plan.floors; k++) if (rnd(`balcons-etage-${k}`) < s.floorChance) floors.push(k);
  if (floors.length === 0) floors.push(1 + Math.floor(rnd('balcons-etage') * (plan.floors - 1)));
  const { floor } = storeys(plan);
  const own = `${building.id}#`;
  const c = s.clearanceM;

  for (const { p, i, a, frame } of outerFacadeWalls(plan)) {
    if (!facesStreet(index, a, frame, s.streetSearchM)) continue;
    const length = frame.length;
    for (const k of floors) {
      if (k === 1 && shopWalls.has(`${p}:${i}`)) continue;
      const floorBottom = plan.ground + k * floor;
      const zFloor = floorBottom + s.slabAboveFloorM;
      const zBottom = zFloor - s.slabThicknessM;
      const zTop = zFloor + s.parapetHeightM;
      const list = openings[p]![0]![i]!;
      const row = list
        .filter((o) => o.kind === 'fenetre' && o.z0 >= floorBottom - 1e-9 && o.z0 < floorBottom + floor)
        .sort((u, v) => u.t0 - v.t0);
      if (row.length === 0) continue;
      const chosen = pattern === 'une-sur-deux' ? row.filter((_, j) => j % 2 === parity) : row;
      // Groupes de fenêtres d'un même balcon : une par balcon, réunies si les balcons se touchent ; toute la rangée pour un balcon filant.
      const groups: Opening[][] = [];
      for (const w of chosen) {
        const last = groups[groups.length - 1];
        if (last && (pattern === 'filant' || w.t0 - s.sideM < last[last.length - 1]!.t1 + s.sideM + 0.3)) last.push(w);
        else groups.push([w]);
      }
      for (const group of groups) {
        if (counts.balconies >= s.maxPerBuilding) return;
        const t0 = Math.max(s.wallEndMarginM, group[0]!.t0 - s.sideM);
        const t1 = Math.min(length - s.wallEndMarginM, group[group.length - 1]!.t1 + s.sideM);
        if (t0 > group[0]!.t0 - 0.1 || t1 < group[group.length - 1]!.t1 + 0.1) continue;
        if (Math.min(...group.map((w) => w.z1)) < zTop + 0.2) continue;
        // Aucune autre ouverture du mur au contact du balcon.
        const current = openings[p]![0]![i]!;
        if (current.some((o) => !group.includes(o) && o.t1 > t0 - c && o.t0 < t1 + c && o.z1 > zBottom - 0.05 && o.z0 < zTop + 0.05)) continue;
        // Ni hors de la zone, ni dans un autre bâtiment ou un autre mur du bâtiment.
        const at = (t: number, n: number): LocalPoint => ({ x: a.x + frame.ux * t + frame.nx * n, y: a.y + frame.uy * t + frame.ny * n });
        if (!insideZone([at(t0, 0), at(t0, depth), at(t1, depth), at(t1, 0)], zone)) continue;
        const outline: [LocalPoint, LocalPoint][] = [
          [at(t0 - c, 0.02), at(t0 - c, depth + c)],
          [at(t0 - c, depth + c), at(t1 + c, depth + c)],
          [at(t1 + c, depth + c), at(t1 + c, 0.02)],
        ];
        if (outline.some(([u, v]) => index.neighbors.crosses(u, v, (owner) => !owner.startsWith(own)))) continue;
        if (outline.some(([u, v]) => crossesPolygons(u, v, input.polygons))) continue;

        const shape = { t0, t1, depth, zBottom, zFloor, zTop, parapet: s.parapetThicknessM };
        const planeFrame: PlaneFrame = { origin: a, ux: frame.ux, uy: frame.uy, nx: frame.nx, ny: frame.ny };
        facets.push(...balconyFacets(planeFrame, shape));
        // Portes-fenêtres : les fenêtres derrière le balcon descendent jusqu'à sa dalle.
        openings[p]![0]![i] = current.map((o) => (group.includes(o) ? { ...o, z0: zFloor } : o));
        counts.balconies++;
      }
    }
  }
}

/** Vrai si le segment touche un côté des polygones d'emprise du bâtiment. */
function crossesPolygons(u: LocalPoint, v: LocalPoint, polygons: readonly FootprintPolygon[]): boolean {
  for (const polygon of polygons) {
    for (const ring of [polygon.outer, ...polygon.holes]) {
      for (let i = 0; i < ring.length; i++) if (segmentsTouch(u, v, ring[i]!, ring[(i + 1) % ring.length]!)) return true;
    }
  }
  return false;
}

/**
 * Lucarnes : sur l'aile principale d'un toit à pans assez haut (`minRiseM`) et assez long
 * (`minRidgeLengthM`), sur un pan ou les deux, en retrait de l'égout ; dans l'axe des
 * fenêtres de la façade en dessous (mur parallèle au faîtage, du côté du pan), sinon
 * régulièrement espacées. Chaque lucarne doit rester sur son pan (ni sur une croupe, ni
 * sous une autre aile, ni près d'un mur).
 */
function dormers(input: ExtrasInput, wings: readonly WingFrame[], settings: ExtrasSettings, facets: Facet[], counts: Counts): DormerBox[] {
  const s = settings.dormers;
  const { building, category, eave } = input;
  const boxes: DormerBox[] = [];
  if (category !== 'maison' && category !== 'immeuble') return boxes;
  const rnd = (salt: string): number => buildingRandom(building.id, salt);
  const wing = wings[0];
  if (!wing) return boxes;
  const k = wing.slope;
  const W = wing.halfWidth;
  const L = wing.halfLength;
  if (k * W < s.minRiseM || 2 * L < s.minRidgeLengthM) return boxes;
  if (rnd('lucarnes') >= s.chance) return boxes;

  const width = s.widthM * (1 + (rnd('lucarnes-largeur') - 0.5) * 2 * s.widthJitter);
  const tauFront = W - s.setbackM;
  const hFront = k * s.setbackM;
  const zEave = eave + hFront + s.frontHeightM;
  // Deux formes possibles ; chacune doit tenir sous le faîtage (arrière à `ridgeGapM`) et rester courte.
  const gableTop = zEave + (width / 2) * Math.tan((s.gablePitchDeg * Math.PI) / 180);
  const gableBack = W - (gableTop - eave + s.buryM) / k;
  const k2 = k * s.shedSlopeRatio;
  const shedBack = tauFront - (s.frontHeightM + s.buryM) / (k - k2);
  const fits = (back: number): boolean => back >= s.ridgeGapM && tauFront - back <= s.maxDepthM;
  const preferShed = rnd('lucarnes-forme') < s.shedChance;
  const kind: DormerShape['kind'] | null =
    preferShed && fits(shedBack) ? 'appentis' : fits(gableBack) ? 'deux-pans' : fits(shedBack) ? 'appentis' : null;
  if (!kind) return boxes;
  const tauBack = kind === 'deux-pans' ? gableBack : shedBack;
  const zTop = kind === 'deux-pans' ? gableTop : zEave + k2 * (tauFront - tauBack);
  const w = s.window;
  const wz0 = eave + hFront + w.sillM;
  const wz1 = zEave - w.headM;
  const window: Opening | null =
    wz1 - wz0 >= w.minHeightM && width - 2 * w.sideM >= 0.4
      ? { kind: 'fenetre', t0: w.sideM, t1: width - w.sideM, z0: wz0, z1: wz1, depth: w.depthM }
      : null;

  const sides = rnd('lucarnes-cotes') < s.bothSidesChance ? [1, -1] : [rnd('lucarnes-cote') < 0.5 ? 1 : -1];
  for (const sigma of sides) {
    const n = { x: wing.v.x * sigma, y: wing.v.y * sigma };
    const plane = (p: LocalPoint): number => k * (W - sigma * ((p.x - wing.center.x) * wing.v.x + (p.y - wing.center.y) * wing.v.y));
    const at = (sAlong: number, tau: number): LocalPoint => wing.at(sAlong, sigma * tau);
    // Axes des fenêtres du mur sous le pan (parallèle au faîtage, normale du côté du pan, à l'égout).
    let axes: number[] = [];
    const facadeRings = input.facade?.rings[wing.index]?.[0];
    if (facadeRings) {
      let best = -1;
      facadeRings.walls.forEach((wall, i) => {
        const a = facadeRings.points[i]!;
        const b = facadeRings.points[(i + 1) % facadeRings.points.length]!;
        const f = wallFrame(a, b);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const across = sigma * ((mid.x - wing.center.x) * wing.v.x + (mid.y - wing.center.y) * wing.v.y);
        if (Math.abs(f.ux * wing.u.x + f.uy * wing.u.y) < 0.97 || f.nx * n.x + f.ny * n.y < 0.97 || Math.abs(across - W) > 1) return;
        const windows = wall.openings.filter((o) => o.kind === 'fenetre');
        if (windows.length <= best) return;
        best = windows.length;
        axes = [...new Set(windows.map(centre))].map((t) => (a.x + f.ux * t - wing.center.x) * wing.u.x + (a.y + f.uy * t - wing.center.y) * wing.u.y);
      });
    }
    if (axes.length === 0) {
      const count = Math.max(1, Math.min(s.maxPerPan, Math.floor((2 * L) / s.uniformPitchM)));
      axes = Array.from({ length: count }, (_, j) => -L + ((j + 0.5) * 2 * L) / count);
    }
    // Dans la longueur du faîtage, espacées, au plus `maxPerPan` (prises régulièrement).
    const spaced: number[] = [];
    for (const sAxis of axes.filter((x) => Math.abs(x) <= L - width / 2 - s.endMarginM).sort((u, v) => u - v)) {
      if (spaced.length === 0 || sAxis - spaced[spaced.length - 1]! >= width + s.minGapM) spaced.push(sAxis);
    }
    const picked =
      spaced.length <= s.maxPerPan
        ? spaced
        : Array.from({ length: s.maxPerPan }, (_, j) => spaced[Math.round(((j + 0.5) * spaced.length) / s.maxPerPan - 0.5)]!);
    for (const sAxis of picked) {
      if (counts.dormers >= s.maxPerBuilding) return boxes;
      const s0 = sAxis - width / 2;
      const s1 = sAxis + width / 2;
      // Sur son pan partout : dans l'emprise loin des murs, et le toit y est ce pan (pas une croupe, pas une autre aile).
      let ok = true;
      for (const sp of [s0, sAxis, s1]) {
        for (const tau of [tauBack, (tauBack + tauFront) / 2, tauFront]) {
          const q = at(sp, tau);
          if (!insideWithMargin(q, wing.polygon, s.wallMarginM) || Math.abs(fieldHeight(wing.field, q) - plane(q)) > 1e-6) ok = false;
        }
      }
      if (!ok) continue;
      // Face avant à gauche vue de devant : `u` le long de la face, à droite de la normale.
      const right = { x: n.y, y: -n.x };
      const along = right.x * wing.u.x + right.y * wing.u.y > 0 ? 1 : -1;
      const frontLeft = at(along > 0 ? s0 : s1, tauFront);
      facets.push(
        ...dormerFacets({
          kind,
          frontLeft,
          ux: wing.u.x * along,
          uy: wing.u.y * along,
          nx: n.x,
          ny: n.y,
          width,
          depth: tauFront - tauBack,
          zBottom: eave + hFront - s.sinkM,
          zEave,
          zTop,
          window,
        }),
      );
      boxes.push({ wing, s0, s1, tau0: Math.min(sigma * tauBack, sigma * tauFront), tau1: Math.max(sigma * tauBack, sigma * tauFront) });
      counts.dormers++;
    }
  }
  return boxes;
}

/**
 * Cheminées : 0 à 2 par maison ou petit immeuble à toit à pans selon la surface, sur
 * l'aile principale, près du faîtage ; base enfoncée sous le pan au plus bas de sa section
 * (aucun vide visible), haut au-dessus du faîtage. Jamais près d'un mur, d'une lucarne,
 * ni sous une autre aile plus haute.
 */
function chimneys(
  input: ExtrasInput,
  wings: readonly WingFrame[],
  dormerBoxes: readonly DormerBox[],
  settings: ExtrasSettings,
  facets: Facet[],
  counts: Counts,
): void {
  const s = settings.chimneys;
  const { building, category, ground, eave } = input;
  if (category !== 'maison' && category !== 'immeuble') return;
  if (building.category !== 'maison' && building.category !== 'immeuble') return;
  if (eave - ground > s.maxEaveHeightM) return;
  const wing = wings[0];
  if (!wing) return;
  const rnd = (salt: string): number => buildingRandom(building.id, salt);
  let count = building.area < s.areaForOneM2 ? 0 : building.area < s.areaForTwoM2 ? 1 : 2;
  if (count > 0 && rnd('cheminees') < s.skipChance) count--;
  const style = category;
  const tent = wing.field.wings[0]!;
  const ridge = wing.slope * wing.halfWidth;
  const L = wing.halfLength;

  for (let j = 0; j < count; j++) {
    const length = s.lengthM[style] * (1 + (2 * rnd(`cheminee-${j}-longueur`) - 1) * s.sizeJitter);
    const width = s.widthM[style] * (1 + (2 * rnd(`cheminee-${j}-largeur`) - 1) * s.sizeJitter);
    const along = count === 1 ? (rnd(`cheminee-${j}-s`) * 1.2 - 0.6) * L : (j === 0 ? -1 : 1) * (0.25 + 0.45 * rnd(`cheminee-${j}-s`)) * L;
    const side = rnd(`cheminee-${j}-cote`) < 0.5 ? 1 : -1;
    const offset = side * lerp(s.ridgeOffsetM, rnd(`cheminee-${j}-faitage`));
    // Deux essais : la place tirée, puis plus près du milieu, de l'autre côté du faîtage.
    for (const [sc, tc] of [
      [along, offset],
      [along / 2, -offset],
    ] as const) {
      const corners = [
        wing.at(sc - length / 2, tc - width / 2),
        wing.at(sc + length / 2, tc - width / 2),
        wing.at(sc + length / 2, tc + width / 2),
        wing.at(sc - length / 2, tc + width / 2),
      ];
      if (!corners.every((q) => insideWithMargin(q, wing.polygon, s.wallMarginM))) continue;
      // Sous elle, le toit est la tente de l'aile principale (pas une autre aile plus haute).
      const heights = corners.map((q) => tentHeight(tent, q));
      if (corners.some((q, m) => Math.abs(fieldHeight(wing.field, q) - heights[m]!) > 1e-6)) continue;
      const g = s.dormerGapM;
      const clash = dormerBoxes.some(
        (d) =>
          d.wing === wing &&
          sc + length / 2 > d.s0 - g &&
          sc - length / 2 < d.s1 + g &&
          tc + width / 2 > d.tau0 - g &&
          tc - width / 2 < d.tau1 + g,
      );
      if (clash) continue;
      // La tente est concave : sur la section (convexe), son minimum est à un coin.
      const bottom = eave + Math.min(...heights) - s.sinkM;
      const top = eave + ridge + lerp(s.aboveRidgeM, rnd(`cheminee-${j}-hauteur`));
      facets.push(...prismFacets(corners, bottom, top, 'cheminee'));
      counts.chimneys++;
      break;
    }
  }
}
