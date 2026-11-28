/**
 * Bâtiments 3D low poly posés sur le relief. Point d'entrée : `buildBuildings`.
 * Voir `README.md`.
 */
export {
  buildBuildings,
  BUILDING_INDEX_ATTRIBUTE,
  createBuildingsBuilder,
  FACET_INDEX_ATTRIBUTE,
  resolveModels,
  type BuildBuildingsStats,
  type BuildingMesh,
  type BuildingMeshUserData,
  type BuildingsBuilder,
  type BuildingsGroupUserData,
  type ResolvedModels,
} from './buildBuildings';
export {
  buildingCenter,
  buildingsByTile,
  buildingTile,
  detailTilesChange,
  PROXIMITY_SETTINGS,
  selectDetailTiles,
  sortByTile,
  tileCoords,
  tileDistance,
  tileKeyAt,
  type DetailTilesChange,
  type ProximitySettings,
  type TileKey,
} from './proximity';
export { drawnTriangleCount, drawnTriangleRanges, setHiddenBuildings, type TriangleRange } from './visibility';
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
export {
  BUILDING_DETAILS,
  DEFAULT_BUILDING_DETAIL,
  detailBuilders,
  isBuildingDetail,
  type BuildingDetail,
  type DetailBuilders,
  type DetailBuildersOptions,
} from './detail';
export { createFacadeBuilder, facadeWall, type FacadeBuilder, type FacadeInput } from './facade';
export {
  createExtrasBuilder,
  emptyExtrasStats,
  EXTRAS_SETTINGS,
  type ExtrasBuilder,
  type ExtrasInput,
  type ExtrasOptions,
  type ExtrasResult,
  type ExtrasSettings,
  type ExtrasStats,
} from './extras';
export { balconyFacets, dormerFacets, prismFacets, type BalconyShape, type DormerShape, type PlaneFrame } from './extrasGeometry';
export {
  bandCorner,
  createFacadePlanner,
  emptyFacadeStats,
  facadeIndex,
  type FacadeIndex,
  FACADE_SETTINGS,
  facadeFloors,
  type BuildingFacadePlan,
  type FacadeContext,
  type FacadePlanInput,
  type FacadeSettings,
  type FacadeStats,
  type Opening,
  type RingPlan,
  type WallKind,
  type WallPlan,
} from './facadePlan';
export {
  createDetailedRoof,
  detailedRoof,
  emptyRoofStats,
  interiorPoint,
  fieldHeight,
  parapetRoofFacets,
  pitchedField,
  pitchedRoofFacets,
  type PitchedField,
  type RoofPlane,
  type RoofStats,
} from './detailedRoof';
export {
  defaultPitchDeg,
  planRoof,
  planRoofCached,
  ROOF_KINDS,
  ROOF_REASONS,
  ROOF_SETTINGS,
  sourcePart,
  type RoofKind,
  type RoofPlan,
  type RoofReason,
  type RoofWing,
} from './roofPlan';
export { decomposeWings, WING_SETTINGS } from './roofWings';
export { convexHull, minAreaRect, rectCoordinates, type OrientedRect } from './orientedRect';
export { buildingRandom } from './seed';
export { isSimpleRing, isValidPolygon, simplifyFootprint, simplifyPolygon, simplifyRing } from './simplify';
export {
  BUILDING_COLORS,
  BUILDING_SCENE_CATEGORIES,
  BUILDINGS_SOURCE,
  DEFAULT_BASE_DEPTH_M,
  DEFAULT_GROUND_TOLERANCE_M,
  DEFAULT_MIN_AREA_M2,
  DEFAULT_SIMPLIFY_TOLERANCE_M,
  FACET_PARTS,
  SCENE_CATEGORY_OF,
  type BuildBuildingsOptions,
  type BuildingModel,
  type BuildingModelInput,
  type BuildingModelProvider,
  type BuildingSceneCategory,
  type Facet,
  type FacetPart,
  type LocalPoint3,
  type RoofBuilder,
  type RoofInput,
} from './types';
