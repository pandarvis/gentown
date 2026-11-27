import type { Commune } from './geo/communes';
import type { GeoBBox } from './geo/types';

export type Listener<T> = (state: T, previous: T) => void;

/** Petit conteneur d'état observable : lecture, écriture, abonnement. */
export interface Store<T> {
  get(): T;
  /** Remplace l'état (ou une partie) et prévient les abonnés si quelque chose a changé. */
  set(patch: Partial<T>): void;
  /** Appelle `listener` à chaque changement ; renvoie la fonction de désabonnement. */
  subscribe(listener: Listener<T>): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<Listener<T>>();

  return {
    get: () => state,
    set(patch) {
      const changed = (Object.keys(patch) as (keyof T)[]).some((key) => !Object.is(patch[key], state[key]));
      if (!changed) return;
      const previous = state;
      state = { ...state, ...patch };
      for (const listener of [...listeners]) {
        listener(state, previous);
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** État global de gentown. */
export interface AppState {
  /** Commune choisie par l'utilisatrice, avec son contour quand il est disponible. */
  commune: Commune | null;
  /**
   * Zone à modéliser, validée sur la carte 2D (WGS84). `null` tant qu'aucune zone
   * n'a été validée pour la commune choisie.
   */
  zone: GeoBBox | null;
}

export const INITIAL_STATE: AppState = { commune: null, zone: null };

export const appState: Store<AppState> = createStore<AppState>({ ...INITIAL_STATE });

/**
 * Choisit une commune. Quand c'est une autre commune, la zone de la précédente n'a plus
 * de sens : elle est effacée dans le même temps (une seule notification). Choisir de
 * nouveau la même commune (même code INSEE) garde la zone.
 */
export function selectCommune(store: Store<AppState>, commune: Commune | null): void {
  const current = store.get();
  if (current.commune === commune) return;
  const sameCommune = current.commune !== null && commune !== null && current.commune.codeInsee === commune.codeInsee;
  store.set(sameCommune ? { commune } : { commune, zone: null });
}

/** Enregistre la zone validée (ou l'efface avec `null`). */
export function selectZone(store: Store<AppState>, zone: GeoBBox | null): void {
  store.set({ zone: zone ? { ...zone } : null });
}

/**
 * Prévient `listener` à chaque fois qu'une commune est choisie (ou effacée).
 * C'est le point d'entrée du choix de la zone sur la carte 2D.
 */
export function onCommuneChange(
  store: Store<AppState>,
  listener: (commune: Commune | null, previous: Commune | null) => void,
): () => void {
  return store.subscribe((state, previous) => {
    if (state.commune !== previous.commune) {
      listener(state.commune, previous.commune);
    }
  });
}

/** Prévient `listener` à chaque fois que la zone validée change (ou est effacée). */
export function onZoneChange(
  store: Store<AppState>,
  listener: (zone: GeoBBox | null, previous: GeoBBox | null) => void,
): () => void {
  return store.subscribe((state, previous) => {
    if (state.zone !== previous.zone) {
      listener(state.zone, previous.zone);
    }
  });
}
