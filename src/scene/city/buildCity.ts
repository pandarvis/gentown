/**
 * Assemblage de la ville 3D d'une zone : terrain, bâtiments, routes, eau et végétation,
 * repeints avec la palette commune.
 *
 * Fonctions pures, sans WebGL : elles tournent dans Node (tests). Voir `README.md`.
 */
import { Group, type Object3D } from 'three';
import type { Heightmap } from '../../data/terrain';
import type { ZoneData } from '../../data/zone/types';
import type { LocalPoint } from '../../geo/types';
import { PROXIMITY_SETTINGS, type BuildBuildingsOptions, type BuildingDetail, type ProximitySettings } from '../buildings';
import { disposeObject } from '../dispose';
import { buildGround, waterPlanes, type GroundOptions } from '../ground';
import { monumentModels, type MonumentOptions } from '../monuments';
import { applyPalette, type Palette } from '../palette';
import { buildTerrain, type TerrainMeshOptions, type TerrainWaterSurface } from '../terrain';
import { CITY_LAYER_LABELS, FLAT_RELIEF_STEP_M, flatRelief, planCity, type CityLayer, type CityPlan } from './plan';
import { applyShadowFlags, cityStats, sceneExtent, type CityStats, type SceneExtent } from './stats';
import { createCityBuildings, createCityBuildingsAsync, type CityBuildingsInput, type CityDetails } from './detailTiles';
import { cityWalkInputs } from './walk';
import type { WalkInputs } from '../navigation/walkSurface';

/** Nom de l'objet three.js de la ville. */
export const CITY_NAME = 'ville';

/** Réglages de `buildCity` (tous facultatifs). */
export interface CityOptions {
  /** Réglages du terrain (`buildTerrain`). L'emprise par défaut est celle de la zone. */
  readonly terrain?: TerrainMeshOptions;
  /**
   * Niveau de détail des bâtiments : `'simple'` (défaut, toits plats) ou `'detaille'`
   * (toits à pans…), voir `src/scene/buildings/detail.ts`. `buildings.detail` l'emporte.
   */
  readonly detail?: BuildingDetail;
  /** Réglages des bâtiments (`buildBuildings`). */
  readonly buildings?: BuildBuildingsOptions;
  /**
   * Point visé de départ du détail par proximité du mode Détaillé (repère local) : les
   * tuiles autour reçoivent façades et petits volumes (`detailTiles.ts`). Défaut : le centre
   * de la zone (origine du repère local) ; `null` : tous les bâtiments, d'un bloc (pas de
   * proximité). `bindCityView` y passe le point visé quand la vue est gardée.
   */
  readonly facadeFocus?: LocalPoint | null;
  /**
   * Détail par proximité du mode Détaillé : réglages (`PROXIMITY_SETTINGS` par défaut :
   * tuiles de 250 m, rayon de 500 m) ou `false` pour tout construire d'un bloc.
   */
  readonly proximity?: Partial<ProximitySettings> | false;
  /**
   * Monuments remplacés par un modèle détaillé (`src/scene/monuments/`) : registre et
   * repère (celui de la zone par défaut). `false` les désactive (bâtiments tous extrudés).
   */
  readonly monuments?: MonumentOptions | false;
  /** Réglages des routes, de l'eau et de la végétation (`buildGround`). */
  readonly ground?: GroundOptions;
  /** Altitude imposée du sol plat quand le relief manque (m). Voir `flatAltitudeOf`. */
  readonly flatAltitude?: number;
  /** Couleurs à la place de celles de `PALETTE` (par catégorie). */
  readonly palette?: Partial<Palette>;
}

/** Une couche qui n'a pas pu être construite (la ville s'affiche sans elle). */
export interface CityFailure {
  readonly layer: CityLayer;
  readonly message: string;
  readonly cause?: unknown;
}

