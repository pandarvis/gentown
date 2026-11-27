/**
 * Bâtiments 3D low poly posés sur le relief. Point d'entrée : `buildBuildings`.
 * Voir `README.md`.
 */
export {
  buildBuildings,
  BUILDING_INDEX_ATTRIBUTE,
  FACET_INDEX_ATTRIBUTE,
  type BuildBuildingsStats,
  type BuildingMesh,
  type BuildingMeshUserData,
  type BuildingsGroupUserData,
} from './buildBuildings';
export { clipFootprint, clipPolygonToBox, type ClippedFootprint } from './clip';
export {
  buildingIdAtFace,
  buildingIndexAtFace,
  buildingModelNameAtFace,
  buildingTriangles,
  isBuildingMesh,
} from './faces';
export { buildingGround, terrainMinUnder, type BuildingGround, type GroundSource } from './ground';
export { flatRoof, triangulatePolygon } from './roof';
export { isSimpleRing, isValidPolygon, simplifyFootprint, simplifyPolygon, simplifyRing } from './simplify';
export {
  BUILDING_COLORS,
  BUILDING_SCENE_CATEGORIES,
  BUILDINGS_SOURCE,
  DEFAULT_BASE_DEPTH_M,
  DEFAULT_GROUND_TOLERANCE_M,
  DEFAULT_MIN_AREA_M2,
  DEFAULT_SIMPLIFY_TOLERANCE_M,
  SCENE_CATEGORY_OF,
  type BuildBuildingsOptions,
  type BuildingModel,
  type BuildingModelInput,
  type BuildingModelProvider,
  type BuildingSceneCategory,
  type Facet,
  type LocalPoint3,
  type RoofBuilder,
  type RoofInput,
} from './types';
