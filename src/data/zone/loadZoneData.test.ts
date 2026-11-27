import { describe, expect, it, vi } from 'vitest';
import { BuildingsError } from '../buildings';
import { OsmError } from '../osm';
import { TerrainError, TERRAIN_MESSAGES } from '../terrain';
import { IGN_ATTRIBUTION, OSM_DATA_ATTRIBUTION } from './attributions';
import { createZoneCache, normalizeZone } from './cache';
import { isAbortError, loadZoneData, retryZoneSource, UNEXPECTED_ERROR_MESSAGES } from './loadZoneData';
import { createMemoryStorage } from './storage';
import type { ZoneLoadProgress } from './types';
import { deferred, fakeLoaders, ZONE } from './zone.fixtures';

const NOW = Date.UTC(2026, 10, 27, 10, 0, 0);
const now = () => NOW;

describe('loadZoneData : succès', () => {
  it('charge les trois sources en parallèle, dans un repère commun, et assemble un ZoneData', async () => {
    const loaders = fakeLoaders();
    const data = await loadZoneData(ZONE, { loaders, now });

    expect(data.zone).toEqual(normalizeZone(ZONE));
    expect(data.frame.bbox).toEqual(data.zone);
    expect(data.buildings?.buildings.length).toBeGreaterThan(0);
    expect(data.buildings?.frame).toBe(data.frame);
    expect(data.osm?.roads.length).toBeGreaterThan(0);
    expect(data.terrain?.columns).toBe(4);
    expect(data.errors).toEqual({});
    expect(data.loadedAt).toEqual(new Date(NOW));
    expect(data.sources).toEqual({
      batiments: { fromCache: false, fetchedAt: new Date(NOW) },
      osm: { fromCache: false, fetchedAt: new Date(NOW) },
      relief: { fromCache: false, fetchedAt: new Date(NOW) },
    });
    expect(data.attributions).toEqual([IGN_ATTRIBUTION, OSM_DATA_ATTRIBUTION]);

    // Même zone arrondie et même repère pour chaque chargeur, même signal.
    for (const loader of [loaders.batiments, loaders.osm, loaders.relief]) {
      expect(loader).toHaveBeenCalledOnce();
      expect(loader.mock.calls[0]![0]).toEqual(data.zone);
      expect(loader.mock.calls[0]![1].frame).toBe(data.frame);
    }
    expect(loaders.batiments.mock.calls[0]![1].signal).toBe(loaders.relief.mock.calls[0]![1].signal);
  });

  it('lance les trois chargeurs sans attendre la fin du premier', async () => {
    const gates = { batiments: deferred<never>(), osm: deferred<never>(), relief: deferred<never>() };
    const loaders = fakeLoaders();
    const started: string[] = [];
    const promise = loadZoneData(ZONE, {
      now,
      loaders: {
        batiments: async (zone, ctx) => {
          started.push('batiments');
          await gates.batiments.promise.catch(() => undefined);
          return loaders.batiments(zone, ctx);
        },
        osm: async (zone, ctx) => {
          started.push('osm');
          await gates.osm.promise.catch(() => undefined);
          return loaders.osm(zone, ctx);
        },
        relief: async (zone, ctx) => {
          started.push('relief');
          await gates.relief.promise.catch(() => undefined);
          return loaders.relief(zone, ctx);
        },
      },
    });
    await vi.waitFor(() => expect(started).toEqual(['batiments', 'osm', 'relief']));
    gates.relief.reject(null);
    gates.osm.reject(null);
    gates.batiments.reject(null);
    const data = await promise;
    expect(data.errors).toEqual({});
  });

  it('signale la progression de chaque source : en attente, en cours, terminé', async () => {
    const steps: ZoneLoadProgress[] = [];
    await loadZoneData(ZONE, { loaders: fakeLoaders(), now, onProgress: (p) => steps.push(p) });

    expect(steps[0]).toEqual({
      batiments: { status: 'en-attente' },
      osm: { status: 'en-attente' },
      relief: { status: 'en-attente' },
    });
    expect(steps.some((p) => p.batiments.status === 'en-cours' && (p.batiments.count ?? 0) > 0)).toBe(true);
    expect(steps.some((p) => p.relief.status === 'en-cours' && p.relief.done === 1 && p.relief.total === 1)).toBe(true);
    const last = steps.at(-1)!;
    expect(last.batiments).toMatchObject({ status: 'termine', fromCache: false });
    expect(last.batiments.count).toBeGreaterThan(0);
    expect(last.osm).toMatchObject({ status: 'termine', fromCache: false });
    expect(last.relief).toEqual({ status: 'termine', count: 12, fromCache: false });
    // Chaque étape est un nouvel objet (utilisable tel quel dans l'état).
    expect(new Set(steps).size).toBe(steps.length);
  });

  it('signale les parties OpenStreetMap d’une grande zone découpée', async () => {
    const steps: ZoneLoadProgress[] = [];
    const loaders = fakeLoaders();
    await loadZoneData(ZONE, {
      loaders: {
        osm: async (zone, ctx) => {
          ctx.onProgress(0, 4);
          ctx.onProgress(1, 4);
          return loaders.osm(zone, ctx);
        },
      },
      now,
      onProgress: (p) => steps.push(p),
    });
    expect(steps.some((p) => p.osm.status === 'en-cours' && p.osm.done === 0 && p.osm.total === 4)).toBe(true);
    expect(steps.some((p) => p.osm.status === 'en-cours' && p.osm.done === 1 && p.osm.total === 4)).toBe(true);
    expect(steps.at(-1)!.osm).toMatchObject({ status: 'termine' });
  });

  it('refuse une zone hors de France métropolitaine', async () => {
    await expect(
      loadZoneData({ west: -60, south: 10, east: -59.9, north: 10.1 }, { loaders: fakeLoaders() }),
    ).rejects.toBeInstanceOf(RangeError);
  });
});