/** `userData` du groupe de la ville. */
export interface CityUserData {
  readonly kind: typeof CITY_NAME;
  readonly plan: CityPlan;
  readonly stats: CityStats;
  /** Couches en échec pendant la construction. */
  readonly failures: readonly CityFailure[];
  /** Boîte englobante de la ville dans la scène, `null` si elle est vide. */
  readonly extent: SceneExtent | null;
  /** Sol de marche de la vue piéton (relief, bâtiments, eau, ponts), `null` si inconnu. */
  readonly walk: WalkInputs | null;
  /**
   * Bâtiments : niveau de détail, tuiles détaillées autour du point visé (`update`), et de
   * quoi construire au niveau complet les bâtiments d'un cadre (export, `exportCity.ts`).
   * `null` sans bâtiments (source absente ou en échec).
   */
  readonly details: CityDetails | null;
}

export type CityGroup = Group & { userData: CityUserData };

/** Une étape de construction : une couche. */
export interface CityStep {
  readonly layer: CityLayer;
  /** « relief », « bâtiments », « routes, eau et végétation ». */
  readonly label: string;
  run(): Object3D;
  /**
   * Même couche, construite en tranches (`buildCityAsync`) : rend la main par `pause`
   * entre deux tranches. Facultatif : sans elle, `run` d'un bloc.
   */
  runAsync?(hooks: { readonly pause: () => Promise<void>; readonly signal?: AbortSignal }): Promise<Object3D>;
}

/** Relief sur lequel tout est posé : le relief réel, ou un sol plat s'il manque. */
function reliefOf(zoneData: ZoneData, plan: CityPlan): Heightmap {
  return plan.terrain === 'relief' ? zoneData.terrain! : flatRelief(plan.bounds, plan.flatAltitude!);
}

/**
 * Surfaces d'eau sous lesquelles creuser le terrain : les plans d'eau de `waterPlanes`,
 * calculés avec les réglages du sol (`options.ground`), donc identiques à ceux de l'eau
 * dessinée. Sans OSM, ou si le calcul échoue (la couche du sol signalera l'erreur), le
 * terrain n'est pas creusé.
 */
export function terrainWater(zoneData: ZoneData, relief: Heightmap, options: CityOptions = {}): TerrainWaterSurface[] {
  if (!zoneData.osm) return [];
  try {
    return waterPlanes(zoneData.osm.water, relief, options.ground).map((p) => ({
      polygon: p.polygon,
      level: p.altitude,
    }));
  } catch (cause) {
    console.error('Construction de la ville : terrain non creusé sous l’eau.', cause);
    return [];
  }
}

