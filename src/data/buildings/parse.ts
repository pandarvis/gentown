/**
 * Lecture d'un objet GeoJSON de la couche `BDTOPO_V3:batiment` en `Building` normalisé.
 */
import type { LocalFrame } from '../../geo/localFrame';
import { categorize } from './category';
import { footprintArea, footprintBounds, parseFootprint } from './geometry';
import { resolveHeight } from './height';
import type { Building } from './types';

/**
 * Altitude plus basse que cela (m) = valeur manquante. La BD TOPO met -1000 dans les
 * sommets dont l'altitude est inconnue ; le point le plus bas de France est à -10 m.
 */
const MIN_PLAUSIBLE_ALTITUDE_M = -100;

/**
 * États IGN (`etat_de_l_objet`) écartés : le bâtiment n'existe pas encore sur le terrain.
 * Les bâtiments « En service », « En construction » ou en ruine sont gardés.
 */
export const EXCLUDED_STATES: readonly string[] = ['En projet'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asAltitude(value: unknown): number | null {
  const altitude = asNumber(value);
  return altitude !== null && altitude > MIN_PLAUSIBLE_ALTITUDE_M ? altitude : null;
}

function asFloors(value: unknown): number | null {
  const floors = asNumber(value);
  return floors !== null && floors > 0 ? Math.round(floors) : null;
}

/** Pourquoi un objet n'a pas donné de bâtiment. */
export type RejectReason = 'invalide' | 'en-projet';

export type ParseResult = { readonly building: Building } | { readonly rejected: RejectReason };

/**
 * Transforme un objet GeoJSON de la couche en `Building` (coordonnées locales du `frame`).
 * Rejette l'objet s'il n'a ni identifiant ni emprise utilisable (`invalide`), ou si le
 * bâtiment n'est qu'un projet (`en-projet`).
 */
export function parseBuildingFeature(feature: unknown, frame: LocalFrame): ParseResult {
  if (!isRecord(feature)) {
    return { rejected: 'invalide' };
  }
  const properties = isRecord(feature.properties) ? feature.properties : {};
  const id = asString(properties.cleabs) ?? asString(feature.id);
  if (id === null) {
    return { rejected: 'invalide' };
  }
  const state = asString(properties.etat_de_l_objet);
  if (state !== null && EXCLUDED_STATES.includes(state)) {
    return { rejected: 'en-projet' };
  }
  const footprint = parseFootprint(feature.geometry, frame);
  if (footprint.length === 0) {
    return { rejected: 'invalide' };
  }

  const floors = asFloors(properties.nombre_d_etages);
  const { height, source } = resolveHeight(asNumber(properties.hauteur), floors);
  const nature = asString(properties.nature);
  const usage1 = asString(properties.usage_1);
  const lightweight = properties.construction_legere === true;

  return {
    building: {
      id,
      footprint,
      bounds: footprintBounds(footprint),
      area: footprintArea(footprint),
      height,
      heightEstimated: source !== 'bdtopo',
      heightSource: source,
      altitudes: {
        groundMin: asAltitude(properties.altitude_minimale_sol),
        groundMax: asAltitude(properties.altitude_maximale_sol),
        roofMin: asAltitude(properties.altitude_minimale_toit),
        roofMax: asAltitude(properties.altitude_maximale_toit),
      },
      floors,
      nature,
      usage1,
      usage2: asString(properties.usage_2),
      lightweight,
      category: categorize({ nature, usage1, floors, height, lightweight }),
    },
  };
}