describe('loadZoneData : échec partiel', () => {
  it('garde les sources réussies et le message en français de la source en échec', async () => {
    const loaders = fakeLoaders();
    const failure = new TerrainError('service-indisponible', TERRAIN_MESSAGES.serviceIndisponible);
    loaders.relief.mockRejectedValueOnce(failure);
    const steps: ZoneLoadProgress[] = [];

    const data = await loadZoneData(ZONE, { loaders, now, onProgress: (p) => steps.push(p) });

    expect(data.terrain).toBeNull();
    expect(data.buildings).not.toBeNull();
    expect(data.osm).not.toBeNull();
    expect(data.errors).toEqual({
      relief: { message: TERRAIN_MESSAGES.serviceIndisponible, kind: 'service-indisponible', cause: failure },
    });
    expect(data.sources.relief).toBeUndefined();
    expect(steps.at(-1)!.relief).toEqual({ status: 'erreur', error: data.errors.relief });
    // L'IGN reste cité : les bâtiments viennent de la BD TOPO.
    expect(data.attributions).toEqual([IGN_ATTRIBUTION, OSM_DATA_ATTRIBUTION]);
  });

  it('cite seulement les producteurs des données présentes', async () => {
    const loaders = fakeLoaders();
    loaders.batiments.mockRejectedValueOnce(new BuildingsError('reseau', 'Pas de réseau.'));
    loaders.relief.mockRejectedValueOnce(new TerrainError('reseau', 'Pas de réseau.'));
    const data = await loadZoneData(ZONE, { loaders, now });
    expect(data.attributions).toEqual([OSM_DATA_ATTRIBUTION]);
  });

  it('remplace un message technique inattendu par un message en français', async () => {
    const loaders = fakeLoaders();
    loaders.osm.mockRejectedValueOnce(new TypeError("Cannot read properties of undefined (reading 'x')"));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const data = await loadZoneData(ZONE, { loaders, now });
    consoleError.mockRestore();

    expect(data.errors.osm?.message).toBe(UNEXPECTED_ERROR_MESSAGES.osm);
    expect(data.errors.osm?.kind).toBeUndefined();
    expect(data.osm).toBeNull();
  });

  it('relance seulement la source en échec et garde les autres', async () => {
    const loaders = fakeLoaders();
    loaders.osm.mockRejectedValueOnce(new OsmError('serveur-surcharge'));
    const first = await loadZoneData(ZONE, { loaders, now });
    expect(first.osm).toBeNull();
    expect(first.errors.osm?.kind).toBe('serveur-surcharge');

    const steps: ZoneLoadProgress[] = [];
    const second = await retryZoneSource(first, 'osm', { loaders, now, onProgress: (p) => steps.push(p) });

    expect(loaders.batiments).toHaveBeenCalledOnce();
    expect(loaders.relief).toHaveBeenCalledOnce();
    expect(loaders.osm).toHaveBeenCalledTimes(2);
    expect(second.osm).not.toBeNull();
    expect(second.errors).toEqual({});
    expect(second.buildings).toBe(first.buildings);
    expect(second.terrain).toBe(first.terrain);
    expect(second.frame).toBe(first.frame);
    // Les autres sources sont montrées « terminé » dès le départ.
    expect(steps[0]).toMatchObject({
      batiments: { status: 'termine' },
      osm: { status: 'en-attente' },
      relief: { status: 'termine' },
    });
  });
});