/** Étapes de construction de la ville, selon les sources présentes (voir `planCity`). */
export function cityBuildSteps(
  zoneData: ZoneData,
  options: CityOptions = {},
  build: { readonly deferDetail?: boolean } = {},
): {
  plan: CityPlan;
  steps: CityStep[];
  walk(layers: readonly Object3D[]): WalkInputs | null;
  /** Bâtiments construits (après l'étape `batiments`), sinon `null`. */
  details(): CityDetails | null;
} {
  const plan = planCity(zoneData, { flatAltitude: options.flatAltitude });
  const flat = plan.terrain === 'plat';
  let relief: Heightmap | null = null;
  const getRelief = (): Heightmap => (relief ??= reliefOf(zoneData, plan));
  let water: TerrainWaterSurface[] | null = null;
  let details: CityDetails | null = null;
  const getWater = (): TerrainWaterSurface[] => (water ??= terrainWater(zoneData, getRelief(), options));

  const run: Record<CityLayer, () => Object3D> = {
    terrain: () =>
      buildTerrain(getRelief(), {
        bounds: plan.bounds,
        // Sol plat : un maillage régulier et lâche suffit, et l'eau (posée dessus) ne
        // peut pas être percée. Relief réel : terrain creusé sous l'eau.
        ...(flat ? { step: FLAT_RELIEF_STEP_M, refineLevels: 0 } : { water: getWater() }),
        ...options.terrain,
      }),
    // Sol plat : chaque bâtiment est posé dessus, même si son altitude IGN en diffère.
    batiments: () => {
      details = null;
      const built = createCityBuildings(buildingsInput());
      details = built;
      return built.group;
    },
    // Repère de la zone : reconnaître le Pont-Vieux d'Albi par sa position.
    sol: () => buildGround(zoneData.osm!, getRelief(), { geoFrame: zoneData.frame, ...options.ground }),
  };

  // Bâtiments en tranches (`buildCityAsync`) : la version de base, puis les tuiles de départ.
  const runAsync: Partial<Record<CityLayer, CityStep['runAsync']>> = {
    batiments: async ({ pause, signal }) => {
      details = null;
      const built = await createCityBuildingsAsync(buildingsInput(), { pause, signal });
      details = built;
      return built.group;
    },
  };

  function buildingsInput(): CityBuildingsInput {
    return {
      buildings: zoneData.buildings!.buildings,
      heightmap: getRelief(),
      options: {
        // Découpés net sur l'emprise de la zone, celle du terrain (`clipToZone: false` pour garder les bâtiments entiers).
        zoneBounds: plan.bounds,
        // Monuments connus remplacés par leur modèle détaillé (`monuments: false` pour les désactiver).
        models: options.monuments === false ? null : monumentModels({ frame: zoneData.frame, ...options.monuments }),
        ...(flat ? { groundTolerance: 0 } : {}),
        // Niveau de détail (bascule « Simple / Détaillé » de l'interface).
        ...(options.detail ? { detail: options.detail } : {}),
        // Rues OpenStreetMap (hors tunnels) : la porte d'un bâtiment détaillé va sur le mur qui regarde la plus proche.
        ...(zoneData.osm ? { streets: zoneData.osm.roads.filter((road) => !road.tunnel).map((road) => road.line) } : {}),
        ...options.buildings,
      },
      // Détail par proximité (mode Détaillé) : façades et petits volumes dans les tuiles proches du point visé.
      proximity: options.proximity === false || options.facadeFocus === null ? null : { ...PROXIMITY_SETTINGS, ...options.proximity },
      focus: options.facadeFocus === undefined ? { x: 0, y: 0 } : options.facadeFocus,
      palette: options.palette,
      // `buildCityAsync` construit les tuiles de départ en tranches, après cette étape.
      deferTiles: build.deferDetail === true,
    };
  }

  const steps = plan.layers.map(
    (layer): CityStep => ({ layer, label: CITY_LAYER_LABELS[layer], run: run[layer], ...(runAsync[layer] ? { runAsync: runAsync[layer] } : {}) }),
  );
  // Sol de la vue piéton : mêmes relief et plans d'eau que la ville dessinée.
  const walk = (layers: readonly Object3D[]): WalkInputs | null => {
    try {
      return cityWalkInputs(zoneData, plan, getRelief(), getWater(), layers);
    } catch (cause) {
      console.error('Construction de la ville : sol de la vue piéton indisponible.', cause);
      return null;
    }
  };
  return { plan, steps, walk, details: () => details };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Exécute une étape ; une erreur devient un échec de la couche, sans arrêter la ville. */
function runStep(step: CityStep): Object3D | CityFailure {
  try {
    return step.run();
  } catch (cause) {
    console.error(`Construction de la ville : échec de la couche « ${step.label} ».`, cause);
    return { layer: step.layer, message: errorMessage(cause), cause };
  }
}

/** Comme `runStep`, en tranches si l'étape le permet ; une annulation n'est pas un échec de la couche. */
async function runStepAsync(step: CityStep, pause: () => Promise<void>, signal?: AbortSignal): Promise<Object3D | CityFailure> {
  if (!step.runAsync) return runStep(step);
  try {
    return await step.runAsync({ pause, signal });
  } catch (cause) {
    if ((cause as { name?: unknown } | null)?.name === 'AbortError') throw cause;
    console.error(`Construction de la ville : échec de la couche « ${step.label} ».`, cause);
    return { layer: step.layer, message: errorMessage(cause), cause };
  }
}

function isFailure(value: Object3D | CityFailure): value is CityFailure {
  return !(value as Object3D).isObject3D;
}

/**
 * Réunit les couches construites dans le groupe « ville » : palette, ombres, comptes et
 * emprise dans `userData`.
 */
export function assembleCity(
  plan: CityPlan,
  layers: readonly (Object3D | CityFailure)[],
  options: Pick<CityOptions, 'palette'> = {},
  walk: ((layers: readonly Object3D[]) => WalkInputs | null) | null = null,
  details: CityDetails | null = null,
): CityGroup {
  const group = new Group() as CityGroup;
  group.name = CITY_NAME;
  const failures: CityFailure[] = [];
  for (const layer of layers) {
    if (isFailure(layer)) failures.push(layer);
    else group.add(layer);
  }
  applyPalette(group, options.palette);
  applyShadowFlags(group);
  group.updateMatrixWorld(true);
  const built = layers.filter((layer): layer is Object3D => !isFailure(layer));
  group.userData = {
    kind: CITY_NAME,
    plan,
    stats: cityStats(group),
    failures,
    extent: sceneExtent(group),
    walk: walk ? walk(built) : null,
    // Bâtiments en échec : pas de détails.
    details: details && built.includes(details.group) ? details : null,
  };
  return group;
}

/**
 * Construit la ville 3D d'une zone : un groupe « ville » avec le terrain, les bâtiments
 * et le sol OSM, aux couleurs de la palette.
 *
 * Tolère les échecs partiels : une source absente (voir `planCity`) ou une couche qui
 * lève une erreur ne fait que manquer ; sans relief, tout est posé sur un sol plat.
 */
export function buildCity(zoneData: ZoneData, options: CityOptions = {}): CityGroup {
  const { plan, steps, walk, details } = cityBuildSteps(zoneData, options);
  const layers = steps.map(runStep);
  return assembleCity(plan, layers, options, walk, details());
}

/** Crochets de `buildCityAsync`. */
export interface BuildCityHooks {
  /** Appelé avant chaque couche (`index` à partir de 0). */
  onStep?(step: CityStep, index: number, count: number): void;
  /**
   * Rend la main au navigateur avant chaque couche, pour qu'il affiche l'état et la
   * progression. Par défaut : une image (`requestAnimationFrame`), puis une tâche.
   */
  pause?(): Promise<void>;
  /** Annule la construction (la promesse est rompue par une `AbortError`). */
  signal?: AbortSignal;
}

/** Laisse le navigateur peindre une image avant de reprendre. */
export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    const later = (): void => void setTimeout(resolve, 0);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(later);
    else later();
  });
}

