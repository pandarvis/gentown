import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Commune } from '../../geo/communes';
import { createStore, INITIAL_STATE, selectCommune, selectZone, type AppState } from '../../state';
import { OsmError } from '../osm';
import { createZoneCache } from './cache';
import { createMemoryStorage } from './storage';
import { bindZoneLoading, type ZoneLoadingController } from './zoneLoading';
import { deferred, fakeLoaders, ZONE } from './zone.fixtures';
import type { ZoneData } from './types';

const albi: Commune = {
  nom: 'Albi',
  codeInsee: '81004',
  codesPostaux: ['81000'],
  departement: { code: '81', nom: 'Tarn' },
  centre: { lon: 2.1323, lat: 43.929 },
  emprise: { minLon: 2.052789, minLat: 43.888476, maxLon: 2.211823, maxLat: 43.96959 },
  population: 51290,
};
const castres: Commune = { ...albi, nom: 'Castres', codeInsee: '81065' };
const OTHER_ZONE = { west: 2.15, south: 43.92, east: 2.16, north: 43.928 };

let controller: ZoneLoadingController | null = null;

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
});

afterEach(() => {
  controller?.dispose();
  controller = null;
  vi.restoreAllMocks();
});

function setup(loaders = fakeLoaders()) {
  const store = createStore<AppState>({ ...INITIAL_STATE, commune: albi });
  const storage = createMemoryStorage();
  const cache = createZoneCache({ storage });
  controller = bindZoneLoading({ store, cache, loaders });
  return { store, storage, loaders, controller };
}

