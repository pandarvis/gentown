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
import { sceneToLocal, type ScenePoint } from '../../geo/sceneAxes';
import type { LocalPoint } from '../../geo/types';
import type { AppState, Store } from '../../state';
import { disposeObject } from '../dispose';
import { buildCityAsync, nextFrame, type BuildCityHooks, type CityGroup, type CityOptions } from './buildCity';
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
  /**
   * Point visé par la vue (scène) : la cible en vue du ciel, l'œil en vue piéton. Le
   * détail par proximité du mode Détaillé suit ce point (`detailTiles.ts`). Facultatif :
   * sans lui, les détails restent autour du centre de la zone.
   */
  viewFocus?(): ScenePoint | null;
}

export interface BindCityOptions {
  readonly store: Store<AppState>;
  /** La vue ; `null` si elle n'a pas pu être créée (pas de WebGL) : rien n'est construit. */
  readonly display: CityDisplay | null;
  /** Réglages de la construction. */
  readonly cityOptions?: CityOptions;
  /** Construction (par défaut `buildCityAsync`), remplaçable pour les tests. */
  readonly build?: (zoneData: ZoneData, options: CityOptions, hooks: BuildCityHooks) => Promise<CityGroup>;
  /**
   * Pause entre deux couches, et entre deux tranches de la construction des tuiles
   * détaillées (par défaut : une image du navigateur).
   */
  readonly pause?: () => Promise<void>;
  /** Horloge (ms), remplaçable pour les tests. */
  readonly now?: () => number;
  /**
   * Appel périodique (suivi du point visé, pour le détail par proximité) : par défaut
   * `setInterval` ; renvoie de quoi l'arrêter. Remplaçable pour les tests.
   */
  readonly every?: (ms: number, tick: () => void) => () => void;
}

/**
 * Période (ms) du suivi du point visé : à chaque relevé, les tuiles détaillées de la ville
 * affichée sont mises à jour autour de lui (`CityDetails.update`), en tranches, sans
 * reconstruire la ville. Rien ne change tant que le point visé reste dans les tuiles
 * détaillées (rayon et hystérésis : `PROXIMITY_SETTINGS`).
 */
export const FOCUS_WATCH_MS = 500;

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
  let building = false;
  const detailPause = options.pause ?? nextFrame;

  const currentFocus = (): LocalPoint | null => {
    const focus = display?.viewFocus?.() ?? null;
    return focus ? sceneToLocal(focus).point : null;
  };

  const clear = (): void => {
    controller?.abort();
    controller = null;
    building = false;
    if (shown) {
      shown.userData.details?.dispose();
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
    const detail = store.get().buildingDetail ?? options.cityOptions?.detail;
    // Détails autour du point visé si la vue est gardée ; sinon (nouvelle zone, vue recadrée
    // sur l'ensemble) autour du centre de la zone, le défaut de `buildCity`.
    const focus = keepView && detail === 'detaille' ? currentFocus() : null;
    const cityOptions: CityOptions = {
      ...options.cityOptions,
      detail,
      ...(focus && options.cityOptions?.facadeFocus === undefined ? { facadeFocus: focus } : {}),
    };
    building = true;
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
        building = false;
        // La ville remplacée n'a plus de tuiles à construire.
        shown?.userData.details?.dispose();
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
        if (controller === own) building = false;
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

  // Suivi du point visé : tuiles détaillées construites et retirées autour de lui, en
  // tranches d'une image (`CityDetails.update` ; une seule mise à jour à la fois, qui
  // reprend le dernier point visé).
  const tick = (): void => {
    const details = shown?.userData.details;
    if (!details?.proximity || building) return;
    const focus = currentFocus();
    if (!focus) return;
    details.update(focus, { pause: detailPause }).catch((error: unknown) => console.error('Détail par proximité : mise à jour impossible.', error));
  };
  const every =
    options.every ??
    ((ms: number, fn: () => void) => {
      const id = setInterval(fn, ms);
      return () => clearInterval(id);
    });
  const stopWatch = display?.viewFocus ? every(FOCUS_WATCH_MS, tick) : () => {};

  return {
    current: () => shown,
    settled: () => pending,
    dispose() {
      stopWatch();
      unsubscribe();
      clear();
    },
  };
}
