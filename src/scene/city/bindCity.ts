/**
 * Branchement de la ville 3D sur l'état de l'application : à chaque `zoneData`, la ville
 * est construite (couche par couche, sans figer l'interface) puis affichée à la place de
 * la précédente ; quand les données sont effacées (autre zone, autre commune), la ville
 * est retirée et sa mémoire libérée. L'avancement va dans `appState.city`.
 *
 * Sans DOM ni WebGL : la vue est une interface (`CityDisplay`), testable avec un double.
 */
import type { Object3D } from 'three';
import type { ZoneData } from '../../data/zone/types';
import type { AppState, Store } from '../../state';
import { disposeObject } from '../dispose';
import { buildCityAsync, type BuildCityHooks, type CityGroup, type CityOptions } from './buildCity';
import type { CityBuildState } from './buildState';
import type { SceneExtent } from './stats';

/** Ce que la vue doit savoir faire (voir `createViewer`). */
export interface CityDisplay {
  /**
   * Affiche la ville. `keepView` : la même zone reconstruite (niveau de détail changé) ;
   * la caméra, le mode de navigation et le sol de marche restent tels quels.
   */
  showCity(group: Object3D, extent: SceneExtent | null, options?: { readonly keepView?: boolean }): void;
  clearCity(): void;
}

export interface BindCityOptions {
  readonly store: Store<AppState>;
  /** La vue ; `null` si elle n'a pas pu être créée (pas de WebGL) : rien n'est construit. */
  readonly display: CityDisplay | null;
  /** Réglages de la construction. */
  readonly cityOptions?: CityOptions;
  /** Construction (par défaut `buildCityAsync`), remplaçable pour les tests. */
  readonly build?: (zoneData: ZoneData, options: CityOptions, hooks: BuildCityHooks) => Promise<CityGroup>;
  /** Pause entre deux couches (par défaut : une image du navigateur). */
  readonly pause?: () => Promise<void>;
  /** Horloge (ms), remplaçable pour les tests. */
  readonly now?: () => number;
}

export interface CityBinding {
  /** Ville affichée, ou `null`. */
  current(): CityGroup | null;
  /** Attend la fin de la construction en cours (pour les tests et la console). */
  settled(): Promise<void>;
  dispose(): void;
}

function isAbortError(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === 'AbortError';
}

/** Branche la construction et l'affichage de la ville sur `store.zoneData`. */
export function bindCityView(options: BindCityOptions): CityBinding {
  const { store, display } = options;
  const build = options.build ?? buildCityAsync;
  const now = options.now ?? Date.now;
  let controller: AbortController | null = null;
  let shown: CityGroup | null = null;
  let pending: Promise<void> = Promise.resolve();

  const clear = (): void => {
    controller?.abort();
    controller = null;
    if (shown) {
      display?.clearCity();
      shown = null;
    }
  };

  const start = (zoneData: ZoneData, keepView = false): void => {
    controller?.abort();
    const own = new AbortController();
    controller = own;
    const startedAt = now();
    const setCity = (city: CityBuildState): void => {
      if (controller === own) store.set({ city });
    };
    setCity({ status: 'construction', startedAt, durationMs: null, notes: [] });

    // Niveau de détail : le réglage de l'interface (`appState.buildingDetail`).
    const cityOptions: CityOptions = { ...options.cityOptions, detail: store.get().buildingDetail ?? options.cityOptions?.detail };
    pending = build(zoneData, cityOptions, {
      signal: own.signal,
      pause: options.pause,
      onStep: (step, index, count) =>
        setCity({ status: 'construction', layer: step.layer, step: index + 1, steps: count, startedAt, durationMs: null, notes: [] }),
    }).then(
      (group) => {
        if (controller !== own || store.get().zoneData !== zoneData) {
          disposeObject(group);
          return;
        }
        if (keepView) display!.showCity(group, group.userData.extent, { keepView: true });
        else display!.showCity(group, group.userData.extent);
        shown = group;
        const { plan, failures, stats } = group.userData;
        setCity({
          status: 'prete',
          startedAt,
          durationMs: now() - startedAt,
          triangles: stats.triangles,
          notes: [...plan.notes, ...failures.map((f) => `Échec : ${f.message}`)],
        });
      },
      (error: unknown) => {
        if (isAbortError(error)) return;
        console.error('Construction de la ville impossible.', error);
        setCity({
          status: 'erreur',
          startedAt,
          durationMs: now() - startedAt,
          notes: [],
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
  };

  const update = (zoneData: ZoneData | null): void => {
    if (!display) return;
    if (zoneData === null) {
      clear();
      store.set({ city: null });
      return;
    }
    start(zoneData);
  };

  const unsubscribe = store.subscribe((state, previous) => {
    if (state.zoneData !== previous.zoneData) update(state.zoneData);
    // Autre niveau de détail : même zone, mêmes données, ville reconstruite sans bouger la vue.
    else if (state.buildingDetail !== previous.buildingDetail && state.zoneData && display) start(state.zoneData, shown !== null);
  });
  if (store.get().zoneData) update(store.get().zoneData);

  return {
    current: () => shown,
    settled: () => pending,
    dispose() {
      unsubscribe();
      clear();
    },
  };
}