describe('bindZoneLoading', () => {
  it('charge la zone validée et met le résultat dans appState.zoneData', async () => {
    const { store, controller } = setup();
    selectZone(store, ZONE);

    expect(store.get().zoneLoad).toMatchObject({ status: 'en-cours', refresh: false, durationMs: null });
    expect(store.get().zoneData).toBeNull();
    await controller.whenIdle();

    const { zoneData, zoneLoad } = store.get();
    expect(zoneData?.buildings).not.toBeNull();
    expect(zoneData?.osm).not.toBeNull();
    expect(zoneData?.terrain).not.toBeNull();
    expect(zoneLoad?.status).toBe('termine');
    expect(zoneLoad?.durationMs).toBeGreaterThanOrEqual(0);
    expect(zoneLoad?.progress.batiments.status).toBe('termine');
  });

  it('recharge la même zone revalidée depuis le cache, sans solliciter les services', async () => {
    const { store, controller, loaders } = setup();
    selectZone(store, ZONE);
    await controller.whenIdle();
    selectZone(store, { ...ZONE });
    await controller.whenIdle();

    expect(loaders.batiments).toHaveBeenCalledOnce();
    expect(loaders.osm).toHaveBeenCalledOnce();
    expect(loaders.relief).toHaveBeenCalledOnce();
    const { zoneData, zoneLoad } = store.get();
    expect(zoneData?.sources.relief?.fromCache).toBe(true);
    expect(zoneLoad?.progress.osm).toMatchObject({ status: 'termine', fromCache: true });
  });

  it('« Recharger les données » ignore le cache', async () => {
    const { store, controller, loaders } = setup();
    selectZone(store, ZONE);
    await controller.whenIdle();

    controller.reload();
    expect(store.get().zoneLoad?.refresh).toBe(true);
    expect(store.get().zoneData).toBeNull();
    await controller.whenIdle();

    expect(loaders.batiments).toHaveBeenCalledTimes(2);
    expect(store.get().zoneData?.sources.batiments?.fromCache).toBe(false);
  });

  it('une nouvelle zone annule le chargement en cours et ignore ses résultats', async () => {
    const loaders = fakeLoaders();
    const slow = deferred<never>();
    const signals: AbortSignal[] = [];
    loaders.relief.mockImplementationOnce((_zone, { signal }) => {
      signals.push(signal);
      return slow.promise;
    });
    const { store, controller } = setup(loaders);

    selectZone(store, ZONE);
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    selectZone(store, OTHER_ZONE);

    expect(signals[0]!.aborted).toBe(true);
    expect(store.get().zoneData).toBeNull();
    await controller.whenIdle();
    expect(store.get().zoneData?.zone).toEqual(OTHER_ZONE);
    expect(store.get().zoneLoad?.zone).toEqual(OTHER_ZONE);
  });

  it('une nouvelle commune annule le chargement et remet zoneData à zéro', async () => {
    const loaders = fakeLoaders();
    const slow = deferred<never>();
    let signal: AbortSignal | undefined;
    loaders.osm.mockImplementationOnce((_zone, ctx) => {
      signal = ctx.signal;
      return slow.promise;
    });
    const { store } = setup(loaders);
    selectZone(store, ZONE);
    await vi.waitFor(() => expect(signal).toBeDefined());

    selectCommune(store, castres);

    expect(signal!.aborted).toBe(true);
    expect(store.get()).toMatchObject({ zone: null, zoneData: null, zoneLoad: null });
  });

  it('remet zoneData à zéro quand une autre commune est choisie après un chargement', async () => {
    const { store, controller } = setup();
    selectZone(store, ZONE);
    await controller.whenIdle();
    expect(store.get().zoneData).not.toBeNull();

    selectCommune(store, castres);
    expect(store.get()).toMatchObject({ zone: null, zoneData: null, zoneLoad: null });
  });

  it('échec partiel : garde les autres sources, puis « Réessayer » relance seulement celle-là', async () => {
    const loaders = fakeLoaders();
    loaders.osm.mockRejectedValueOnce(new OsmError('trop-de-requetes'));
    const { store, controller } = setup(loaders);
    selectZone(store, ZONE);
    await controller.whenIdle();

    const partial = store.get().zoneData as ZoneData;
    expect(partial.osm).toBeNull();
    expect(partial.buildings).not.toBeNull();
    expect(store.get().zoneLoad?.progress.osm).toMatchObject({ status: 'erreur', error: { kind: 'trop-de-requetes' } });

    controller.retry('osm');
    // Les autres sources restent disponibles pendant la relance.
    expect(store.get().zoneData).toBe(partial);
    expect(store.get().zoneLoad?.progress).toMatchObject({
      batiments: { status: 'termine' },
      osm: { status: 'en-cours' },
    });
    await controller.whenIdle();

    expect(loaders.osm).toHaveBeenCalledTimes(2);
    expect(loaders.batiments).toHaveBeenCalledOnce();
    expect(store.get().zoneData?.osm).not.toBeNull();
    expect(store.get().zoneData?.buildings).toBe(partial.buildings);
    expect(store.get().zoneData?.errors).toEqual({});
  });

  it("« Réessayer » est sans effet sur une source qui n'est pas en échec", async () => {
    const { store, controller, loaders } = setup();
    selectZone(store, ZONE);
    await controller.whenIdle();
    controller.retry('relief');
    await controller.whenIdle();
    expect(loaders.relief).toHaveBeenCalledOnce();
  });

  it('signale une zone impossible à charger par un message global', async () => {
    const { store, controller } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    selectZone(store, { west: -60, south: 10, east: -59.9, north: 10.1 });
    await controller.whenIdle();
    expect(store.get().zoneLoad?.status).toBe('erreur');
    expect(store.get().zoneLoad?.message).toMatch(/^Impossible de charger les données de cette zone/);
    expect(store.get().zoneData).toBeNull();
  });

  it('charge dès le branchement une zone déjà validée, et se débranche', async () => {
    const store = createStore<AppState>({ ...INITIAL_STATE, commune: albi, zone: ZONE });
    const loaders = fakeLoaders();
    controller = bindZoneLoading({ store, loaders });
    await controller.whenIdle();
    expect(store.get().zoneData).not.toBeNull();

    controller.dispose();
    selectZone(store, OTHER_ZONE);
    expect(store.get().zoneLoad).toBeNull();
    expect(loaders.batiments).toHaveBeenCalledOnce();
  });
});
