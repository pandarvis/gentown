/** Terrain low poly à partir du relief : point d'entrée du module. */
export {
  buildTerrain,
  TERRAIN_CATEGORY,
  TERRAIN_COLOR,
  TERRAIN_MAX_ERROR_M,
  TERRAIN_MESH_STEP_M,
  TERRAIN_NAME,
  TERRAIN_REFINE_LEVELS,
  TERRAIN_SOURCE,
  type TerrainMesh,
  type TerrainMeshOptions,
  type TerrainUserData,
} from './buildTerrain';
export { fillNoData, TERRAIN_NO_DATA_ELEVATION } from './fillNoData';
export { RTIN_MAX_LEVELS, triangulateGrid, type FineGrid } from './rtin';
export { TERRAIN_WATER_DEPTH_M, type TerrainWaterSurface } from './water';
