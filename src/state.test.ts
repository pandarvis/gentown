import { describe, expect, it, vi } from 'vitest';
import type { Commune } from './geo/communes';
import type { GeoBBox } from './geo/types';
import { createStore, INITIAL_STATE, onCommuneChange, onZoneChange, selectCommune, selectZone, type AppState } from './state';

const albi: Commune = {
  nom: 'Albi',
  codeInsee: '81004',
  codesPostaux: ['81000'],
  departement: { code: '81', nom: 'Tarn' },
  centre: { lon: 2.1323, lat: 43.929 },
  emprise: { minLon: 2.052789, minLat: 43.888476, maxLon: 2.211823, maxLat: 43.96959 },
  population: 51290,
};

describe('createStore', () => {
  it("garde l'état et prévient les abonnés avec l'état précédent", () => {
    const store = createStore<AppState>({ ...INITIAL_STATE });
    const listener = vi.fn();
    store.subscribe(listener);

    store.set({ commune: albi });

    expect(store.get().commune).toBe(albi);
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith({ ...INITIAL_STATE, commune: albi }, INITIAL_STATE);
  });

  it("ne prévient personne quand rien ne change, ni après désabonnement", () => {
    const store = createStore<AppState>({ ...INITIAL_STATE, commune: albi });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    store.set({ commune: albi });
    unsubscribe();
    store.set({ commune: null });

    expect(listener).not.toHaveBeenCalled();
    expect(store.get().commune).toBeNull();
  });
});

describe('onCommuneChange', () => {
  it('émet la commune choisie', () => {
    const store = createStore<AppState>({ ...INITIAL_STATE });
    const listener = vi.fn();
    onCommuneChange(store, listener);

    store.set({ commune: albi });
    store.set({ commune: null });

    expect(listener.mock.calls).toEqual([
      [albi, null],
      [null, albi],
    ]);
  });
});

const vieilAlbi: GeoBBox = { west: 2.136, south: 43.924, east: 2.152, north: 43.934 };
const castres: Commune = { ...albi, nom: 'Castres', codeInsee: '81065', codesPostaux: ['81100'] };

describe('selectCommune / selectZone', () => {
  it("part sans commune ni zone", () => {
    expect(INITIAL_STATE).toEqual({
      commune: null,
      zone: null,
      zoneData: null,
      zoneLoad: null,
      city: null,
      navigation: { mode: 'ciel', transition: false, canWalk: false, fast: false },
      framing: { active: false, format: { id: 'a4-paysage', customWidthCm: 40, customHeightCm: 30 }, projection: 'perspective' },
      exportFrame: null,
      buildingDetail: 'simple',
    });
  });

  it('une autre zone ou une autre commune : mode « Cadrer » quitté, cadrage validé effacé, réglages gardés', () => {
    const exportFrame = { version: 1 } as unknown as AppState['exportFrame'];
    const framing: AppState['framing'] = { ...INITIAL_STATE.framing, active: true, projection: 'orthographique' };
    const store = createStore<AppState>({ ...INITIAL_STATE, commune: albi, zone: vieilAlbi, framing, exportFrame });
    selectZone(store, { ...vieilAlbi, east: 2.16 });
    expect(store.get().exportFrame).toBeNull();
    expect(store.get().framing).toEqual({ ...framing, active: false });

    store.set({ framing, exportFrame });
    selectCommune(store, castres);
    expect(store.get().exportFrame).toBeNull();
    expect(store.get().framing.active).toBe(false);
    expect(store.get().framing.projection).toBe('orthographique');
  });

  it('la même commune choisie de nouveau garde le cadrage validé', () => {
    const exportFrame = { version: 1 } as unknown as AppState['exportFrame'];
    const store = createStore<AppState>({ ...INITIAL_STATE, commune: albi, zone: vieilAlbi, exportFrame });
    selectCommune(store, { ...albi });
    expect(store.get().exportFrame).toBe(exportFrame);
  });

  it('enregistre la zone validée (copie de l’emprise)', () => {
    const store = createStore<AppState>({ ...INITIAL_STATE });
    selectCommune(store, albi);
    selectZone(store, vieilAlbi);
    expect(store.get().zone).toEqual(vieilAlbi);
    expect(store.get().zone).not.toBe(vieilAlbi);
  });

  it('efface la zone quand une autre commune est choisie, en une seule notification', () => {
    const store = createStore<AppState>({ ...INITIAL_STATE, commune: albi, zone: vieilAlbi });
    const listener = vi.fn();
    store.subscribe(listener);

    selectCommune(store, castres);

    expect(store.get()).toEqual({ ...INITIAL_STATE, commune: castres });
    expect(listener).toHaveBeenCalledOnce();
  });

  it('efface la zone quand la commune est effacée', () => {
    const store = createStore<AppState>({ ...INITIAL_STATE, commune: albi, zone: vieilAlbi });
    selectCommune(store, null);
    expect(store.get()).toEqual(INITIAL_STATE);
  });

  it('garde la zone quand la même commune est choisie de nouveau', () => {
    const store = createStore<AppState>({ ...INITIAL_STATE, commune: albi, zone: vieilAlbi });
    const albiAvecContour: Commune = { ...albi, contour: { type: 'Polygon', coordinates: [[[2.1, 43.9], [2.2, 43.9], [2.2, 44], [2.1, 43.9]]] } };
    selectCommune(store, albiAvecContour);
    expect(store.get().commune).toBe(albiAvecContour);
    expect(store.get().zone).toBe(vieilAlbi);
  });
});

describe('onZoneChange', () => {
  it('émet la zone validée, puis son effacement au changement de commune', () => {
    const store = createStore<AppState>({ ...INITIAL_STATE });
    const listener = vi.fn();
    onZoneChange(store, listener);

    selectCommune(store, albi);
    selectZone(store, vieilAlbi);
    selectCommune(store, castres);

    expect(listener.mock.calls).toEqual([
      [vieilAlbi, null],
      [null, vieilAlbi],
    ]);
  });
});
