/**
 * Données OpenStreetMap : routes, eau et végétation d'une zone, en mètres locaux.
 *
 * Point d'entrée : `loadOsmData(bbox)`. Voir `README.md` dans ce dossier.
 */

/**
 * Attribution obligatoire (licence ODbL) dès que des données OSM sont affichées ou
 * exportées. Texte à afficher, et lien vers la page de licence.
 */
export const OSM_ATTRIBUTION = '© les contributeurs d’OpenStreetMap';
export const OSM_ATTRIBUTION_URL = 'https://www.openstreetmap.org/copyright';
/** Même attribution, en HTML (pour une légende ou le contrôle d'attribution de Leaflet). */
export const OSM_ATTRIBUTION_HTML = `<a href="${OSM_ATTRIBUTION_URL}" target="_blank" rel="noopener">${OSM_ATTRIBUTION}</a>`;

export { loadOsmData, buildOsmData, type LoadOsmOptions, type BuildOsmOptions } from './osmData';
export {
  buildOverpassQuery,
  fetchOverpass,
  isAbortError,
  OsmError,
  OSM_MESSAGES,
  DEFAULT_OVERPASS_ENDPOINTS,
  OVERPASS_PRIMARY_URL,
  OVERPASS_FALLBACK_URL,
  type OsmErrorKind,
  type OverpassAttempt,
  type OverpassOptions,
} from './overpass';
export {
  fetchOverpassZone,
  mergeOverpassResponses,
  splitBBox,
  OVERPASS_PART_MAX_SIDE_M,
  OVERPASS_PART_PAUSE_MS,
  OVERPASS_SPLIT_ON,
  type OverpassZoneOptions,
} from './split';
export {
  ROAD_WIDTHS,
  DEFAULT_ROAD_WIDTH,
  LANE_WIDTH,
  WATERWAY_WIDTHS,
  estimateRoadWidth,
} from './tags';
export { polygonArea } from './geometry';
export type * from './types';
