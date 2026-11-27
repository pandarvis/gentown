/**
 * Sérialisation des données d'une zone, pour le cache local (IndexedDB) et, plus tard,
 * l'enregistrement d'un projet.
 *
 * Le format sérialisé ne contient que des données « clonables » (objets, tableaux,
 * nombres, `Float32Array`) : pas de fonction. Le repère local et `heightAt` sont
 * recréés à la restauration, à partir de la zone et de la grille d'altitudes.
 *
 * Les altitudes du relief restent un `Float32Array` (l'algorithme de clonage d'IndexedDB
 * le conserve tel quel). Par prudence, la restauration accepte aussi un `ArrayBuffer`,
 * une autre vue binaire ou un tableau de nombres (`null` → `NaN`, comme après un passage
 * par JSON), et rend toujours un `Float32Array`.
 */
import { createLocalFrame, type LocalFrame } from '../../geo/localFrame';
import type { GeoBBox, LocalBBox } from '../../geo/types';
import type { Building, BuildingsStats } from '../buildings';
import type { OsmData, OsmRoad, OsmVegetation, OsmWater } from '../osm';
import { createHeightmap, type Heightmap } from '../terrain';
import { assembleZoneData, zoneDataValues } from './assemble';
import {
  ZONE_SOURCES,
  type SourceInfo,
  type ZoneData,
  type ZoneSource,
  type ZoneSourceError,
  type ZoneSourceValues,
} from './types';

/**
 * Version du format des données en cache. À augmenter dès que la forme des bâtiments,
 * des données OSM ou du relief change (ou leur calcul) : les anciennes entrées sont
 * alors ignorées.
 */
export const ZONE_DATA_FORMAT_VERSION = 1;

export interface SerializedBuildings {
  readonly buildings: readonly Building[];
  readonly stats: BuildingsStats;
}

export interface SerializedOsm {
  readonly roads: readonly OsmRoad[];
  readonly water: readonly OsmWater[];
  readonly vegetation: readonly OsmVegetation[];
  readonly clip: LocalBBox;
  readonly warnings: readonly string[];
}

export interface SerializedTerrain {
  readonly bounds: LocalBBox;
  readonly columns: number;
  readonly rows: number;
  readonly step: number;
  readonly heights: Float32Array;
}

export interface SerializedSources {
  readonly batiments: SerializedBuildings;
  readonly osm: SerializedOsm;
  readonly relief: SerializedTerrain;
}

interface SourceCodec<S extends ZoneSource> {
  serialize(value: ZoneSourceValues[S]): SerializedSources[S];
  /** Lève une `TypeError` si `payload` n'a pas la forme attendue. */
  restore(payload: unknown, frame: LocalFrame): ZoneSourceValues[S];
}

const CODECS: { readonly [S in ZoneSource]: SourceCodec<S> } = {
  batiments: {
    serialize: (value) => ({ buildings: value.buildings, stats: value.stats }),
    restore(payload, frame) {
      const p = expectRecord(payload, 'bâtiments');
      if (!Array.isArray(p.buildings) || !isRecord(p.stats)) {
        throw new TypeError('Bâtiments en cache illisibles.');
      }
      return { buildings: p.buildings as Building[], stats: p.stats as unknown as BuildingsStats, frame };
    },
  },
  osm: {
    serialize: (value) => ({
      roads: value.roads,
      water: value.water,
      vegetation: value.vegetation,
      clip: value.clip,
      warnings: value.warnings,
    }),
    restore(payload) {
      const p = expectRecord(payload, 'OpenStreetMap');
      if (
        !Array.isArray(p.roads) ||
        !Array.isArray(p.water) ||
        !Array.isArray(p.vegetation) ||
        !Array.isArray(p.warnings) ||
        !isLocalBBox(p.clip)
      ) {
        throw new TypeError('Données OpenStreetMap en cache illisibles.');
      }
      return p as unknown as OsmData;
    },
  },
  relief: {
    serialize: (value) => ({
      bounds: { ...value.bounds },
      columns: value.columns,
      rows: value.rows,
      step: value.step,
      heights: value.heights,
    }),
    restore(payload) {
      const p = expectRecord(payload, 'relief');
      if (!isLocalBBox(p.bounds) || typeof p.columns !== 'number' || typeof p.rows !== 'number' || typeof p.step !== 'number') {
        throw new TypeError('Relief en cache illisible.');
      }
      let heightmap: Heightmap;
      try {
        heightmap = createHeightmap({
          bounds: p.bounds,
          columns: p.columns,
          rows: p.rows,
          step: p.step,
          heights: toFloat32Array(p.heights),
        });
      } catch (error) {
        throw new TypeError('Relief en cache illisible.', { cause: error });
      }
      return heightmap;
    },
  },
};

/** Données d'une source → forme clonable, pour le stockage. */
export function serializeSource<S extends ZoneSource>(source: S, value: ZoneSourceValues[S]): SerializedSources[S] {
  return CODECS[source].serialize(value);
}

/**
 * Forme stockée → données d'une source, dans le repère `frame`.
 * Lève une `TypeError` si la forme n'est pas celle attendue.
 */
export function restoreSource<S extends ZoneSource>(source: S, payload: unknown, frame: LocalFrame): ZoneSourceValues[S] {
  return CODECS[source].restore(payload, frame);
}

/**
 * Altitudes stockées → `Float32Array`. Accepte un `Float32Array` (rendu tel quel),
 * un `ArrayBuffer`, une autre vue binaire (octets bruts) ou un tableau de nombres,
 * où `null` devient `NaN` (pas de donnée). Lève une `TypeError` sinon.
 */
