/**
 * Cache local des données d'une zone, source par source.
 *
 * - Clé : source + emprise arrondie au millionième de degré (≈ 10 cm) + version du
 *   format (`ZONE_DATA_FORMAT_VERSION`). Exemple :
 *   `zone:batiments:v1:2.136400,43.924000,2.148800,43.933000`.
 * - Durée de validité : `ZONE_CACHE_MAX_AGE_MS` (30 jours) par défaut. Une entrée plus
 *   ancienne est ignorée et effacée à la lecture.
 * - Une panne du stockage (IndexedDB indisponible, quota dépassé, entrée illisible)
 *   n'empêche jamais le chargement : la lecture répond « absent », l'écriture est
 *   abandonnée, et `onError` est prévenu.
 */
import type { LocalFrame } from '../../geo/localFrame';
import type { GeoBBox } from '../../geo/types';
import { restoreSource, serializeSource, ZONE_DATA_FORMAT_VERSION } from './serialize';
import type { KeyValueStorage } from './storage';
import type { ZoneSource, ZoneSourceValues } from './types';

/** Durée de validité par défaut des données en cache : 30 jours. */
export const ZONE_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Décimales gardées pour l'emprise d'une zone (degrés) : 6, soit environ 10 cm. */
export const ZONE_DECIMALS = 6;

/**
 * Emprise arrondie à `ZONE_DECIMALS` décimales. Le chargement entier se fait sur cette
 * emprise : la clé du cache et le repère local restent ainsi cohérents.
 */
export function normalizeZone(zone: GeoBBox): GeoBBox {
  const round = (value: number): number => Number(value.toFixed(ZONE_DECIMALS));
  return { west: round(zone.west), south: round(zone.south), east: round(zone.east), north: round(zone.north) };
}

/** Clé de cache d'une source pour une zone. */
export function zoneCacheKey(source: ZoneSource, zone: GeoBBox, version: number = ZONE_DATA_FORMAT_VERSION): string {
  const { west, south, east, north } = normalizeZone(zone);
  const bbox = [west, south, east, north].map((v) => v.toFixed(ZONE_DECIMALS)).join(',');
  return `zone:${source}:v${version}:${bbox}`;
}

/** Entrée enregistrée dans le stockage. */
interface CacheEntry {
  readonly version: number;
  readonly source: ZoneSource;
  readonly zone: GeoBBox;
  /** Date d'enregistrement (ms depuis 1970). */
  readonly storedAt: number;
  readonly payload: unknown;
}

export interface CachedSource<S extends ZoneSource> {
  readonly value: ZoneSourceValues[S];
  /** Date à laquelle les données ont été mises en cache. */
  readonly storedAt: Date;
}

export interface ZoneCache {
  /** Données en cache de la source pour la zone, si elles existent et sont encore valides. */
  read<S extends ZoneSource>(source: S, zone: GeoBBox, frame: LocalFrame): Promise<CachedSource<S> | undefined>;
  /** Met en cache les données d'une source. */
  write<S extends ZoneSource>(source: S, zone: GeoBBox, value: ZoneSourceValues[S]): Promise<void>;
  /** Vide tout le cache. */
  clear(): Promise<void>;
}

export interface ZoneCacheOptions {
  readonly storage: KeyValueStorage;
  /** Durée de validité (ms) ; `ZONE_CACHE_MAX_AGE_MS` par défaut. */
  readonly maxAgeMs?: number;
  /** Horloge (ms), remplacée dans les tests. */
  readonly now?: () => number;
  /** Version du format ; `ZONE_DATA_FORMAT_VERSION` par défaut. */
  readonly version?: number;
  /** Prévenu des pannes du stockage, qui sont sinon ignorées. */
  readonly onError?: (error: unknown, action: 'lecture' | 'écriture' | 'effacement') => void;
}

export function createZoneCache(options: ZoneCacheOptions): ZoneCache {
  const { storage } = options;
  const maxAgeMs = options.maxAgeMs ?? ZONE_CACHE_MAX_AGE_MS;
  const now = options.now ?? Date.now;
  const version = options.version ?? ZONE_DATA_FORMAT_VERSION;
  const onError = options.onError ?? ((error, action) => console.warn(`Cache local des zones (${action}) :`, error));

  const forget = async (key: string): Promise<void> => {
    try {
      await storage.delete(key);
    } catch (error) {
      onError(error, 'effacement');
    }
  };

  return {
    async read(source, zone, frame) {
      const key = zoneCacheKey(source, zone, version);
      let entry: unknown;
      try {
        entry = await storage.get(key);
      } catch (error) {
        onError(error, 'lecture');
        return undefined;
      }
      if (entry === undefined) return undefined;
      if (!isEntry(entry) || entry.version !== version || entry.source !== source) {
        await forget(key);
        return undefined;
      }
      const age = now() - entry.storedAt;
      if (!(age >= 0 && age <= maxAgeMs)) {
        await forget(key);
        return undefined;
      }
      try {
        return { value: restoreSource(source, entry.payload, frame), storedAt: new Date(entry.storedAt) };
      } catch (error) {
        onError(error, 'lecture');
        await forget(key);
        return undefined;
      }
    },

    async write(source, zone, value) {
      const entry: CacheEntry = {
        version,
        source,
        zone: normalizeZone(zone),
        storedAt: now(),
        payload: serializeSource(source, value),
      };
      try {
        await storage.set(zoneCacheKey(source, zone, version), entry);
      } catch (error) {
        onError(error, 'écriture');
      }
    },

    async clear() {
      try {
        await storage.clear();
      } catch (error) {
        onError(error, 'effacement');
      }
    },
  };
}

function isEntry(value: unknown): value is CacheEntry {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.version === 'number' && typeof v.source === 'string' && typeof v.storedAt === 'number' && 'payload' in v;
}
