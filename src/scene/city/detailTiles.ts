/**
 * Bâtiments de la ville et détail par proximité (mode Détaillé) : toute la zone est
 * construite en version légère (murs extrudés, toits détaillés), puis les tuiles proches du
 * point visé reçoivent leur version complète (façades, petits volumes), tuile par tuile,
 * en tranches de quelques millisecondes ; un bâtiment d'une tuile détaillée est masqué
 * dans la version légère (`setHiddenBuildings`), sans rien reconstruire. Voir « Détail par
 * proximité » dans `README.md`.
 *
 * Sans DOM ni WebGL : tourne dans Node (tests).
 */
import { Group, type BufferGeometry, type Material, type Mesh } from 'three';
import type { Building } from '../../data/buildings';
import type { Heightmap } from '../../data/terrain';
import type { LocalPoint } from '../../geo/types';
import {
  buildBuildings,
  createBuildingsBuilder,
  isBuildingMesh,
  resolveModels,
  type BuildBuildingsOptions,
  type BuildingDetail,
  type BuildingMesh,
  type BuildingModel,
  type BuildingsGroupUserData,
  type FacadeContext,
} from '../buildings';
import { emptyExtrasStats, type ExtrasStats } from '../buildings/extras';
import { emptyFacadeStats, type FacadeStats } from '../buildings/facadePlan';
import {
  buildingsByTile,
  detailTilesChange,
  PROXIMITY_SETTINGS,
  selectDetailTiles,
  sortByTile,
  tileDistance,
  type ProximitySettings,
  type TileKey,
} from '../buildings/proximity';
import { setHiddenBuildings } from '../buildings/visibility';
import { disposeObject } from '../dispose';
import { applyPalette, type Palette } from '../palette';
import { applyShadowFlags } from './stats';

/** Nom du groupe des tuiles détaillées, dans le groupe `buildings`. */
export const DETAIL_TILES_NAME = 'buildings-details';

/** Ce que reçoit `createCityBuildings`. */
export interface CityBuildingsInput {
  /** Tous les bâtiments de la zone. */
  readonly buildings: readonly Building[];
  readonly heightmap: Heightmap | null;
  /** Réglages de `buildBuildings` (niveau de détail, zone, modèles, rues…). */
  readonly options: BuildBuildingsOptions;
  /**
   * Détail par proximité (mode Détaillé seulement) : réglages, ou `null` pour tout
   * construire au niveau choisi d'un bloc (le rendu d'avant).
   */
  readonly proximity: ProximitySettings | null;
  /** Point visé de départ (repère local) : tuiles détaillées construites autour. */
  readonly focus: LocalPoint | null;
  /** Couleurs à la place de celles de `PALETTE` (tuiles construites après coup). */
  readonly palette?: Partial<Palette>;
  /**
   * `true` : les tuiles de départ ne sont pas construites ici, mais par un premier
   * `update(focus())` (découpé), comme le fait `buildCityAsync`.
   */
  readonly deferTiles?: boolean;
  /** Horloge (ms) pour découper le travail ; défaut `performance.now`. */
  readonly now?: () => number;
}

/** Crochets d'une mise à jour découpée. */
export interface DetailUpdateHooks {
  /** Rend la main (au navigateur) entre deux tranches. Défaut : une tâche (`setTimeout`). */
  readonly pause?: () => Promise<void>;
  /** Durée d'une tranche de travail (ms) avant de rendre la main. Défaut : `DETAIL_SLICE_MS`. */
  readonly budgetMs?: number;
}

/** Durée par défaut d'une tranche de travail (ms) : moins d'une image à 60 images/s. */
export const DETAIL_SLICE_MS = 8;

/** État du détail par proximité. */
export interface CityDetailsStats {
  /** Tuiles qui ont des bâtiments à détailler. */
  readonly tiles: number;
  /** Tuiles détaillées (version complète affichée). */
  readonly detailedTiles: number;
  /** Bâtiments affichés en version complète dans les tuiles détaillées. */
  readonly detailedBuildings: number;
  /** Triangles des tuiles détaillées. */
  readonly detailTriangles: number;
  /** Façades et petits volumes des tuiles détaillées (cumulés). */
  readonly facades: FacadeStats;
  readonly extras: ExtrasStats;
  /** Tuiles construites et retirées depuis la création. */
  readonly built: number;
  readonly removed: number;
  /** Durée (ms) de la construction de la dernière tuile (travail seul, sans les pauses). */
  readonly lastTileMs: number;
  /** Plus longue tranche de travail (ms) d'une mise à jour découpée sans rendre la main. */
  readonly longestSliceMs: number;
}

