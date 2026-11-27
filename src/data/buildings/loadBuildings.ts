/**
 * Bâtiments d'une zone : BD TOPO de l'IGN → `Building` dans le repère local de la zone.
 */
import { bboxToLambert93, createLocalFrame, type LocalFrame } from '../../geo/localFrame';
import type { GeoBBox } from '../../geo/types';
import { footprintIntersectsZone, zoneOutline } from './geometry';
import { parseBuildingFeature } from './parse';
import type { Building } from './types';
import { fetchBatimentFeatures, type WfsOptions } from './wfsClient';

export interface LoadBuildingsOptions extends WfsOptions {
  /**
   * Repère local à utiliser. Par défaut `createLocalFrame(zone)` ; le passer permet de
   * partager le même repère avec le relief et les données OpenStreetMap.
   */
  frame?: LocalFrame;
}

/** Comptes du chargement, pour le suivi et les messages. */
export interface BuildingsStats {
  /** Objets renvoyés par le service (emprise Lambert-93, un peu plus grande que la zone). */
  readonly received: number;
  /** Bâtiments gardés. */
  readonly kept: number;
  /** Objets écartés car ils ne touchent pas la zone elle-même. */
  readonly outsideZone: number;
  /** Objets écartés car le bâtiment n'est qu'un projet. */
  readonly planned: number;
  /** Objets écartés car illisibles (sans identifiant ou sans emprise utilisable). */
  readonly invalid: number;
  /** Bâtiments gardés dont la hauteur est estimée (`heightEstimated`). */
  readonly heightEstimated: number;
}

export interface BuildingsResult {
  readonly buildings: Building[];
  /** Repère local des coordonnées de `buildings`. */
  readonly frame: LocalFrame;
  readonly stats: BuildingsStats;
}

/**
 * Charge les bâtiments BD TOPO d'une zone et les place dans son repère local (mètres).
 *
 * Le service est interrogé sur l'emprise Lambert-93 qui englobe la zone ; on ne garde
 * ensuite que les bâtiments qui touchent la zone elle-même. Un bâtiment à cheval sur la
 * limite est gardé entier, jamais découpé.
 *
 * Lève une `RangeError` si la zone est invalide ou hors de France métropolitaine, une
 * `BuildingsError` si le service échoue, ou l'erreur d'annulation si `signal` est annulé.
 */
export async function loadBuildings(zone: GeoBBox, options: LoadBuildingsOptions = {}): Promise<BuildingsResult> {
  const frame = options.frame ?? createLocalFrame(zone);
  const features = await fetchBatimentFeatures(bboxToLambert93(zone), options);
  return { ...buildingsFromFeatures(features, frame), frame };
}

/**
 * Transforme des objets GeoJSON bruts de la couche en bâtiments de la zone du `frame`.
 * Partie pure de `loadBuildings`, sans réseau.
 */
export function buildingsFromFeatures(
  features: readonly unknown[],
  frame: LocalFrame,
): { buildings: Building[]; stats: BuildingsStats } {
  const zone = zoneOutline(frame);
  const buildings: Building[] = [];
  let outsideZone = 0;
  let planned = 0;
  let invalid = 0;

  for (const feature of features) {
    const result = parseBuildingFeature(feature, frame);
    if ('rejected' in result) {
      if (result.rejected === 'en-projet') planned++;
      else invalid++;
      continue;
    }
    const { building } = result;
    if (!footprintIntersectsZone(building.footprint, building.bounds, zone)) {
      outsideZone++;
      continue;
    }
    buildings.push(building);
  }

  return {
    buildings,
    stats: {
      received: features.length,
      kept: buildings.length,
      outsideZone,
      planned,
      invalid,
      heightEstimated: buildings.filter((b) => b.heightEstimated).length,
    },
  };
}
