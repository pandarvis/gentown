import type { Commune } from './geo/communes';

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
}

export const appState: Store<AppState> = createStore<AppState>({ commune: null });

/**
 * Prévient `listener` à chaque fois qu'une commune est choisie (ou effacée).
 * C'est le point d'entrée de l'étape suivante (choix de la zone sur une carte 2D).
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