/**
 * Les bâtiments d'une ville : niveau de détail, tuiles détaillées, et de quoi construire
 * n'importe quels bâtiments au niveau complet (export du cadre, `exportCity.ts`).
 */
export interface CityDetails {
  /** Niveau de détail choisi pour la ville. */
  readonly level: BuildingDetail;
  /** Réglages du détail par proximité, `null` si tout est au niveau choisi. */
  readonly proximity: ProximitySettings | null;
  /** Le groupe `buildings` de la ville (version légère, et tuiles détaillées dans `DETAIL_TILES_NAME`). */
  readonly group: Group;
  /** Tous les bâtiments de la zone. */
  readonly buildings: readonly Building[];
  /** Tuiles détaillées. */
  detailedTiles(): ReadonlySet<TileKey>;
  /** Point visé de la dernière mise à jour (repère local). */
  focus(): LocalPoint | null;
  /** Vrai si le bâtiment est affiché au niveau `level` complet (tuile détaillée, monument, pas de proximité). */
  isComplete(buildingId: string): boolean;
  /** Vrai si le bâtiment est remplacé par un modèle détaillé ou absorbé par un modèle (jamais en tuile). */
  isModel(buildingId: string): boolean;
  /**
   * Met à jour les tuiles d'un coup autour du point visé (sans rendre la main) : tests,
   * construction de départ.
   */
  updateSync(focus: LocalPoint | null): void;
  /**
   * Met à jour les tuiles autour du point visé, découpé en tranches de `budgetMs`. Une
   * mise à jour déjà en cours reprend le nouveau point visé (une seule à la fois). Les
   * tuiles les plus proches sont construites d'abord ; une tuile est affichée (et masquée
   * dans la version légère) d'un bloc, quand elle est finie.
   */
  update(focus: LocalPoint | null, hooks?: DetailUpdateHooks): Promise<void>;
  /** Vrai pendant une mise à jour découpée. */
  busy(): boolean;
  /**
   * Construit des bâtiments au niveau `detail` complet (façades et petits volumes partout,
   * mêmes voisins et rues que la ville), sans toucher à la ville. Groupe nouveau, à libérer.
   */
  buildComplete(buildings: readonly Building[], detail: BuildingDetail): Group;
  /** Comme `buildComplete`, en tranches de `budgetMs`. */
  buildCompleteAsync(buildings: readonly Building[], detail: BuildingDetail, hooks?: DetailUpdateHooks & { readonly signal?: AbortSignal }): Promise<Group>;
  stats(): CityDetailsStats;
  /** Arrête toute mise à jour (la ville est retirée) ; les tuiles restent dans le groupe, libérées avec lui. */
  dispose(): void;
}

function defaultPause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function abortError(): DOMException {
  return new DOMException('Construction annulée.', 'AbortError');
}

function addStats<T extends object>(into: T, from: T): void {
  for (const [key, value] of Object.entries(from)) {
    const target = into as Record<string, unknown>;
    if (typeof value === 'number') target[key] = ((target[key] as number) ?? 0) + value;
    else if (value && typeof value === 'object') addStats(target[key] as object, value as object);
  }
}

function buildingMeshesOf(group: Group): BuildingMesh[] {
  return group.children.filter((c): c is BuildingMesh => isBuildingMesh(c));
}

/**
 * Construit les bâtiments de la ville. Mode Simple, ou sans proximité : un seul bloc au
 * niveau choisi (`buildBuildings`). Mode Détaillé avec proximité : version légère de
 * toute la zone (bâtiments triés par tuile), puis tuiles détaillées autour de `focus`.
 */
