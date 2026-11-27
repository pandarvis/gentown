/**
 * Bâtiments de la BD TOPO de l'IGN, avec leurs hauteurs, dans le repère local de la zone.
 * Point d'entrée : `loadBuildings(zone)`. Voir `README.md`.
 */
export type { Building, BuildingAltitudes, BuildingCategory, FootprintPolygon, HeightSource, Ring } from './types';
export {
  loadBuildings,
  buildingsFromFeatures,
  type BuildingsResult,
  type BuildingsStats,
  type LoadBuildingsOptions,
} from './loadBuildings';
export {
  BuildingsError,
  isAbortError,
  BATIMENT_LAYER,
  WFS_URL,
  type BuildingsErrorKind,
  type WfsProgress,
} from './wfsClient';
export { categorize, MONUMENT_NATURES, AUTRE_NATURES, MAISON_MAX_FLOORS, MAISON_MAX_HEIGHT_M } from './category';
export { resolveHeight, FLOOR_HEIGHT_M, DEFAULT_HEIGHT_M } from './height';
