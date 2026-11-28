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
import type { BuildingsGroupUserData } from '../buildings';
import { FACADE_SETTINGS } from '../buildings/facadePlan';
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
  /**
   * Point visé par la vue (scène) : la cible en vue du ciel, l'œil en vue piéton. Les
   * façades du mode Détaillé sont construites autour (`FACADE_SETTINGS.maxDistanceM`).
   * Facultatif : sans lui, autour du centre de la zone.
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
  /** Pause entre deux couches (par défaut : une image du navigateur). */
  readonly pause?: () => Promise<void>;
  /** Horloge (ms), remplaçable pour les tests. */
  readonly now?: () => number;
  /**
   * Appel périodique (suivi du point visé, pour recentrer les façades) : par défaut
   * `setInterval` ; renvoie de quoi l'arrêter. Remplaçable pour les tests.
   */
  readonly every?: (ms: number, tick: () => void) => () => void;
}

/** Période (ms) du suivi du point visé. */
export const FOCUS_WATCH_MS = 1000;

/**
 * Recentrage des façades : quand la vue est restée immobile (à moins de `stillM` m)
 * pendant `stillTicks` relevés et que le point visé est à plus de `refocusDistanceM` du
 * centre des façades construites, la ville est reconstruite autour de lui (même zone, vue
 * inchangée). Seulement en mode Détaillé, et quand des bâtiments sont restés sans façades
 * (grande zone).
 */
export const FACADE_REFOCUS = { refocusDistanceM: FACADE_SETTINGS.maxDistanceM / 3, stillTicks: 2, stillM: 5 } as const;

/** Vrai si des bâtiments de la ville n'ont pas eu de façades, trop loin du point de vue. */
function facadesLimited(city: CityGroup): boolean {
  const buildings = city.children.find((c) => c.name === 'buildings');
  const stats = (buildings?.userData as Partial<BuildingsGroupUserData> | undefined)?.stats;
  return (stats?.facades?.beyondDistance ?? 0) > 0;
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
  /** Centre des façades de la ville affichée (repère local) ; `null` si elles ne sont pas limitées. */
  let shownFocus: LocalPoint | null = null;
  let building = false;
  /** Point visé au dernier relevé, et nombre de relevés où il n'a pas bougé. */
  let lastFocus: LocalPoint | null = null;
  let still = 0;

  const currentFocus = (): LocalPoint | null => {
    const focus = display?.viewFocus?.() ?? null;
    return focus ? sceneToLocal(focus).point : null;
  };

  const clear = (): void => {
    controller?.abort();
    controller = null;
    building = false;
    shownFocus = null;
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
    const detail = store.get().buildingDetail ?? options.cityOptions?.detail;
    // Façades autour du point visé si la vue est gardée ; sinon (nouvelle zone, vue recadrée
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
        shownFocus = detail === 'detaille' && facadesLimited(group) ? (focus ?? { x: 0, y: 0 }) : null;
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

  // Suivi du point visé : façades recentrées quand la vue s'est posée loin de leur centre.
  const tick = (): void => {
    const focus = currentFocus();
    if (!focus) return;
    still = lastFocus && Math.hypot(focus.x - lastFocus.x, focus.y - lastFocus.y) <= FACADE_REFOCUS.stillM ? still + 1 : 0;
    lastFocus = focus;
    const zoneData = store.get().zoneData;
    if (!shownFocus || building || !zoneData || still < FACADE_REFOCUS.stillTicks) return;
    if (Math.hypot(focus.x - shownFocus.x, focus.y - shownFocus.y) <= FACADE_REFOCUS.refocusDistanceM) return;
    start(zoneData, true);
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