export function createCityBuildings(input: CityBuildingsInput): CityDetails {
  const prepared = prepareCityBuildings(input);
  return prepared.assemble(buildBuildings(prepared.baseList, input.heightmap, prepared.baseOptions));
}

/**
 * Comme `createCityBuildings`, la version de base (légère, ou toute la ville au niveau
 * choisi) construite en tranches de `budgetMs` : l'interface reste fluide même sur une
 * zone de 6 km. Les tuiles de départ restent à construire (`update(focus())`).
 */
export async function createCityBuildingsAsync(
  input: CityBuildingsInput,
  hooks: DetailUpdateHooks & { readonly signal?: AbortSignal } = {},
): Promise<CityDetails> {
  const prepared = prepareCityBuildings({ ...input, deferTiles: true });
  const now = input.now ?? (() => performance.now());
  const pause = hooks.pause ?? defaultPause;
  const budget = hooks.budgetMs ?? DETAIL_SLICE_MS;
  const builder = createBuildingsBuilder(prepared.baseList, input.heightmap, prepared.baseOptions);
  let sliceStart = now();
  for (const building of prepared.baseList) {
    builder.add(building);
    if (now() - sliceStart >= budget) {
      await pause();
      if (hooks.signal?.aborted) throw abortError();
      sliceStart = now();
    }
  }
  return prepared.assemble(builder.finish());
}

/** Ce qu'il faut construire en version de base, et l'assemblage des détails autour. */
interface PreparedCityBuildings {
  /** Bâtiments de la version de base, dans l'ordre de construction (triés par tuile avec la proximité). */
  readonly baseList: readonly Building[];
  readonly baseOptions: BuildBuildingsOptions;
  /** Détails de la ville autour de la version de base construite. */
  assemble(base: Group): CityDetails;
}

