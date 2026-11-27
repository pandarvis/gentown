/**
 * Chargement des données d'une zone (bâtiments IGN, OpenStreetMap, relief IGN), avec
 * cache local et progression. Point d'entrée : `loadZoneData(zone)`. Voir `README.md`.
 */
export type {
  DataAttribution,
  SourceInfo,
  SourceProgress,
  SourceStatus,
  ZoneData,
  ZoneLoadProgress,
  ZoneLoadState,
  ZoneSource,
  ZoneSourceError,
  ZoneSourceValues,
} from './types';
export { ZONE_SOURCES } from './types';
export {
  loadZoneData,
  retryZoneSource,
  initialProgress,
  countOf,
  toSourceError,
  isAbortError,
  DEFAULT_ZONE_LOADERS,
  UNEXPECTED_ERROR_MESSAGES,
  type LoadZoneOptions,
  type SourceLoadContext,
  type SourceLoader,
  type ZoneLoaders,
} from './loadZoneData';
export {
  createZoneCache,
  normalizeZone,
  zoneCacheKey,
  ZONE_CACHE_MAX_AGE_MS,
  ZONE_DECIMALS,
  type CachedSource,
  type ZoneCache,
  type ZoneCacheOptions,
} from './cache';
export {
  createIndexedDbStorage,
  createMemoryStorage,
  IDB_DATABASE_NAME,
  IDB_STORE_NAME,
  type IndexedDbStorageOptions,
  type KeyValueStorage,
} from './storage';
export {
  serializeZoneData,
  restoreZoneData,
  serializeSource,
  restoreSource,
  toFloat32Array,
  ZONE_DATA_FORMAT_VERSION,
  type SerializedZoneData,
  type SerializedSources,
} from './serialize';
export { IGN_ATTRIBUTION, OSM_DATA_ATTRIBUTION, SOURCE_ATTRIBUTIONS, attributionsFor } from './attributions';
export { assembleZoneData } from './assemble';
export {
  bindZoneLoading,
  ZONE_LOAD_FAILED_MESSAGE,
  type ZoneLoadingController,
  type ZoneLoadingOptions,
} from './zoneLoading';
