/**
 * Grandes zones : requête Overpass découpée en parties quand la zone entière est trop
 * lourde pour le serveur, puis réponses fusionnées en une seule.
 *
 * - Jusqu'à `OVERPASS_PART_MAX_SIDE_M` (3 km) de côté : une seule requête, comme avant.
 * - Au-delà : on essaie d'abord la zone entière (c'est le plus rapide : à Albi, 6 km ×
 *   6 km passent en une requête de 45 s environ, autant qu'une zone de 3 km). Si le
 *   serveur répond que la requête est trop lourde ou s'il met trop de temps
 *   (`OVERPASS_SPLIT_ON`), on découpe la zone en parties d'au plus 3 km de côté,
 *   demandées l'une après l'autre (jamais en parallèle), avec une courte pause entre
 *   deux parties. Une panne d'un autre genre (serveur surchargé, trop de demandes,
 *   réseau) n'entraîne pas de découpage : plus de requêtes n'y changeraient rien.
 * - Fusion (`mergeOverpassResponses`) : chaque objet n'est gardé qu'une fois (même type,
 *   même identifiant), avec ses étiquettes. Comme chaque partie renvoie la géométrie
 *   complète (`out body; >; out skel qt;`), un multipolygone qui touche une partie y
 *   arrive avec tous ses chemins : la relation du Tarn reste entière après fusion.
 */
import { zoneSize } from '../../geo/localFrame';
import type { GeoBBox } from '../../geo/types';
import { buildOverpassQuery, fetchOverpass, OsmError, type OsmErrorKind, type OverpassOptions } from './overpass';

/** Côté maximal d'une partie (m) ; une zone plus petite part en une seule requête. */
export const OVERPASS_PART_MAX_SIDE_M = 3_000;

/** Tolérance (m) : une zone affichée « 3 000 m » ne doit pas être découpée pour 3 cm. */
const SIDE_TOLERANCE_M = 0.5;

/** Erreurs de la zone entière qui déclenchent le découpage (requête trop lourde ou trop longue). */
export const OVERPASS_SPLIT_ON: ReadonlySet<OsmErrorKind> = new Set<OsmErrorKind>([
  'requete-trop-lourde',
  'delai-depasse',
]);

/** Pause entre deux parties (ms), pour ne pas enchaîner les requêtes sur le service gratuit. */
export const OVERPASS_PART_PAUSE_MS = 2_000;

export interface OverpassZoneOptions extends OverpassOptions {
  /** Côté maximal d'une partie (m). Défaut : `OVERPASS_PART_MAX_SIDE_M`. */
  partMaxSide?: number;
  /** Pause entre deux parties (ms). Défaut : `OVERPASS_PART_PAUSE_MS`. */
  pauseMs?: number;
  /**
   * Prévenu quand la zone est découpée : `(0, n)` au départ, puis après chaque partie
   * reçue. Jamais appelé quand la zone part en une seule requête.
   */
  onProgress?: (done: number, total: number) => void;
}

/**
 * Découpe une emprise en parties d'au plus `maxSide` mètres de côté (à quelques
 * décimètres près : les méridiens se rapprochent vers le nord), d'écarts en longitude et
 * en latitude égaux, du nord-ouest au sud-est (ligne par ligne). Les parties se touchent exactement (mêmes
 * bornes), sans trou ni recouvrement ; une emprise assez petite est rendue telle quelle.
 */
export function splitBBox(bbox: GeoBBox, maxSide: number = OVERPASS_PART_MAX_SIDE_M): GeoBBox[] {
  if (!(maxSide > 0) || !Number.isFinite(maxSide)) {
    throw new RangeError(`Côté de partie invalide : ${maxSide}.`);
  }
  const size = zoneSize(bbox);
  const columns = Math.max(1, Math.ceil((size.width - SIDE_TOLERANCE_M) / maxSide));
  const rows = Math.max(1, Math.ceil((size.height - SIDE_TOLERANCE_M) / maxSide));
  if (columns === 1 && rows === 1) return [{ ...bbox }];
  const lon = (i: number): number => (i === columns ? bbox.east : bbox.west + ((bbox.east - bbox.west) * i) / columns);
  const lat = (j: number): number => (j === rows ? bbox.south : bbox.north - ((bbox.north - bbox.south) * j) / rows);
  const parts: GeoBBox[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      parts.push({ west: lon(i), south: lat(j + 1), east: lon(i + 1), north: lat(j) });
    }
  }
  return parts;
}

