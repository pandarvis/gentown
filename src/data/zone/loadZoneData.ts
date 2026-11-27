/**
 * Chargement d'une zone : bâtiments (IGN BD TOPO), routes/eau/végétation
 * (OpenStreetMap) et relief (IGN RGE ALTI), en parallèle, avec cache local.
 */
import { createLocalFrame, type LocalFrame } from '../../geo/localFrame';
import type { GeoBBox } from '../../geo/types';
import { BuildingsError, loadBuildings } from '../buildings';
import { loadOsmData, OsmError } from '../osm';
import { fetchHeightmap, TerrainError } from '../terrain';
import { assembleZoneData, zoneDataValues } from './assemble';
import { normalizeZone, type ZoneCache } from './cache';
import {
  ZONE_SOURCES,
  type SourceInfo,
  type SourceProgress,
  type ZoneData,
  type ZoneLoadProgress,
  type ZoneSource,
  type ZoneSourceError,
  type ZoneSourceValues,
} from './types';

/** Contexte donné au chargeur d'une source. */
export interface SourceLoadContext {
  /** Repère local commun aux trois sources. */
  readonly frame: LocalFrame;
  readonly signal: AbortSignal;
  /**
   * Avancement : objets reçus et total annoncé (bâtiments), tuiles reçues et
   * nombre de tuiles (relief), ou parties reçues et nombre de parties (OpenStreetMap,
   * grande zone découpée).
   */
  readonly onProgress: (loaded: number, total: number | null) => void;
}

export type SourceLoader<S extends ZoneSource> = (zone: GeoBBox, context: SourceLoadContext) => Promise<ZoneSourceValues[S]>;

export type ZoneLoaders = { readonly [S in ZoneSource]: SourceLoader<S> };

/** Chargeurs réels, branchés sur les services IGN et Overpass. */
export const DEFAULT_ZONE_LOADERS: ZoneLoaders = {
  batiments: (zone, { frame, signal, onProgress }) =>
    loadBuildings(zone, { frame, signal, onProgress: ({ loaded, total }) => onProgress(loaded, total) }),
  osm: (zone, { frame, signal, onProgress }) => loadOsmData(zone, { frame, signal, onProgress }),
  relief: (zone, { signal, onProgress }) => fetchHeightmap(zone, { signal, onProgress }),
};

export interface LoadZoneOptions {
  /** Annule tout le chargement (nouvelle zone, nouvelle commune…). */
  readonly signal?: AbortSignal;
  /** Cache local ; sans cache, tout vient des services. */
  readonly cache?: ZoneCache | null;
  /** Vrai : ignore le cache en lecture (« Recharger les données ») ; il est mis à jour ensuite. */
  readonly refresh?: boolean;
  /**
   * Sources à charger ; toutes par défaut. Les autres sont reprises de `previous`
   * (pour relancer une seule source en échec).
   */
  readonly sources?: readonly ZoneSource[];
  /** Résultat précédent pour la même zone, dont on garde les sources non rechargées. */
  readonly previous?: ZoneData | null;
  /** Prévenu à chaque changement d'avancement (nouvel objet à chaque fois). */
  readonly onProgress?: (progress: ZoneLoadProgress) => void;
  /** Chargeurs à utiliser (remplacés dans les tests). */
  readonly loaders?: Partial<ZoneLoaders>;
  /** Horloge (ms), remplacée dans les tests. */
  readonly now?: () => number;
}

/** Messages de repli quand une erreur n'a pas de message prêt à afficher. */
export const UNEXPECTED_ERROR_MESSAGES: Readonly<Record<ZoneSource, string>> = {
  batiments: 'Le chargement des bâtiments a échoué à cause d’une erreur inattendue. Réessayez.',
  osm: 'Le chargement des routes, de l’eau et de la végétation a échoué à cause d’une erreur inattendue. Réessayez.',
  relief: 'Le chargement du relief a échoué à cause d’une erreur inattendue. Réessayez.',
};

/** Vrai si l'erreur vient d'une annulation demandée (et non d'une panne). */
export function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

function abortError(): DOMException {
  return new DOMException('Chargement de la zone annulé.', 'AbortError');
}

/** Traduit une erreur de chargeur en erreur affichable, en français. */
export function toSourceError(source: ZoneSource, error: unknown): ZoneSourceError {
  if (error instanceof BuildingsError || error instanceof OsmError || error instanceof TerrainError) {
    return { message: error.message, kind: error.kind, cause: error };
  }
  // Zone invalide ou hors de France : `createLocalFrame` lève une `RangeError` en français.
  if (error instanceof RangeError) {
    return { message: error.message, kind: 'zone-invalide', cause: error };
  }
  return { message: UNEXPECTED_ERROR_MESSAGES[source], cause: error };
}

/** Avancement de départ : sources à charger « en attente », les autres d'après `previous`. */
export function initialProgress(sources: readonly ZoneSource[] = ZONE_SOURCES, previous: ZoneData | null = null): ZoneLoadProgress {
  const values = previous ? zoneDataValues(previous) : {};
  const entry = (source: ZoneSource): SourceProgress => {
    if (sources.includes(source) || !previous) return { status: 'en-attente' };
    const error = previous.errors[source];
    if (error) return { status: 'erreur', error };
    if (values[source] === undefined) return { status: 'en-attente' };
    return { status: 'termine', count: countOf(source, values), fromCache: previous.sources[source]?.fromCache ?? false };
  };
  return { batiments: entry('batiments'), osm: entry('osm'), relief: entry('relief') };
}

