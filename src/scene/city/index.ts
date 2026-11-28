/**
 * Ville 3D low poly d'une zone : terrain, bâtiments, routes, eau et végétation assemblés,
 * aux couleurs de la palette commune. Point d'entrée : `buildCity`. Voir `README.md`.
 */
export {
  assembleCity,
  buildCity,
  buildCityAsync,
  cityBuildSteps,
  CITY_NAME,
  nextFrame,
  terrainWater,
  type BuildCityHooks,
  type CityFailure,
  type CityGroup,
  type CityOptions,
  type CityStep,
  type CityUserData,
} from './buildCity';
export { bindCityView, FOCUS_WATCH_MS, type BindCityOptions, type CityBinding, type CityDisplay } from './bindCity';
export {
  createCityBuildings,
  DETAIL_SLICE_MS,
  DETAIL_TILES_NAME,
  type CityBuildingsInput,
  type CityDetails,
  type CityDetailsStats,
  type DetailUpdateHooks,
} from './detailTiles';
export {
  buildExportCity,
  buildExportCityAsync,
  buildingsInFrame,
  cityDetailsOf,
  EXPORT_CITY_NAME,
  type ExportCity,
  type ExportCityStats,
} from './exportCity';
export type { CityBuildState } from './buildState';
export {
  CITY_LAYER_LABELS,
  DEFAULT_FLAT_ALTITUDE_M,
  FLAT_RELIEF_STEP_M,
  flatAltitudeOf,
  flatRelief,
  hasRelief,
  planCity,
  type CityLayer,
  type CityPlan,
  type CityPlanOptions,
} from './plan';
export {
  applyShadowFlags,
  castsShadow,
  cityStats,
  sceneExtent,
  triangleCount,
  type CityStats,
  type SceneExtent,
} from './stats';
