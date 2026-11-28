/**
 * Choix du toit d'un bâtiment en mode « Détaillé » : forme (plat, plat avec acrotère,
 * deux pans, croupe, toit composé de plusieurs ailes) et pente, d'après les altitudes du
 * toit de la BD TOPO quand elles existent et sont cohérentes, sinon une pente plausible
 * tirée d'une graine stable. Logique pure, voir « Toits du mode Détaillé » dans `README.md`.
 */
import type { Building, FootprintPolygon } from '../../data/buildings';
import { signedArea } from '../../data/buildings/geometry';
import type { LocalPoint } from '../../geo/types';
import { minAreaRect, type OrientedRect } from './orientedRect';
import { decomposeWings } from './roofWings';
import { buildingRandom } from './seed';
import { isSimpleRing, simplifyRing } from './simplify';
import { DEFAULT_MIN_AREA_M2, DEFAULT_SIMPLIFY_TOLERANCE_M } from './types';

/**
 * Forme de toit d'une partie d'emprise :
 * - `plat`, `acrotere` : toit plat (avec acrotère : muret, toit creusé) ;
 * - `deux-pans` : rectangle allongé, faîtage sur le grand axe, deux pignons ;
 * - `croupe` : presque carré, quatre pans (pyramide sur un carré) ;
 * - `compose` : emprise en L, T, U… décomposée en ailes rectangulaires en croupe (une ou
 *   plusieurs), réunies ; ce qu'elles ne couvrent pas (petits redents) reste à la gouttière
 *   (noues et arêtiers aux jonctions).
 */
export type RoofKind = 'plat' | 'acrotere' | 'deux-pans' | 'croupe' | 'compose';

/** Formes de toit, dans un ordre stable (comptes). */
export const ROOF_KINDS: readonly RoofKind[] = ['plat', 'acrotere', 'deux-pans', 'croupe', 'compose'];

/**
 * Pourquoi ce toit :
 * - `donnee` : altitudes du toit BD TOPO (pente mesurée, ou différence nulle → plat) ;
 * - `defaut` : pas de donnée (ou donnée incohérente) → pente plausible par type ;
 * - `grand` : emprise trop large ou trop vaste pour un toit à pans ;
 * - `usage` : usage industriel, ou commercial sans donnée de toit ;
 * - `forme` : emprise qui ne se ramène pas à des rectangles (cour intérieure, forme tourmentée) ;
 * - `leger` : construction légère, serre, silo, abri (catégorie `autre` sans donnée).
 */
export type RoofReason = 'donnee' | 'defaut' | 'grand' | 'usage' | 'forme' | 'leger';

export const ROOF_REASONS: readonly RoofReason[] = ['donnee', 'defaut', 'grand', 'usage', 'forme', 'leger'];

/** Réglages du choix des toits. Pentes en degrés, longueurs en mètres. */
export const ROOF_SETTINGS = {
  /**
   * Pente par défaut sans donnée, par catégorie de données (`null` : toit plat). Région
   * toulousaine et tarnaise : tuiles canal, pente de 30 à 35 % (et non degrés), soit 17 à
   * 19°. Vérifié sur la BD TOPO d'Albi (28/11/2026) : maisons de 8 à 12 m de large, pente
   * médiane 11 à 17° (hauteur du toit médiane 1,3 m). Les églises et chapelles sans
   * modèle détaillé ont des toits plus raides.
   */
  defaultPitchDeg: { maison: 17, immeuble: 17, monument: 30, autre: null } as Readonly<Record<Building['category'], number | null>>,
  /** Écart tiré au hasard (graine : identifiant IGN) autour de la pente par défaut (±). */
  pitchJitterDeg: 2,
  /** Hauteur de toit BD TOPO sous laquelle le toit est plat (m). */
  minRiseM: 0.3,
  /** Pente mesurée sous laquelle le toit est plat. */
  minPitchDeg: 5,
  /** Pente mesurée au-delà de laquelle la donnée est jugée incohérente (cheminée, mitoyen plus haut…). */
  maxPitchDeg: 45,
  /** Largeur (petit côté du rectangle, ou de l'aile la plus large) au-delà de laquelle le toit est plat. */
  maxPitchedWidthM: 24,
  /** Surface au-delà de laquelle le toit est plat (m²). */
  maxPitchedAreaM2: 1500,
  /** Emprise / rectangle orienté minimal sous lequel l'emprise est décomposée en ailes (`roofWings.ts`). */
  minFill: 0.8,
  /** Longueur / largeur à partir de laquelle le toit a deux pans (en deçà : croupe). */
  gableMinAspect: 1.3,
  /** Surface minimale d'un toit plat avec acrotère (m²) ; en dessous, toit plat simple. */
  parapetMinAreaM2: 40,
  /**
   * Acrotère : épaisseur du muret (m) et profondeur du toit sous son sommet (m). Le sommet
   * de l'acrotère est à la gouttière (la `hauteur` BD TOPO d'un toit plat va au sommet) :
   * le bâtiment garde la hauteur du mode Simple, le toit est creusé dedans.
   */
  parapetThicknessM: 0.3,
  parapetDepthM: 0.6,
} as const;