/** Nombre d'objets d'une source chargée (affiché dans la progression). */
export function countOf(source: ZoneSource, values: Partial<ZoneSourceValues>): number | undefined {
  switch (source) {
    case 'batiments':
      return values.batiments?.buildings.length;
    case 'osm': {
      const osm = values.osm;
      return osm ? osm.roads.length + osm.water.length + osm.vegetation.length : undefined;
    }
    case 'relief': {
      const relief = values.relief;
      return relief ? relief.columns * relief.rows : undefined;
    }
  }
}

/**
 * Charge les trois sources d'une zone en parallèle, avec un seul `signal`, et renvoie
 * un `ZoneData` unique.
 *
 * - Chaque source est d'abord cherchée dans le cache (sauf `refresh`), puis demandée à
 *   son service ; le résultat est alors mis en cache.
 * - Échec partiel : une source en échec vaut `null`, son erreur (message en français)
 *   est dans `errors` ; la promesse est tenue quand même. On relance une seule source
 *   avec `retryZoneSource`.
 * - Annulation : la promesse est rompue avec une `AbortError` (voir `isAbortError`),
 *   sans attendre les chargeurs.
 *
 * L'emprise est d'abord arrondie (`normalizeZone`). Lève une `RangeError` si elle est
 * invalide ou hors de France métropolitaine.
 */
export async function loadZoneData(zone: GeoBBox, options: LoadZoneOptions = {}): Promise<ZoneData> {
  const signal = options.signal ?? new AbortController().signal;
  if (signal.aborted) throw abortError();
  const now = options.now ?? Date.now;
  const loaders: ZoneLoaders = { ...DEFAULT_ZONE_LOADERS, ...options.loaders };
  const cache = options.cache ?? null;
  const previous = options.previous ?? null;
  const wanted = options.sources ?? ZONE_SOURCES;

  const normalized = previous ? previous.zone : normalizeZone(zone);
  const frame = previous ? previous.frame : createLocalFrame(normalized);

  // Résultats : on part de `previous` pour les sources qui ne sont pas rechargées.
  const values: { -readonly [S in ZoneSource]?: ZoneSourceValues[S] } = {};
  const sources: Partial<Record<ZoneSource, SourceInfo>> = {};
  const errors: Partial<Record<ZoneSource, ZoneSourceError>> = {};
  if (previous) {
    const previousValues = zoneDataValues(previous);
    for (const source of ZONE_SOURCES) {
      if (wanted.includes(source)) continue;
      if (previousValues[source] !== undefined) setValue(values, source, previousValues[source]);
      const info = previous.sources[source];
      if (info) sources[source] = info;
      const error = previous.errors[source];
      if (error) errors[source] = error;
    }
  }

  let progress = initialProgress(wanted, previous);
  const update = (source: ZoneSource, next: SourceProgress): void => {
    if (signal.aborted) return;
    progress = { ...progress, [source]: next };
    options.onProgress?.(progress);
  };
  options.onProgress?.(progress);

  const loadOne = async <S extends ZoneSource>(source: S): Promise<void> => {
    update(source, { status: 'en-cours' });
    try {
      if (cache && !options.refresh) {
        const cached = await cache.read(source, normalized, frame);
        if (signal.aborted) return;
        if (cached) {
          setValue(values, source, cached.value);
          sources[source] = { fromCache: true, fetchedAt: cached.storedAt };
          update(source, { status: 'termine', count: countOf(source, values), fromCache: true });
          return;
        }
      }
      const value = await loaders[source](normalized, {
        frame,
        signal,
        onProgress: (loaded, total) => {
          if (source === 'relief' || source === 'osm') update(source, { status: 'en-cours', done: loaded, total });
          else update(source, { status: 'en-cours', count: loaded, total });
        },
      });
      if (signal.aborted) return;
      setValue(values, source, value);
      sources[source] = { fromCache: false, fetchedAt: new Date(now()) };
      update(source, { status: 'termine', count: countOf(source, values), fromCache: false });
      // Une panne du cache ne fait pas échouer une source déjà chargée.
      await cache?.write(source, normalized, value).catch((error: unknown) => console.warn('Cache local des zones :', error));
    } catch (error) {
      if (signal.aborted) return;
      const sourceError = toSourceError(source, error);
      if (sourceError.kind === undefined) console.error(`Chargement de la source « ${source} » :`, error);
      errors[source] = sourceError;
      update(source, { status: 'erreur', error: sourceError });
    }
  };

  // Les chargeurs ne respectent pas tous le signal à la milliseconde : on n'attend pas
  // leur fin pour rendre la main après une annulation.
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    await Promise.race([Promise.all(wanted.map((source) => loadOne(source))), aborted]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
  if (signal.aborted) throw abortError();

  return assembleZoneData({ zone: normalized, frame, values, sources, errors, loadedAt: new Date(now()) });
}

/**
 * Relance une seule source d'un `ZoneData` (après un échec, par exemple) et renvoie un
 * nouveau `ZoneData` ; les autres sources sont reprises telles quelles.
 */
export function retryZoneSource(
  data: ZoneData,
  source: ZoneSource,
  options: Omit<LoadZoneOptions, 'sources' | 'previous'> = {},
): Promise<ZoneData> {
  return loadZoneData(data.zone, { ...options, sources: [source], previous: data });
}

function setValue<S extends ZoneSource>(
  values: { -readonly [K in ZoneSource]?: ZoneSourceValues[K] },
  source: S,
  value: ZoneSourceValues[S] | undefined,
): void {
  (values as Record<ZoneSource, unknown>)[source] = value;
}
