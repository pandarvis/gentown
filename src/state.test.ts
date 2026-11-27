import { describe, expect, it, vi } from 'vitest';
import type { Commune } from './geo/communes';
import { createStore, onCommuneChange, type AppState } from './state';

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
    const store = createStore<AppState>({ commune: null });
    const listener = vi.fn();
    store.subscribe(listener);

    store.set({ commune: albi });

    expect(store.get().commune).toBe(albi);
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith({ commune: albi }, { commune: null });
  });

  it("ne prévient personne quand rien ne change, ni après désabonnement", () => {
    const store = createStore<AppState>({ commune: albi });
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
    const store = createStore<AppState>({ commune: null });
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
