/**
 * Réglages communs à la construction des routes, de l'eau et de la végétation.
 *
 * Toutes les distances sont en mètres. Les valeurs par défaut sont exportées pour être
 * lues (et citées) ailleurs ; chaque fonction `build*` accepte une surcharge partielle.
 */
import type { LocalBBox, LocalPoint, LonLat } from '../../geo/types';

/** Catégories SVG des objets construits dans ce dossier. */
export type GroundCategory = 'route' | 'eau' | 'vegetation';

/**
 * Relief sur lequel draper les objets. Une `Heightmap` (`src/data/terrain/`) convient
 * telle quelle ; `step` et `bounds` servent à caler l'échantillonnage sur ses nœuds.
 */
export interface GroundRelief {
  /** Altitude (m) au point local ; `NaN` si inconnue. */
  heightAt(x: number, y: number): number;
  /** Pas de la grille d'altitudes (m), s'il y en a une. */
  readonly step?: number;
  /** Emprise des nœuds de la grille : l'échantillonnage part du coin nord-ouest. */
  readonly bounds?: LocalBBox;
  /** Altitude minimale connue (m) : remplace les altitudes inconnues. */
  readonly minElevation?: number;
}

/**
 * Surélévation de chaque catégorie au-dessus du relief, en mètres.
 *
 * Elle évite le scintillement (« z-fighting ») avec le maillage du terrain, qui ne
 * passe pas exactement par les mêmes points : le terrain est triangulé sur ses nœuds,
 * les objets drapés sont échantillonnés sur leurs propres sommets. Les routes sont
 * plus hautes que la végétation pour rester visibles quand elles traversent un parc.
 * À augmenter si le terrain perce encore (relief très accidenté, pas de grille grossier).
 */
export const DEFAULT_GROUND_OFFSETS: Readonly<Record<GroundCategory, number>> = {
  route: 0.3,
  eau: 0.2,
  vegetation: 0.15,
};

/** Tolérance par défaut de la simplification des tracés (Douglas-Peucker), en mètres. */
export const DEFAULT_SIMPLIFY_TOLERANCE = 0.5;

/** Pas de drapage quand le relief n'a pas de grille (m). */
export const DEFAULT_DRAPE_SPACING = 5;

/** Épaisseur par défaut du tablier des ponts (m) ; 0 = tablier sans flancs. */
export const DEFAULT_BRIDGE_THICKNESS = 1;

/**
 * Montée maximale du plan d'eau au-dessus du minimum du relief (m), pour recouvrir les
 * bosses du relief à l'intérieur de la surface (voir `water.ts`). 0 = minimum strict.
 */
export const DEFAULT_MAX_WATER_RISE = 1;

/** Nombre maximal d'arbres isolés construits (au-delà, un sur n est gardé). */
export const MAX_TREES = 1500;

/** Largeur minimale d'un ruban (m) : en dessous, il ne se voit plus. */
export const MIN_RIBBON_WIDTH = 1;

/** Réglages de la construction du sol (tous facultatifs). */
export interface GroundOptions {
  /** Tolérance de simplification des tracés (m). 0 = pas de simplification. */
  readonly simplifyTolerance?: number;
  /**
   * Pas d'échantillonnage du relief le long des routes et dans les surfaces drapées (m).
   * Par défaut : le pas de la grille d'altitudes, sinon `DEFAULT_DRAPE_SPACING`.
   */
  readonly drapeSpacing?: number;
  /** Surélévation par catégorie (m), voir `DEFAULT_GROUND_OFFSETS`. */
  readonly offsets?: Partial<Record<GroundCategory, number>>;
  /** Épaisseur du tablier des ponts (m). */
  readonly bridgeThickness?: number;
  /** Montée maximale du plan d'eau au-dessus du minimum du relief (m). */
  readonly maxWaterRise?: number;
  /** Nombre maximal d'arbres isolés. */
  readonly maxTrees?: number;
  /**
   * Altitude (m) placée au `y = 0` de la scène. 0 par défaut : les altitudes de la scène
   * sont les altitudes réelles (NGF), comme celles du relief.
   */
  readonly baseAltitude?: number;
  /** Altitude (m) utilisée où le relief n'a pas de donnée ; par défaut son minimum, sinon 0. */
  readonly fallbackAltitude?: number;
  /**
   * Repère de la zone (`zoneData.frame`) : situe les objets sur la Terre, pour reconnaître
   * un monument par son nom et sa position (Pont-Vieux d'Albi, voir `pontVieux.ts`).
   */
  readonly geoFrame?: { toLonLat(p: LocalPoint): LonLat };
}

/** Réglages complets, après application des valeurs par défaut. */
export interface ResolvedGroundOptions {
  readonly simplifyTolerance: number;
  readonly drapeSpacing: number;
  readonly offsets: Readonly<Record<GroundCategory, number>>;
  readonly bridgeThickness: number;
  readonly maxWaterRise: number;
  readonly maxTrees: number;
  readonly baseAltitude: number;
  readonly fallbackAltitude: number;
}

function nonNegative(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!(value >= 0) || !Number.isFinite(value)) {
    throw new RangeError(`Réglage du sol invalide : ${name} = ${value}.`);
  }
  return value;
}

/** Applique les valeurs par défaut et vérifie les réglages. */
export function resolveGroundOptions(
  relief: GroundRelief | null,
  options: GroundOptions = {},
): ResolvedGroundOptions {
  const reliefStep = relief?.step !== undefined && relief.step > 0 ? relief.step : DEFAULT_DRAPE_SPACING;
  const drapeSpacing = nonNegative(options.drapeSpacing, reliefStep, 'drapeSpacing');
  if (drapeSpacing === 0) {
    throw new RangeError('Réglage du sol invalide : drapeSpacing doit être positif.');
  }
  const offsets = { ...DEFAULT_GROUND_OFFSETS };
  for (const key of Object.keys(offsets) as GroundCategory[]) {
    const value = options.offsets?.[key];
    if (value !== undefined) {
      if (!Number.isFinite(value)) throw new RangeError(`Surélévation invalide (${key}) : ${value}.`);
      offsets[key] = value;
    }
  }
  const maxTrees = nonNegative(options.maxTrees, MAX_TREES, 'maxTrees');
  const minElevation = relief?.minElevation;
  return {
    simplifyTolerance: nonNegative(options.simplifyTolerance, DEFAULT_SIMPLIFY_TOLERANCE, 'simplifyTolerance'),
    drapeSpacing,
    offsets,
    bridgeThickness: nonNegative(options.bridgeThickness, DEFAULT_BRIDGE_THICKNESS, 'bridgeThickness'),
    maxWaterRise: nonNegative(options.maxWaterRise, DEFAULT_MAX_WATER_RISE, 'maxWaterRise'),
    maxTrees: Math.floor(maxTrees),
    baseAltitude: options.baseAltitude ?? 0,
    fallbackAltitude:
      options.fallbackAltitude ?? (minElevation !== undefined && Number.isFinite(minElevation) ? minElevation : 0),
  };
}
