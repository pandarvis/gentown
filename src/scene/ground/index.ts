/**
 * Routes, eau et végétation en 3D low poly, drapées sur le relief.
 *
 * Point d'entrée : `buildGround(osmData, heightmap, options)`. Voir `README.md`.
 */
export { buildGround } from './buildGround';
export { buildRoads, type RoadsStats } from './roads';
export { buildWater, waterLevelOf, waterPlanes, type WaterLevel, type WaterPlane } from './water';
export { buildVegetation, DEFAULT_TREE_HEIGHT, TREE_HEIGHT_RANGE } from './vegetation';
export {
  BEAM_SPAN_M,
  bridgeDesignOf,
  isMasonryBridge,
  MASONRY_SPAN_M,
  type BridgeDesign,
  type BridgeStructure,
  type BuiltBridge,
  type BuiltOpening,
  type BuiltPier,
} from './bridges';
export { isPontVieux, PONT_VIEUX_ALBI, PONT_VIEUX_DIMENSIONS, type GeoLocator } from './pontVieux';
export { archProfile, type ArchShape } from './solids';
export {
  GROUND_COLORS,
  GROUND_SOURCE,
  TREE_TRUNK_COLOR,
  type GroundMeshCategory,
  type GroundMeshUserData,
} from './mesh';
export {
  DEFAULT_BRIDGE_THICKNESS,
  DEFAULT_DRAPE_SPACING,
  DEFAULT_GROUND_OFFSETS,
  DEFAULT_MAX_WATER_RISE,
  DEFAULT_SIMPLIFY_TOLERANCE,
  MAX_TREES,
  MIN_RIBBON_WIDTH,
  type GroundCategory,
  type GroundOptions,
  type GroundRelief,
} from './options';
export { simplifyLine, simplifyPolygon, simplifyRing } from './simplify';
