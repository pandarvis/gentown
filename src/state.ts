import type { ZoneData, ZoneLoadState } from './data/zone/types';
import type { Commune } from './geo/communes';
import type { GeoBBox } from './geo/types';
import type { BuildingDetail } from './scene/buildings/detail';
import type { CityBuildState } from './scene/city/buildState';
import type { ExportFrame } from './scene/exportFrame/exportFrame';
import { INITIAL_FRAMING, type FramingState } from './scene/exportFrame/settings';
import { INITIAL_NAVIGATION, type NavigationState } from './scene/navigation/settings';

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
  /**
   * Données de la zone (bâtiments, OpenStreetMap, relief), prêtes pour la génération 3D.
   * `null` pendant le premier chargement, et dès que la zone ou la commune change.
   * Voir `src/data/zone/`.
   */
  zoneData: ZoneData | null;
  /** Chargement des données de la zone : avancement par source, erreurs, durée. */
  zoneLoad: ZoneLoadState | null;
  /**
   * Construction de la ville 3D à partir de `zoneData` (`bindCityView`, `src/scene/city/`).
   * `null` tant qu'il n'y a pas de données, et dès que la zone ou la commune change.
   */
  city: CityBuildState | null;
  /**
   * Navigation dans la vue 3D : vue du ciel ou vue piéton, transition en cours, vue
   * piéton possible, option « Plus vite ». Recopiée depuis `viewer.navigation`
   * (`src/scene/navigation/`) par `src/main.ts`.
   */
  navigation: NavigationState;
  /**
   * Mode « Cadrer » : actif ou non, format de la pièce, projection (perspective ou
   * orthographique). Piloté par le panneau de cadrage (`src/ui/framingPanel.ts`).
   */
  framing: FramingState;
  /**
   * Cadrage validé (« Valider le cadrage ») : la caméra, la projection, le format physique
   * et la zone de la vue à exporter en SVG. Contrat : `src/scene/exportFrame/README.md`.
   * `null` tant que rien n'est validé, et dès que la zone ou la commune change.
   */
  exportFrame: ExportFrame | null;
  /**
   * Niveau de détail des bâtiments, réglage global (« Simple » / « Détaillé » du panneau de
   * navigation, retenu dans `localStorage`) : la ville est reconstruite quand il change,
   * sans recharger les données (`bindCityView`).
   */
  buildingDetail: BuildingDetail;
}

export const INITIAL_STATE: AppState = {
  commune: null,
  zone: null,
  zoneData: null,
  zoneLoad: null,
  city: null,
  navigation: INITIAL_NAVIGATION,
  framing: INITIAL_FRAMING,
  exportFrame: null,
  buildingDetail: 'simple',
};

export const appState: Store<AppState> = createStore<AppState>({ ...INITIAL_STATE });

/**
 * Choisit une commune. Quand c'est une autre commune, la zone de la précédente n'a plus
 * de sens : elle est effacée dans le même temps, avec ses données (une seule
 * notification). Choisir de nouveau la même commune (même code INSEE) garde la zone.
 */
export function selectCommune(store: Store<AppState>, commune: Commune | null): void {
  const current = store.get();
  if (current.commune === commune) return;
  const sameCommune = current.commune !== null && commune !== null && current.commune.codeInsee === commune.codeInsee;
  store.set(
    sameCommune
      ? { commune }
      : { commune, zone: null, zoneData: null, zoneLoad: null, city: null, ...leaveFraming(current.framing) },
  );
}

/** Le cadrage n'a plus de sens dans une autre zone : mode « Cadrer » quitté, cadrage validé effacé. */
function leaveFraming(framing: FramingState): Pick<AppState, 'framing' | 'exportFrame'> {
  return { framing: framing.active ? { ...framing, active: false } : framing, exportFrame: null };
}

/**
 * Enregistre la zone validée (ou l'efface avec `null`). Les données de la zone
 * précédente sont effacées dans le même temps ; le chargement des nouvelles est lancé
 * par `bindZoneLoading` (`src/data/zone/`), qui suit les changements de zone.
 */
export function selectZone(store: Store<AppState>, zone: GeoBBox | null): void {
  store.set({
    zone: zone ? { ...zone } : null,
    zoneData: null,
    zoneLoad: null,
    city: null,
    ...leaveFraming(store.get().framing),
  });
}

/** Prévient `listener` à chaque fois que les données de la zone changent (ou sont effacées). */
export function onZoneDataChange(
  store: Store<AppState>,
  listener: (zoneData: ZoneData | null, previous: ZoneData | null) => void,
): () => void {
  return store.subscribe((state, previous) => {
    if (state.zoneData !== previous.zoneData) {
      listener(state.zoneData, previous.zoneData);
    }
  });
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