/** Usages BD TOPO qui gardent un toit plat (avec acrotère). */
const FLAT_USAGES: readonly string[] = ['Industriel'];
/** Usages BD TOPO qui gardent un toit plat sauf si la BD TOPO mesure une pente. */
const FLAT_UNLESS_MEASURED_USAGES: readonly string[] = ['Commercial et services'];

/** Une aile d'un toit à pans : rectangle orienté (faîtage le long de `rect.axis`). */
export interface RoofWing {
  readonly rect: OrientedRect;
  /** Vrai : croupe (quatre pans) ; faux : deux pans et deux pignons. */
  readonly hip: boolean;
}

/** Toit choisi pour une partie d'emprise. */
export interface RoofPlan {
  readonly kind: RoofKind;
  readonly reason: RoofReason;
  /** Ailes du toit à pans (une seule pour `deux-pans` et `croupe`), vide pour un toit plat. */
  readonly wings: readonly RoofWing[];
  /** Aile principale (`wings[0].rect`), `null` pour un toit plat. */
  readonly rect: OrientedRect | null;
  /** Pente des pans (degrés), 0 pour un toit plat. */
  readonly pitchDeg: number;
  /** Hauteur du plus haut faîtage au-dessus de la gouttière (m), 0 pour un toit plat. */
  readonly rise: number;
}

function flatPlan(building: Building, area: number, reason: RoofReason, parapet: boolean): RoofPlan {
  const kind = parapet && !building.lightweight && area >= ROOF_SETTINGS.parapetMinAreaM2 ? 'acrotere' : 'plat';
  return { kind, reason, wings: [], rect: null, pitchDeg: 0, rise: 0 };
}

/** Pente par défaut d'un bâtiment (degrés), avec son écart stable, ou `null` (toit plat). */
export function defaultPitchDeg(building: Building): number | null {
  const base = ROOF_SETTINGS.defaultPitchDeg[building.category];
  if (base === null) return null;
  return base + (2 * buildingRandom(building.id, 'pente-toit') - 1) * ROOF_SETTINGS.pitchJitterDeg;
}

/**
 * Choisit le toit d'une partie d'emprise (`part`, celle de `building.footprint`, entière :
 * un bâtiment découpé au bord de la zone garde le toit de son emprise complète).
 *
 * Règle (la première qui s'applique) :
 * 1. construction légère → plat ;
 * 2. forme : emprise proche de son rectangle orienté minimal (`minFill`) → une aile ;
 *    sinon décomposition en ailes (`decomposeWings`) ; cour intérieure ou emprise qui ne
 *    se décompose pas → plat (acrotère) ;
 * 3. trop large (`maxPitchedWidthM`, aile la plus large) ou trop vaste
 *    (`maxPitchedAreaM2`) → plat (acrotère) ;
 * 4. usage industriel → plat (acrotère) ;
 * 5. altitudes du toit BD TOPO connues : hauteur `max − min` sous `minRiseM`, ou pente
 *    sous `minPitchDeg` → plat ; pente jusqu'à `maxPitchDeg` → pans à cette hauteur ;
 *    au-delà, donnée incohérente → étape 6 ;
 * 6. usage commercial, ou catégorie sans pente par défaut (`autre`) → plat ; sinon pente
 *    par défaut de la catégorie, ± `pitchJitterDeg` tiré de l'identifiant IGN.
 *
 * Une seule aile : deux pans (faîtage sur le grand axe) si longueur / largeur ≥
 * `gableMinAspect`, sinon croupe. Plusieurs ailes : toutes en croupe (`compose`), à la
 * même pente ; la hauteur mesurée est celle du faîtage de l'aile la plus large.
 */
