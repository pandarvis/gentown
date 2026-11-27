/**
 * Ce qui s'affiche selon les sources présentes dans `ZoneData`. Logique pure.
 *
 * - Relief présent (au moins un nœud avec donnée) : terrain réel, bâtiments et sol posés dessus.
 * - Relief absent (échec du chargement, ou grille sans aucune donnée) : sol **plat** à
 *   `flatAltitude` (voir `flatAltitudeOf`), et les bâtiments et le sol OSM posés dessus.
 * - Bâtiments absents ou OSM absent : la couche manque, le reste s'affiche.
 */
import type { Building } from '../../data/buildings';
import { createHeightmap, type Heightmap } from '../../data/terrain';
import { ZONE_SOURCES, type ZoneData, type ZoneSource } from '../../data/zone/types';
import { localBounds } from '../../geo/localFrame';
import type { LocalBBox } from '../../geo/types';

/**
 * Altitude du sol plat (m) quand il n'y a ni relief ni altitude IGN des bâtiments
 * pour en déduire une : 0 m.
 */
export const DEFAULT_FLAT_ALTITUDE_M = 0;

/** Pas de la grille du sol plat (m) : peu de triangles, le sol étant horizontal. */
export const FLAT_RELIEF_STEP_M = 50;

/** Une couche de la ville. */
export type CityLayer = 'terrain' | 'batiments' | 'sol';

/** Nom de chaque couche, pour les messages (« Construction de la ville… bâtiments »). */
export const CITY_LAYER_LABELS: Readonly<Record<CityLayer, string>> = {
  terrain: 'relief',
  batiments: 'bâtiments',
  sol: 'routes, eau et végétation',
};

/** Ce qui sera construit pour une zone. */
export interface CityPlan {
  /** Emprise de la zone dans le repère local (m). */
  readonly bounds: LocalBBox;
  /** `relief` : relief réel ; `plat` : sol horizontal à `flatAltitude`. */
  readonly terrain: 'relief' | 'plat';
  /** Altitude du sol plat (m), quand `terrain` vaut `plat`. */
  readonly flatAltitude: number | null;
  /** Couches à construire, dans l'ordre (terrain toujours, puis ce qui est disponible). */
  readonly layers: readonly CityLayer[];
  /** Sources absentes ou inutilisables. */
  readonly missing: readonly ZoneSource[];
  /** Ce qui manque, en français, prêt à afficher (vide si tout est là). */
  readonly notes: readonly string[];
}

export interface CityPlanOptions {
  /** Altitude imposée du sol plat (m), quand le relief manque. */
  readonly flatAltitude?: number;
}

/** Vrai si le relief a au moins un nœud avec une altitude. */
export function hasRelief(terrain: Heightmap | null): terrain is Heightmap {
  return terrain !== null && Number.isFinite(terrain.minElevation);
}

/**
 * Altitude du sol plat, quand le relief manque : médiane des altitudes IGN du sol des
 * bâtiments (`altitudes.groundMin`) si elles sont connues — la ville reste à sa vraie
 * altitude, à quelques mètres près —, sinon `DEFAULT_FLAT_ALTITUDE_M`.
 */
export function flatAltitudeOf(buildings: readonly Building[] | null | undefined): number {
  const altitudes = (buildings ?? [])
    .map((b) => b.altitudes.groundMin)
    .filter((a): a is number => a !== null && Number.isFinite(a))
    .sort((a, b) => a - b);
  if (altitudes.length === 0) return DEFAULT_FLAT_ALTITUDE_M;
  const mid = altitudes.length >> 1;
  return altitudes.length % 2 === 1 ? altitudes[mid]! : (altitudes[mid - 1]! + altitudes[mid]!) / 2;
}

/** Relief plat à `altitude`, qui couvre `bounds` (grille au pas `step`). */
export function flatRelief(bounds: LocalBBox, altitude: number, step: number = FLAT_RELIEF_STEP_M): Heightmap {
  if (!Number.isFinite(altitude)) throw new RangeError(`Altitude du sol plat invalide : ${altitude}.`);
  const minX = Math.floor(bounds.minX / step) * step;
  const minY = Math.floor(bounds.minY / step) * step;
  const columns = Math.max(2, Math.ceil(bounds.maxX / step) - Math.floor(bounds.minX / step) + 1);
  const rows = Math.max(2, Math.ceil(bounds.maxY / step) - Math.floor(bounds.minY / step) + 1);
  return createHeightmap({
    bounds: { minX, minY, maxX: minX + (columns - 1) * step, maxY: minY + (rows - 1) * step },
    columns,
    rows,
    step,
    heights: new Float32Array(columns * rows).fill(altitude),
  });
}

const formatMeters = (m: number): string => `${Math.round(m).toLocaleString('fr-FR')} m`;

/** Décide ce qui s'affiche selon les sources présentes. */
export function planCity(zoneData: ZoneData, options: CityPlanOptions = {}): CityPlan {
  const bounds = localBounds(zoneData.frame);
  const relief = hasRelief(zoneData.terrain);
  const layers: CityLayer[] = ['terrain'];
  if (zoneData.buildings) layers.push('batiments');
  if (zoneData.osm) layers.push('sol');

  const missing = ZONE_SOURCES.filter((source) => {
    if (source === 'relief') return !relief;
    if (source === 'batiments') return !zoneData.buildings;
    return !zoneData.osm;
  });

  const flatAltitude = relief ? null : (options.flatAltitude ?? flatAltitudeOf(zoneData.buildings?.buildings));
  const notes: string[] = [];
  if (!relief) notes.push(`Relief absent : sol plat à ${formatMeters(flatAltitude!)}.`);
  if (!zoneData.buildings) notes.push('Bâtiments absents.');
  if (!zoneData.osm) notes.push('Routes, eau et végétation absentes.');

  return { bounds, terrain: relief ? 'relief' : 'plat', flatAltitude, layers, missing, notes };
}