describe('loadZoneData : annulation', () => {
  it('rompt la promesse avec une AbortError sans attendre les chargeurs, et transmet le signal', async () => {
    const pending = deferred<never>();
    const loaders = fakeLoaders();
    let received: AbortSignal | undefined;
    const controller = new AbortController();
    const steps: ZoneLoadProgress[] = [];
    const promise = loadZoneData(ZONE, {
      signal: controller.signal,
      now,
      onProgress: (p) => steps.push(p),
      loaders: {
        ...loaders,
        // Chargeur qui ignore le signal : il ne rendrait jamais la main.
        relief: (_zone, { signal }) => {
          received = signal;
          return pending.promise;
        },
      },
    });
    await vi.waitFor(() => expect(received).toBeDefined());
    const before = steps.length;

    controller.abort();

    const error = await promise.catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);
    expect(received!.aborted).toBe(true);
    // Rien n'est signalé après l'annulation, même si le chargeur finit plus tard.
    pending.reject(new TerrainError('reseau', 'trop tard'));
    await Promise.resolve();
    expect(steps.length).toBe(before);
  });

  it('refuse de commencer avec un signal déjà annulé', async () => {
    const loaders = fakeLoaders();
    const error = await loadZoneData(ZONE, { loaders, signal: AbortSignal.abort() }).catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);
    expect(loaders.batiments).not.toHaveBeenCalled();
  });
});

describe('loadZoneData : cache local', () => {
  it('relit une zone déjà vue depuis le cache, sans appeler les services', async () => {
    const storage = createMemoryStorage();
    const cache = createZoneCache({ storage, now });
    const loaders = fakeLoaders();
    const first = await loadZoneData(ZONE, { loaders, cache, now });
    expect(storage.size).toBe(3);

    const steps: ZoneLoadProgress[] = [];
    const second = await loadZoneData(ZONE, { loaders, cache, now, onProgress: (p) => steps.push(p) });

    expect(loaders.batiments).toHaveBeenCalledOnce();
    expect(loaders.osm).toHaveBeenCalledOnce();
    expect(loaders.relief).toHaveBeenCalledOnce();
    expect(second.sources.batiments).toEqual({ fromCache: true, fetchedAt: new Date(NOW) });
    expect(steps.at(-1)!.relief).toEqual({ status: 'termine', count: 12, fromCache: true });
    expect(second.buildings?.buildings).toEqual(first.buildings?.buildings);
    expect(second.buildings?.frame).toBe(second.frame);
    expect(second.osm).toEqual(first.osm);
    expect(second.terrain?.heights).toBeInstanceOf(Float32Array);
    expect(second.terrain?.heights).toEqual(first.terrain?.heights);
    expect(second.terrain?.heightAt(0, 0)).toBe(first.terrain?.heightAt(0, 0));
  });

  it('« Recharger les données » ignore le cache, puis le met à jour', async () => {
    let clock = NOW;
    const cache = createZoneCache({ storage: createMemoryStorage(), now: () => clock });
    const loaders = fakeLoaders();
    await loadZoneData(ZONE, { loaders, cache, now: () => clock });
    clock += 60_000;

    const refreshed = await loadZoneData(ZONE, { loaders, cache, refresh: true, now: () => clock });
    expect(loaders.batiments).toHaveBeenCalledTimes(2);
    expect(refreshed.sources.osm).toEqual({ fromCache: false, fetchedAt: new Date(clock) });

    const cached = await loadZoneData(ZONE, { loaders, cache, now: () => clock });
    expect(cached.sources.osm).toEqual({ fromCache: true, fetchedAt: new Date(clock) });
  });

  it("ne met pas en cache une source en échec, et une panne du cache n'empêche pas le chargement", async () => {
    const storage = createMemoryStorage();
    const onError = vi.fn();
    const cache = createZoneCache({ storage, now, onError });
    const loaders = fakeLoaders();
    loaders.relief.mockRejectedValueOnce(new TerrainError('reseau', 'Pas de réseau.'));
    await loadZoneData(ZONE, { loaders, cache, now });
    expect(storage.keys().some((key) => key.startsWith('zone:relief:'))).toBe(false);

    storage.get = () => Promise.reject(new Error('IndexedDB fermé'));
    storage.set = () => Promise.reject(new Error('quota dépassé'));
    const data = await loadZoneData(ZONE, { loaders, cache, now });
    expect(data.errors).toEqual({});
    expect(onError).toHaveBeenCalledWith(expect.any(Error), 'lecture');
    expect(onError).toHaveBeenCalledWith(expect.any(Error), 'écriture');
  });
});