export function planRoof(building: Building, part: FootprintPolygon): RoofPlan {
  // Les cours de moins de `DEFAULT_MIN_AREA_M2` sont bouchées par la simplification : ignorées ici aussi.
  const holes = part.holes.filter((hole) => -signedArea(hole) >= DEFAULT_MIN_AREA_M2);
  const area = signedArea(part.outer) + holes.reduce((sum, hole) => sum + signedArea(hole), 0);
  const parapet = building.category !== 'maison' && building.category !== 'autre';
  if (building.lightweight) return flatPlan(building, area, 'leger', false);
  const frame = holes.length === 0 ? minAreaRect(part.outer) : null;
  if (!frame) return flatPlan(building, area, 'forme', parapet);
  if (area > ROOF_SETTINGS.maxPitchedAreaM2) return flatPlan(building, area, 'grand', true);

  let wings: RoofWing[];
  let decomposed = false;
  if (area / (4 * frame.halfLength * frame.halfWidth) >= ROOF_SETTINGS.minFill) {
    wings = [{ rect: frame, hip: frame.halfLength < ROOF_SETTINGS.gableMinAspect * frame.halfWidth }];
  } else {
    // Sur le contour simplifié (moins de bruit, de sommets rentrants parasites) ; sans risque :
    // un toit composé ne descend jamais sous la gouttière, même hors de ses ailes.
    const simplified = simplifyRing(part.outer, DEFAULT_SIMPLIFY_TOLERANCE_M);
    const outer = simplified.length >= 3 && isSimpleRing(simplified) && signedArea(simplified) > 0 ? simplified : part.outer;
    const rects = decomposeWings({ outer, holes: [] }, frame);
    if (!rects) return flatPlan(building, area, 'forme', parapet);
    wings = rects.map((rect) => ({ rect, hip: true }));
    decomposed = true;
  }
  const width = Math.max(...wings.map((w) => w.rect.halfWidth));
  if (2 * width > ROOF_SETTINGS.maxPitchedWidthM) return flatPlan(building, area, 'grand', true);
  const usage = building.usage1 ?? '';
  if (FLAT_USAGES.includes(usage)) return flatPlan(building, area, 'usage', true);

  const kind: RoofKind = decomposed ? 'compose' : wings[0]!.hip ? 'croupe' : 'deux-pans';
  const pitched = (pitchDeg: number, rise: number, reason: RoofReason): RoofPlan => ({
    kind,
    reason,
    wings,
    rect: wings[0]!.rect,
    pitchDeg,
    rise,
  });

  const { roofMin, roofMax } = building.altitudes;
  if (roofMin !== null && roofMax !== null) {
    const rise = roofMax - roofMin;
    if (!(rise >= ROOF_SETTINGS.minRiseM)) return flatPlan(building, area, 'donnee', parapet);
    const pitchDeg = (Math.atan(rise / width) * 180) / Math.PI;
    if (pitchDeg < ROOF_SETTINGS.minPitchDeg) return flatPlan(building, area, 'donnee', parapet);
    if (pitchDeg <= ROOF_SETTINGS.maxPitchDeg) return pitched(pitchDeg, rise, 'donnee');
  }
  if (FLAT_UNLESS_MEASURED_USAGES.includes(usage)) return flatPlan(building, area, 'usage', true);
  const pitchDeg = defaultPitchDeg(building);
  if (pitchDeg === null) return flatPlan(building, area, 'leger', false);
  return pitched(pitchDeg, width * Math.tan((pitchDeg * Math.PI) / 180), 'defaut');
}

const PLANS = new WeakMap<Building, Map<FootprintPolygon, RoofPlan>>();

/**
 * `planRoof` retenu par bâtiment et partie (objets d'origine, immuables) : le toit et les
 * petits volumes posés dessus (`extras.ts`) lisent le même plan sans le recalculer.
 */
export function planRoofCached(building: Building, part: FootprintPolygon): RoofPlan {
  let plans = PLANS.get(building);
  if (!plans) PLANS.set(building, (plans = new Map()));
  let plan = plans.get(part);
  if (!plan) plans.set(part, (plan = planRoof(building, part)));
  return plan;
}

/** Vrai si le point est dans l'anneau (règle pair-impair). */
function insideRing(p: LocalPoint, ring: readonly LocalPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Partie de `building.footprint` d'où vient un morceau d'emprise (simplifié, découpé) :
 * celle qui contient le point `probe` du morceau, sinon la première.
 */
export function sourcePart(building: Building, probe: LocalPoint): FootprintPolygon {
  const parts = building.footprint;
  if (parts.length === 1) return parts[0]!;
  return parts.find((part) => insideRing(probe, part.outer)) ?? parts[0]!;
}