type RawElement = Record<string, unknown> & { readonly type: string; readonly id: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasTags(element: Record<string, unknown>): boolean {
  return isRecord(element.tags) && Object.keys(element.tags).length > 0;
}

function memberCount(element: Record<string, unknown>): number {
  return Array.isArray(element.members) ? element.members.length : 0;
}

/**
 * Fusionne des réponses Overpass (`{ elements: [...] }`) en une seule : chaque objet
 * (nœud, chemin, relation) n'y figure qu'une fois, à la place de sa première apparition.
 * Entre deux copies d'un même objet, on garde celle qui a des étiquettes (`out body`
 * plutôt que `out skel`) et, pour une relation, celle qui a le plus de membres.
 * Lève une `OsmError` `reponse-invalide` si une réponse n'a pas de liste `elements`.
 */
export function mergeOverpassResponses(responses: readonly unknown[]): { elements: unknown[] } {
  const merged = new Map<string, RawElement>();
  for (const response of responses) {
    if (!isRecord(response) || !Array.isArray(response.elements)) {
      throw new OsmError('reponse-invalide', undefined, { cause: new Error('Réponse Overpass sans « elements ».') });
    }
    for (const element of response.elements as unknown[]) {
      if (!isRecord(element) || typeof element.type !== 'string' || typeof element.id !== 'number') {
        throw new OsmError('reponse-invalide', undefined, { cause: new Error('Élément Overpass sans type ni identifiant.') });
      }
      const key = `${element.type}/${element.id}`;
      const known = merged.get(key);
      if (known === undefined) {
        merged.set(key, element as RawElement);
        continue;
      }
      const better =
        (!hasTags(known) && hasTags(element)) ||
        (element.type === 'relation' && memberCount(element) > memberCount(known));
      if (better) merged.set(key, element as RawElement);
    }
  }
  return { elements: [...merged.values()] };
}

function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = (): void => {
      signal?.removeEventListener('abort', aborted);
      resolve();
    };
    const timer = setTimeout(done, ms);
    const aborted = (): void => {
      clearTimeout(timer);
      reject(new DOMException('Chargement OpenStreetMap annulé.', 'AbortError'));
    };
    if (signal?.aborted) {
      aborted();
      return;
    }
    signal?.addEventListener('abort', aborted, { once: true });
  });
}

/**
 * Réponse Overpass (brute) pour toute la zone : une requête, ou, pour une grande zone
 * trop lourde, ses parties fusionnées (voir l'en-tête du fichier). Lève une `OsmError`
 * (message en français) ou l'erreur d'annulation.
 */
export async function fetchOverpassZone(bbox: GeoBBox, options: OverpassZoneOptions = {}): Promise<unknown> {
  const { partMaxSide, pauseMs, onProgress, ...overpass } = options;
  const parts = splitBBox(bbox, partMaxSide ?? OVERPASS_PART_MAX_SIDE_M);
  if (parts.length === 1) {
    return fetchOverpass(buildOverpassQuery(bbox), overpass);
  }

  // 1. La zone entière, sans insister sur l'instance de secours si elle est trop lourde.
  let whole: OsmError;
  try {
    return await fetchOverpass(buildOverpassQuery(bbox), { ...overpass, giveUpOn: OVERPASS_SPLIT_ON });
  } catch (error) {
    if (!(error instanceof OsmError) || !OVERPASS_SPLIT_ON.has(error.kind)) throw error;
    whole = error;
  }

  // 2. Les parties, l'une après l'autre.
  const responses: unknown[] = [];
  onProgress?.(0, parts.length);
  for (const [index, part] of parts.entries()) {
    if (index > 0) await pause(pauseMs ?? OVERPASS_PART_PAUSE_MS, overpass.signal);
    try {
      responses.push(await fetchOverpass(buildOverpassQuery(part), overpass));
    } catch (error) {
      if (!(error instanceof OsmError)) throw error;
      throw new OsmError(error.kind, error.message, {
        cause: error,
        attempts: [...whole.attempts, ...error.attempts],
      });
    }
    onProgress?.(index + 1, parts.length);
  }
  return mergeOverpassResponses(responses);
}