function prepareCityBuildings(input: CityBuildingsInput): PreparedCityBuildings {
  const { buildings, heightmap, options } = input;
  const level: BuildingDetail = options.detail ?? 'simple';
  const now = input.now ?? (() => performance.now());
  // Pas de proximité en Simple, ni si les façades sont coupées (`facades: false`), ni avec un toit imposé.
  const proximity = level === 'detaille' && options.facades !== false && !options.roof ? input.proximity : null;
  const zone = options.clipToZone === false ? null : (options.zoneBounds ?? null);
  const context: FacadeContext = { buildings, streets: options.streets ?? null, zone, focus: null };
  const resolved = resolveModels(buildings, options.models ?? null, zone);
  const isModel = (id: string): boolean => resolved.models.has(id) || resolved.absorbed.has(id);
  // Modèles résolus une fois : les constructions suivantes les relisent.
  const models = (): ReadonlyMap<string, BuildingModel> => resolved.models;
  const completeOptions = (detail: BuildingDetail): BuildBuildingsOptions => ({
    ...options,
    detail,
    facadeFocus: null,
    facadeContext: context,
  });

  /** Couleurs et ombres d'un groupe de bâtiments construit après la ville. */
  const dress = (built: Group): Group => {
    applyPalette(built, input.palette);
    applyShadowFlags(built);
    built.updateMatrixWorld(true);
    return built;
  };

  const buildComplete = (list: readonly Building[], detail: BuildingDetail): Group =>
    dress(
      buildBuildings(
        list.filter((b) => !isModel(b.id)),
        heightmap,
        completeOptions(detail),
      ),
    );

  const buildCompleteAsync = async (
    list: readonly Building[],
    detail: BuildingDetail,
    hooks: DetailUpdateHooks & { readonly signal?: AbortSignal } = {},
  ): Promise<Group> => {
    const pause = hooks.pause ?? defaultPause;
    const budget = hooks.budgetMs ?? DETAIL_SLICE_MS;
    const kept = list.filter((b) => !isModel(b.id));
    const builder = createBuildingsBuilder(kept, heightmap, completeOptions(detail));
    let sliceStart = now();
    for (const building of kept) {
      builder.add(building);
      if (now() - sliceStart >= budget) {
        await pause();
        if (hooks.signal?.aborted) throw abortError();
        sliceStart = now();
      }
    }
    return dress(builder.finish());
  };


  let disposed = false;
  const facades = emptyFacadeStats();
  const extras = emptyExtrasStats();
  let built = 0;
  let removed = 0;
  let lastTileMs = 0;
  let longestSliceMs = 0;

  const size = proximity?.tileSizeM ?? 1;
  // Avec la proximité, version légère : murs extrudés et toits détaillés, bâtiments triés
  // par tuile (triangles d'une tuile contigus). Sinon toute la ville au niveau choisi, d'un
  // bloc (le rendu d'avant ; `facadeFocus` reste possible).
  const baseList = proximity ? sortByTile(buildings, size) : buildings;
  const baseOptions: BuildBuildingsOptions = proximity
    ? { ...options, models: options.models ? models : null, facades: false, facadeFocus: null, facadeContext: context }
    : { ...options, models: options.models ? models : null };
  return { baseList, baseOptions, assemble };

  function assemble(group: Group): CityDetails {
    if (!proximity) {
      const details: CityDetails = {
        level,
        proximity: null,
        group,
        buildings,
        detailedTiles: () => new Set(),
        focus: () => null,
        isComplete: () => !options.facadeFocus || level === 'simple',
        isModel,
        updateSync: () => {},
        update: () => Promise.resolve(),
        busy: () => false,
        buildComplete: (list, detail) => buildComplete(list, detail),
        buildCompleteAsync: (list, detail, hooks) => buildCompleteAsync(list, detail, hooks),
        stats: () => ({ tiles: 0, detailedTiles: 0, detailedBuildings: 0, detailTriangles: 0, facades, extras, built, removed, lastTileMs, longestSliceMs }),
        dispose: () => {
          disposed = true;
        },
      };
      return details;
    }

    const baseMeshes = buildingMeshesOf(group);
    const tilesGroup = new Group();
    tilesGroup.name = DETAIL_TILES_NAME;
    group.add(tilesGroup);

    const tileBuildings = buildingsByTile(
      baseList.filter((b) => !isModel(b.id)),
      size,
    );
    const tileOf = new Map<string, TileKey>();
    for (const [key, list] of tileBuildings) for (const b of list) tileOf.set(b.id, key);
    const detailed = new Map<TileKey, Group>();
    let focus: LocalPoint | null = input.focus;

    // Numéro de tuile de chaque bâtiment de chaque mesh léger (-1 : jamais en tuile, monuments),
    // et tuiles détaillées par numéro : masquer revient à lire deux tableaux par bâtiment.
    const tileNumbers = new Map<TileKey, number>([...tileBuildings.keys()].map((key, i) => [key, i]));
    const shownDetailed = new Uint8Array(tileNumbers.size);
    const meshTiles = baseMeshes.map((mesh) => Int32Array.from(mesh.userData.buildingIds, (id) => tileNumbers.get(tileOf.get(id) ?? '') ?? -1));
    const applyHidden = (): void => {
      shownDetailed.fill(0);
      for (const key of detailed.keys()) shownDetailed[tileNumbers.get(key)!] = 1;
      baseMeshes.forEach((mesh, m) => {
        const tiles = meshTiles[m]!;
        setHiddenBuildings(mesh as Mesh<BufferGeometry, Material | Material[]> & { userData: BuildingMesh['userData'] }, (_id, i) => {
          const tile = tiles[i]!;
          return tile >= 0 && shownDetailed[tile] === 1;
        });
      });
    };
    applyHidden();

    const attach = (key: TileKey, tile: Group, ms: number): void => {
      tile.name = `buildings-tile-${key}`;
      dress(tile);
      const stats = (tile.userData as BuildingsGroupUserData).stats;
      if (stats.facades) addStats(facades, stats.facades);
      if (stats.extras) addStats(extras, stats.extras);
      tile.userData = { ...tile.userData, tile: key };
      tilesGroup.add(tile);
      detailed.set(key, tile);
      built++;
      lastTileMs = ms;
    };

    const detach = (key: TileKey): void => {
      const tile = detailed.get(key);
      if (!tile) return;
      detailed.delete(key);
      const stats = (tile.userData as BuildingsGroupUserData).stats;
      if (stats.facades) addStats(facades, negate(stats.facades));
      if (stats.extras) addStats(extras, negate(stats.extras));
      disposeObject(tile);
      removed++;
    };

    const target = (at: LocalPoint | null): Set<TileKey> => selectDetailTiles(tileBuildings.keys(), at, proximity, new Set(detailed.keys()));

    const updateSync = (at: LocalPoint | null): void => {
      if (disposed) return;
      focus = at;
      const change = detailTilesChange(new Set(detailed.keys()), target(at), at, size);
      for (const key of change.remove) detach(key);
      for (const key of change.add) {
        const t0 = now();
        const tile = buildBuildings(tileBuildings.get(key)!, heightmap, completeOptions('detaille'));
        attach(key, tile, now() - t0);
      }
      if (change.add.length > 0 || change.remove.length > 0) applyHidden();
    };

    let running: Promise<void> | null = null;
    let wanted: LocalPoint | null = focus;
    let wantedHooks: DetailUpdateHooks = {};

    const stillWanted = (key: TileKey): boolean => !wanted || tileDistance(key, wanted, size) <= proximity.radiusM + proximity.hysteresisM;

    const loop = async (): Promise<void> => {
      // Début de la tranche en cours (travail sans rendre la main).
      let sliceStart = now();
      const yieldNow = async (pause: () => Promise<void>): Promise<void> => {
        longestSliceMs = Math.max(longestSliceMs, now() - sliceStart);
        await pause();
        sliceStart = now();
      };
      for (;;) {
        if (disposed) return;
        const pause = wantedHooks.pause ?? defaultPause;
        const budget = wantedHooks.budgetMs ?? DETAIL_SLICE_MS;
        const at = wanted;
        focus = at;
        const change = detailTilesChange(new Set(detailed.keys()), target(at), at, size);
        for (const key of change.remove) detach(key);
        if (change.remove.length > 0) applyHidden();
        const key = change.add[0];
        if (key === undefined) {
          longestSliceMs = Math.max(longestSliceMs, now() - sliceStart);
          return;
        }
        // Une tuile, en tranches ; abandonnée si le point visé s'en est éloigné entre-temps.
        const list = tileBuildings.get(key)!;
        const builder = createBuildingsBuilder(list, heightmap, completeOptions('detaille'));
        let work = 0;
        let abandoned = false;
        for (const building of list) {
          builder.add(building);
          if (now() - sliceStart >= budget) {
            work += now() - sliceStart;
            await yieldNow(pause);
            if (disposed) return;
            if (!stillWanted(key)) {
              abandoned = true;
              break;
            }
          }
        }
        if (abandoned) continue;
        const tile = builder.finish();
        attach(key, tile, work + (now() - sliceStart));
        applyHidden();
        await yieldNow(pause);
      }
    };

    if (!input.deferTiles) updateSync(input.focus);

    return {
      level,
      proximity,
      group,
      buildings,
      detailedTiles: () => new Set(detailed.keys()),
      focus: () => focus,
      isComplete: (id) => isModel(id) || detailed.has(tileOf.get(id) ?? ''),
      isModel,
      updateSync,
      update(at, hooks = {}) {
        wanted = at;
        wantedHooks = hooks;
        if (running) return running;
        running = loop().finally(() => {
          running = null;
        });
        return running;
      },
      busy: () => running !== null,
      buildComplete,
      buildCompleteAsync,
      stats() {
        let detailTriangles = 0;
        let detailedBuildings = 0;
        for (const tile of detailed.values()) {
          const stats = (tile.userData as BuildingsGroupUserData).stats;
          detailTriangles += stats.triangles;
          detailedBuildings += stats.built;
        }
        return {
          tiles: tileBuildings.size,
          detailedTiles: detailed.size,
          detailedBuildings,
          detailTriangles,
          facades,
          extras,
          built,
          removed,
          lastTileMs,
          longestSliceMs,
        };
      },
      dispose() {
        disposed = true;
      },
    };
  }
}

/** Copie des comptes, en négatif (retrait d'une tuile). */
function negate<T extends object>(stats: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(stats)) {
    if (typeof value === 'number') out[key] = -value;
    else if (value && typeof value === 'object') out[key] = negate(value as object);
    else out[key] = value;
  }
  return out as T;
}

export { PROXIMITY_SETTINGS };