function abortError(): DOMException {
  return new DOMException('Construction de la ville annulée.', 'AbortError');
}

/**
 * Comme `buildCity`, couche par couche, en rendant la main au navigateur entre deux
 * couches : l'interface affiche « Construction de la ville… » sans se figer d'un bloc.
 * En cas d'annulation, ce qui a déjà été construit est libéré.
 */
export async function buildCityAsync(
  zoneData: ZoneData,
  options: CityOptions = {},
  hooks: BuildCityHooks = {},
): Promise<CityGroup> {
  const pause = hooks.pause ?? nextFrame;
  const { plan, steps, walk, details } = cityBuildSteps(zoneData, options, { deferDetail: true });
  const built: (Object3D | CityFailure)[] = [];
  const release = (): void => {
    for (const layer of built) if (!isFailure(layer)) disposeObject(layer);
  };
  for (const [index, step] of steps.entries()) {
    hooks.onStep?.(step, index, steps.length);
    await pause();
    if (hooks.signal?.aborted) {
      release();
      throw abortError();
    }
    try {
      built.push(await runStepAsync(step, pause, hooks.signal));
    } catch (cause) {
      release();
      throw cause;
    }
    // Tuiles détaillées de départ autour du point visé, en tranches (l'interface reste fluide).
    const layerDetails = step.layer === 'batiments' ? details() : null;
    if (layerDetails) {
      try {
        await layerDetails.update(layerDetails.focus(), {
          pause: async () => {
            await pause();
            // Construction annulée : les tuiles s'arrêtent là (tout est libéré plus bas).
            if (hooks.signal?.aborted) layerDetails.dispose();
          },
        });
      } catch (cause) {
        console.error('Construction de la ville : tuiles détaillées incomplètes.', cause);
      }
    }
  }
  if (hooks.signal?.aborted) {
    release();
    throw abortError();
  }
  return assembleCity(plan, built, options, walk, details());
}
