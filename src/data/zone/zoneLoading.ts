/**
 * Branche le chargement des données sur l'état de l'application : chaque zone validée
 * est chargée (cache local d'abord), l'avancement va dans `appState.zoneLoad` et le
 * résultat dans `appState.zoneData`.
 *
 * Une nouvelle zone (ou une nouvelle commune, qui efface la zone) annule le chargement
 * en cours ; ses résultats tardifs sont ignorés.
 */
import type { AppState, Store } from '../../state';
import type { ZoneCache } from './cache';
import { initialProgress, isAbortError, loadZoneData, type ZoneLoaders } from './loadZoneData';
import { ZONE_SOURCES, type ZoneData, type ZoneLoadState, type ZoneSource } from './types';

export interface ZoneLoadingOptions {
  readonly store: Store<AppState>;
  /** Cache local ; `null` pour tout demander aux services. */
  readonly cache?: ZoneCache | null;
  /** Chargeurs (remplacés dans les tests). */
  readonly loaders?: Partial<ZoneLoaders>;
  /** Horloge (ms), remplacée dans les tests. */
  readonly now?: () => number;
}

export interface ZoneLoadingController {
  /** Recharge toutes les sources de la zone depuis les services, sans lire le cache. */
  reload(): void;
  /** Relance une seule source (en échec) ; sans effet pendant un chargement. */
  retry(source: ZoneSource): void;
  /** Promesse tenue quand plus aucun chargement n'est en cours (pour les tests). */
  whenIdle(): Promise<void>;
  dispose(): void;
}

/** Message global quand le chargement n'a même pas pu commencer. */
export const ZONE_LOAD_FAILED_MESSAGE = 'Impossible de charger les données de cette zone. Choisissez une autre zone.';

export function bindZoneLoading(options: ZoneLoadingOptions): ZoneLoadingController {
  const { store } = options;
  const now = options.now ?? Date.now;
  /** Annule tout ce qui concerne la zone courante. */
  let zoneAbort: AbortController | null = null;
  let runId = 0;
  let running: Promise<void> | null = null;

  const cancel = (): void => {
    zoneAbort?.abort();
    zoneAbort = null;
    runId++;
    running = null;
  };

  const start = (mode: { refresh: boolean; sources?: readonly ZoneSource[]; previous?: ZoneData | null }): void => {
    const zone = store.get().zone;
    if (!zone) return;
    zoneAbort ??= new AbortController();
    const signal = zoneAbort.signal;
    const id = ++runId;
    const isCurrent = (): boolean => id === runId && !signal.aborted;
    const startedAt = now();
    const sources = mode.sources ?? ZONE_SOURCES;
    const previous = mode.previous ?? null;

    const load: ZoneLoadState = {
      status: 'en-cours',
      zone,
      progress: initialProgress(sources, previous),
      refresh: mode.refresh,
      startedAt,
      durationMs: null,
    };
    // Un chargement complet remplace les données ; une relance garde les autres sources.
    store.set(previous ? { zoneLoad: load } : { zoneLoad: load, zoneData: null });

    const promise = loadZoneData(zone, {
      signal,
      cache: options.cache ?? null,
      refresh: mode.refresh,
      sources,
      previous,
      loaders: options.loaders,
      now,
      onProgress: (progress) => {
        const current = store.get().zoneLoad;
        if (isCurrent() && current) store.set({ zoneLoad: { ...current, progress } });
      },
    }).then(
      (data) => {
        const current = store.get().zoneLoad;
        if (!isCurrent() || !current) return;
        const durationMs = now() - startedAt;
        store.set({ zoneData: data, zoneLoad: { ...current, status: 'termine', durationMs } });
        logLoad(data, sources, durationMs);
      },
      (error: unknown) => {
        const current = store.get().zoneLoad;
        if (isAbortError(error) || !isCurrent() || !current) return;
        console.error('Chargement de la zone :', error);
        const message = error instanceof RangeError ? `${ZONE_LOAD_FAILED_MESSAGE} (${error.message})` : ZONE_LOAD_FAILED_MESSAGE;
        store.set({ zoneLoad: { ...current, status: 'erreur', durationMs: now() - startedAt, message } });
      },
    );
    running = promise.finally(() => {
      if (id === runId) running = null;
    });
  };

  const unsubscribe = store.subscribe((state, previous) => {
    if (state.zone === previous.zone) return;
    cancel();
    if (state.zone) start({ refresh: false });
    else store.set({ zoneData: null, zoneLoad: null });
  });

  // Zone déjà validée au branchement : on la charge tout de suite.
  if (store.get().zone && !store.get().zoneData) start({ refresh: false });

  return {
    reload() {
      if (!store.get().zone) return;
      cancel();
      start({ refresh: true });
    },
    retry(source) {
      if (running) return;
      const { zoneData, zoneLoad } = store.get();
      if (zoneData) {
        if (zoneData.errors[source]) start({ refresh: false, sources: [source], previous: zoneData });
      } else if (zoneLoad?.status === 'erreur') {
        start({ refresh: false });
      }
    },
    whenIdle: () => running ?? Promise.resolve(),
    dispose() {
      unsubscribe();
      cancel();
    },
  };
}

function logLoad(data: ZoneData, sources: readonly ZoneSource[], durationMs: number): void {
  const origin = sources.map((source) => {
    if (data.errors[source]) return `${source} : erreur`;
    return `${source} : ${data.sources[source]?.fromCache ? 'cache' : 'service'}`;
  });
  console.info(`gentown : données de la zone chargées en ${Math.round(durationMs)} ms (${origin.join(', ')}).`);
}
