import { describe, expect, it, vi } from 'vitest';
import { createLocalFrame } from '../../geo/localFrame';
import { createZoneCache, normalizeZone, ZONE_CACHE_MAX_AGE_MS, zoneCacheKey } from './cache';
import { ZONE_DATA_FORMAT_VERSION } from './serialize';
import { createMemoryStorage } from './storage';
import { fakeHeightmap, fakeOsm, ZONE } from './zone.fixtures';

const zone = { west: 2.1364, south: 43.924, east: 2.1488, north: 43.933 };

describe('zoneCacheKey', () => {
  it('réunit la source, la version du format et l’emprise arrondie au millionième', () => {
    expect(zoneCacheKey('batiments', zone, 1)).toBe('zone:batiments:v1:2.136400,43.924000,2.148800,43.933000');
    expect(zoneCacheKey('relief', zone)).toBe(
      `zone:relief:v${ZONE_DATA_FORMAT_VERSION}:2.136400,43.924000,2.148800,43.933000`,
    );
  });

  it('donne la même clé pour deux emprises qui ne diffèrent qu’au-delà de la 6e décimale', () => {
    const nearly = { west: 2.1364000004, south: 43.9239999996, east: 2.1488, north: 43.933 };
    expect(zoneCacheKey('osm', nearly)).toBe(zoneCacheKey('osm', zone));
  });

  it('distingue les sources, les versions et les emprises', () => {
    const keys = new Set([
      zoneCacheKey('batiments', zone),
      zoneCacheKey('osm', zone),
      zoneCacheKey('relief', zone),
      zoneCacheKey('osm', zone, ZONE_DATA_FORMAT_VERSION + 1),
      zoneCacheKey('osm', { ...zone, east: 2.148801 }),
    ]);
    expect(keys.size).toBe(5);
  });
});

describe('normalizeZone', () => {
  it('arrondit chaque bord au millionième de degré', () => {
    expect(normalizeZone({ west: 2.13640049, south: 43.9239996, east: 2.1488, north: 43.93300001 })).toEqual(zone);
  });
});

describe('createZoneCache', () => {
  const frame = createLocalFrame(normalizeZone(ZONE));

  it('restitue les données écrites, avec leur date de mise en cache', async () => {
    const storage = createMemoryStorage();
    const cache = createZoneCache({ storage, now: () => 1_000 });
    const osm = fakeOsm(frame);
    await cache.write('osm', ZONE, osm);

    const cached = await cache.read('osm', ZONE, frame);
    expect(cached?.value).toEqual(osm);
    expect(cached?.storedAt).toEqual(new Date(1_000));
    expect(await cache.read('batiments', ZONE, frame)).toBeUndefined();
  });

  it('ignore et efface une entrée trop ancienne (durée réglable)', async () => {
    const storage = createMemoryStorage();
    let clock = 0;
    const cache = createZoneCache({ storage, now: () => clock, maxAgeMs: 1_000 });
    await cache.write('relief', ZONE, fakeHeightmap());

    clock = 1_000;
    expect(await cache.read('relief', ZONE, frame)).toBeDefined();
    clock = 1_001;
    expect(await cache.read('relief', ZONE, frame)).toBeUndefined();
    expect(storage.size).toBe(0);
  });

  it('garde les données 30 jours par défaut', async () => {
    let clock = 0;
    const cache = createZoneCache({ storage: createMemoryStorage(), now: () => clock });
    await cache.write('relief', ZONE, fakeHeightmap());
    clock = ZONE_CACHE_MAX_AGE_MS;
    expect(await cache.read('relief', ZONE, frame)).toBeDefined();
    clock = ZONE_CACHE_MAX_AGE_MS + 1;
    expect(await cache.read('relief', ZONE, frame)).toBeUndefined();
    expect(ZONE_CACHE_MAX_AGE_MS).toBe(30 * 24 * 3600 * 1000);
  });

  it('ignore les entrées d’une autre version du format', async () => {
    const storage = createMemoryStorage();
    await createZoneCache({ storage, version: 1 }).write('relief', ZONE, fakeHeightmap());
    expect(await createZoneCache({ storage, version: 2 }).read('relief', ZONE, frame)).toBeUndefined();
  });

  it('efface une entrée illisible et prévient onError', async () => {
    const storage = createMemoryStorage();
    const onError = vi.fn();
    const cache = createZoneCache({ storage, now: () => 0, onError });
    const key = zoneCacheKey('relief', ZONE);
    await storage.set(key, { version: ZONE_DATA_FORMAT_VERSION, source: 'relief', storedAt: 0, payload: { columns: 'x' } });

    expect(await cache.read('relief', ZONE, frame)).toBeUndefined();
    expect(await storage.get(key)).toBeUndefined();
    expect(onError).toHaveBeenCalledWith(expect.any(TypeError), 'lecture');
  });

  it('vide tout le cache', async () => {
    const storage = createMemoryStorage();
    const cache = createZoneCache({ storage });
    await cache.write('relief', ZONE, fakeHeightmap());
    await cache.clear();
    expect(storage.size).toBe(0);
  });
});