export function toFloat32Array(value: unknown): Float32Array {
  if (value instanceof Float32Array) return value;
  if (value instanceof ArrayBuffer) {
    if (value.byteLength % 4 !== 0) throw new TypeError('Altitudes : taille binaire invalide.');
    return new Float32Array(value.slice(0));
  }
  if (ArrayBuffer.isView(value)) {
    if (value.byteLength % 4 !== 0) throw new TypeError('Altitudes : taille binaire invalide.');
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
    return new Float32Array(bytes.buffer);
  }
  if (Array.isArray(value)) {
    return Float32Array.from(value, (v: unknown) => (typeof v === 'number' ? v : NaN));
  }
  throw new TypeError('Altitudes absentes ou illisibles.');
}

// --- ZoneData complet ---------------------------------------------------------------

/** `ZoneData` sous forme clonable (dates en millisecondes, sans repère ni fonctions). */
export interface SerializedZoneData {
  readonly version: number;
  readonly zone: GeoBBox;
  readonly loadedAt: number;
  readonly sources: Partial<Record<ZoneSource, { readonly fromCache: boolean; readonly fetchedAt: number }>>;
  readonly errors: Partial<Record<ZoneSource, { readonly message: string; readonly kind?: string }>>;
  readonly payloads: { readonly [S in ZoneSource]?: SerializedSources[S] };
}

export function serializeZoneData(data: ZoneData): SerializedZoneData {
  const values = zoneDataValues(data);
  const payloads: { -readonly [S in ZoneSource]?: SerializedSources[S] } = {};
  if (values.batiments) payloads.batiments = serializeSource('batiments', values.batiments);
  if (values.osm) payloads.osm = serializeSource('osm', values.osm);
  if (values.relief) payloads.relief = serializeSource('relief', values.relief);

  const sources: Partial<Record<ZoneSource, { fromCache: boolean; fetchedAt: number }>> = {};
  const errors: Partial<Record<ZoneSource, { message: string; kind?: string }>> = {};
  for (const source of ZONE_SOURCES) {
    const info = data.sources[source];
    if (info) sources[source] = { fromCache: info.fromCache, fetchedAt: info.fetchedAt.getTime() };
    const error = data.errors[source];
    // La cause (objet `Error`, parfois non clonable) n'est pas gardée.
    if (error) errors[source] = error.kind === undefined ? { message: error.message } : { message: error.message, kind: error.kind };
  }
  return {
    version: ZONE_DATA_FORMAT_VERSION,
    zone: { ...data.zone },
    loadedAt: data.loadedAt.getTime(),
    sources,
    errors,
    payloads,
  };
}

/**
 * Restaure un `ZoneData` sérialisé : recrée le repère local, la grille d'altitudes
 * (`heightAt`) et les attributions. Lève une `TypeError` si le format est inconnu ou
 * illisible.
 */
export function restoreZoneData(serialized: unknown): ZoneData {
  const s = expectRecord(serialized, 'zone');
  if (s.version !== ZONE_DATA_FORMAT_VERSION) {
    throw new TypeError(`Format de données de zone inconnu (version ${String(s.version)}).`);
  }
  if (!isGeoBBox(s.zone) || typeof s.loadedAt !== 'number' || !isRecord(s.payloads)) {
    throw new TypeError('Données de zone illisibles.');
  }
  const zone: GeoBBox = { west: s.zone.west, south: s.zone.south, east: s.zone.east, north: s.zone.north };
  const frame = createLocalFrame(zone);
  const payloads = s.payloads;
  const rawSources = isRecord(s.sources) ? s.sources : {};
  const rawErrors = isRecord(s.errors) ? s.errors : {};

  const values: { -readonly [S in ZoneSource]?: ZoneSourceValues[S] } = {};
  if (payloads.batiments !== undefined) values.batiments = restoreSource('batiments', payloads.batiments, frame);
  if (payloads.osm !== undefined) values.osm = restoreSource('osm', payloads.osm, frame);
  if (payloads.relief !== undefined) values.relief = restoreSource('relief', payloads.relief, frame);

  const sources: Partial<Record<ZoneSource, SourceInfo>> = {};
  const errors: Partial<Record<ZoneSource, ZoneSourceError>> = {};
  for (const source of ZONE_SOURCES) {
    const info = rawSources[source];
    if (isRecord(info) && typeof info.fetchedAt === 'number') {
      sources[source] = { fromCache: info.fromCache === true, fetchedAt: new Date(info.fetchedAt) };
    }
    const error = rawErrors[source];
    if (isRecord(error) && typeof error.message === 'string') {
      errors[source] = typeof error.kind === 'string' ? { message: error.message, kind: error.kind } : { message: error.message };
    }
  }
  return assembleZoneData({ zone, frame, values, sources, errors, loadedAt: new Date(s.loadedAt) });
}

// --- Contrôles de forme ---------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function expectRecord(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new TypeError(`Données « ${what} » illisibles.`);
  return value;
}

function isLocalBBox(value: unknown): value is LocalBBox {
  return isRecord(value) && ['minX', 'minY', 'maxX', 'maxY'].every((k) => typeof value[k] === 'number');
}

function isGeoBBox(value: unknown): value is GeoBBox {
  return isRecord(value) && ['west', 'south', 'east', 'north'].every((k) => typeof value[k] === 'number');
}
