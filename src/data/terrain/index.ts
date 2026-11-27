/** Relief du terrain (RGE ALTI de l'IGN) : point d'entrée du module. */
export {
  fetchHeightmap,
  getMapUrl,
  RGE_ALTI_CRS,
  RGE_ALTI_FORMAT,
  RGE_ALTI_LAYER,
  RGE_ALTI_WMS_URL,
  TERRAIN_MAX_PIXELS,
  TERRAIN_MAX_NODES,
  TERRAIN_STEP_M,
  TERRAIN_STEPS_M,
  terrainStepFor,
  TERRAIN_TILE_SIZE_PX,
  TERRAIN_TIMEOUT_MS,
  WMS_MAX_SIZE_PX,
  type TerrainOptions,
} from './rgeAlti';
export {
  createHeightmap,
  HEIGHTMAP_NO_DATA,
  nodePosition,
  type Heightmap,
  type HeightmapData,
} from './heightmap';
export { decodeBil32, RGE_ALTI_NO_DATA } from './bil';
export { isAbortError, TERRAIN_MESSAGES, TerrainError, type TerrainErrorKind } from './errors';
