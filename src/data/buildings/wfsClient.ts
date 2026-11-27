/**
 * Client WFS de la Géoplateforme de l'IGN pour la couche des bâtiments de la BD TOPO.
 *
 * Service gratuit et sans clé : https://data.geopf.fr/wfs/ows (WFS 2.0.0, GeoServer).
 * - Couche `BDTOPO_V3:batiment`, géométrie `geometrie` (MultiPolygon 3D en Lambert-93).
 * - Réponse GeoJSON (`outputFormat=application/json`), coordonnées en EPSG:2154
 *   (`srsName`), emprise de recherche en EPSG:2154 (`bbox=minX,minY,maxX,maxY,EPSG:2154`).
 *   Le filtre `bbox` garde les objets qui touchent l'emprise, même en partie.
 * - Au plus 5 000 objets par requête (`CountDefault` des GetCapabilities) : on pagine avec
 *   `count` / `startIndex`, triés par `cleabs` (`sortBy`) pour que les pages ne se
 *   chevauchent pas. `numberMatched` donne le total dès la première page.
 * - `propertyName` limite les attributs à ceux qu'on utilise (réponse ~2 fois plus légère).
 * - CORS ouvert (`Access-Control-Allow-Origin: *`) : appelable depuis le navigateur.
 * - Débit limité par la Géoplateforme : une réponse 429 est retentée après une courte pause.
 *
 * Ordre de grandeur : centre d'Albi, 1 km × 1 km ≈ 2 600 bâtiments (une page, ~2 Mo) ;
 * 3 km × 3 km ≈ 17 000 bâtiments (4 pages) ; 6 km × 6 km ≈ 36 000 bâtiments (8 pages, 28 Mo, 8 s).
 */
import type { Lambert93BBox } from '../../geo/types';

export const WFS_URL = 'https://data.geopf.fr/wfs/ows';
export const BATIMENT_LAYER = 'BDTOPO_V3:batiment';

/** Attributs demandés au service (la géométrie `geometrie` comprise). */
export const BATIMENT_PROPERTIES: readonly string[] = [
  'cleabs',
  'nature',
  'usage_1',
  'usage_2',
  'construction_legere',
  'etat_de_l_objet',
  'nombre_d_etages',
  'hauteur',
  'altitude_minimale_sol',
  'altitude_maximale_sol',
  'altitude_minimale_toit',
  'altitude_maximale_toit',
  'geometrie',
];

/** Taille de page maximale acceptée par le service. */
export const MAX_PAGE_SIZE = 5000;

/** Délai maximal pour une page, en millisecondes. */
export const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Nombre maximal de bâtiments pour une zone. Une zone de 6 km × 6 km en compte 36 000 à Albi,
 * davantage dans une grande ville ; au-delà de cette limite, on refuse plutôt que
 * de bloquer le navigateur.
 */
export const DEFAULT_MAX_FEATURES = 60_000;

/** Nouveaux essais après une réponse 429 (trop de requêtes) ou 503 (service surchargé). */
export const MAX_RETRIES = 2;

/** Pause avant un nouvel essai, si le service n'indique pas `Retry-After` (ms). */
export const DEFAULT_RETRY_DELAY_MS = 1000;

export type BuildingsErrorKind =
  | 'reseau'
  | 'delai-depasse'
  | 'service-indisponible'
  | 'reponse-invalide'
  | 'trop-de-batiments';

export const MESSAGES = {
  reseau:
    "Impossible de joindre le service des bâtiments de l'IGN. Vérifiez la connexion à Internet, puis réessayez.",
  delaiDepasse:
    "Le service des bâtiments de l'IGN met trop de temps à répondre. Réessayez dans quelques instants.",
  serviceIndisponible:
    "Le service des bâtiments de l'IGN ne répond pas correctement pour le moment. Réessayez dans quelques instants.",
  reponseInvalide:
    "Le service des bâtiments de l'IGN a renvoyé une réponse incompréhensible. Réessayez plus tard.",
  tropDeBatiments: (count: number, max: number) =>
    `La zone contient trop de bâtiments (${count.toLocaleString('fr-FR')}, au plus ` +
    `${max.toLocaleString('fr-FR')}). Choisissez une zone plus petite.`,
} as const;

/**
 * Erreur de chargement des bâtiments. Son `message` est rédigé en français, pour être
 * affiché tel quel à l'utilisatrice ; le détail technique est dans `cause`.
 */
export class BuildingsError extends Error {
  readonly kind: BuildingsErrorKind;

  constructor(kind: BuildingsErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'BuildingsError';
    this.kind = kind;
  }
}

/** Avancement du chargement : objets reçus, et total annoncé par le service s'il est connu. */
export interface WfsProgress {
  readonly loaded: number;
  readonly total: number | null;
}

export interface WfsOptions {
  /** Pour annuler le chargement (zone changée, page fermée…). */
  signal?: AbortSignal;
  /** `fetch` à utiliser ; celui du navigateur par défaut (remplacé dans les tests). */
  fetch?: typeof fetch;
  /** Adresse du service ; par exemple un proxy local. */
  baseUrl?: string;
  /** Délai maximal par page (ms). */
  timeoutMs?: number;
  /** Objets par page, au plus `MAX_PAGE_SIZE`. */
  pageSize?: number;
  /** Nombre maximal d'objets pour la zone (`trop-de-batiments` au-delà). */
  maxFeatures?: number;
  /** Pause avant un nouvel essai après une réponse 429/503 (ms). */
  retryDelayMs?: number;
  /** Appelé après chaque page reçue. */
  onProgress?: (progress: WfsProgress) => void;
}

/** URL d'une page de la requête GetFeature sur `BDTOPO_V3:batiment`. */
export function buildGetFeatureUrl(
  bbox: Lambert93BBox,
  startIndex: number,
  count: number,
  baseUrl: string = WFS_URL,
): string {
  const params = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: BATIMENT_LAYER,
    OUTPUTFORMAT: 'application/json',
    SRSNAME: 'EPSG:2154',
    BBOX: [bbox.minX, bbox.minY, bbox.maxX, bbox.maxY].map(formatCoordinate).join(',') + ',EPSG:2154',
    PROPERTYNAME: BATIMENT_PROPERTIES.join(','),
    SORTBY: 'cleabs',
    COUNT: String(count),
    STARTINDEX: String(startIndex),
  });
  return `${baseUrl}?${params.toString()}`;
}

/** Coordonnée Lambert-93 au centimètre : l'URL reste courte et lisible. */
function formatCoordinate(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * Récupère tous les objets de la couche qui touchent l'emprise Lambert-93, page par page.
 * Renvoie les objets GeoJSON bruts (non vérifiés), sans doublon d'identifiant.
 *
 * Lève une `BuildingsError` (réseau, délai dépassé, service en panne, réponse illisible,
 * zone trop chargée) ou, si `signal` est annulé, l'erreur d'annulation (`AbortError`).
 */
export async function fetchBatimentFeatures(bbox: Lambert93BBox, options: WfsOptions = {}): Promise<unknown[]> {
  const pageSize = Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(options.pageSize ?? MAX_PAGE_SIZE)));
  const maxFeatures = options.maxFeatures ?? DEFAULT_MAX_FEATURES;
  const baseUrl = options.baseUrl ?? WFS_URL;

  const features: unknown[] = [];
  const seen = new Set<string>();
  let startIndex = 0;
  let total: number | null = null;

  for (;;) {
    const page = await fetchPage(buildGetFeatureUrl(bbox, startIndex, pageSize, baseUrl), options);
    total ??= page.numberMatched;
    if (total !== null && total > maxFeatures) {
      throw new BuildingsError('trop-de-batiments', MESSAGES.tropDeBatiments(total, maxFeatures));
    }

    for (const feature of page.features) {
      const key = featureKey(feature);
      if (key === null || !seen.has(key)) {
        if (key !== null) seen.add(key);
        features.push(feature);
      }
    }
    if (features.length > maxFeatures) {
      throw new BuildingsError('trop-de-batiments', MESSAGES.tropDeBatiments(features.length, maxFeatures));
    }
    options.onProgress?.({ loaded: features.length, total });

    startIndex += page.features.length;
    if (page.features.length === 0) break;
    // Total connu : on s'arrête quand tout est là. Sinon, une page incomplète est la dernière.
    if (total !== null ? startIndex >= total : page.features.length < pageSize) break;
  }
  return features;
}

function featureKey(feature: unknown): string | null {
  if (typeof feature !== 'object' || feature === null) return null;
  const { id, properties } = feature as { id?: unknown; properties?: { cleabs?: unknown } };
  const cleabs = properties?.cleabs;
  if (typeof cleabs === 'string') return cleabs;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : null;
}

interface WfsPage {
  readonly features: readonly unknown[];
  readonly numberMatched: number | null;
}

/** Une page GetFeature, avec nouveaux essais sur 429/503. */
async function fetchPage(url: string, options: WfsOptions): Promise<WfsPage> {
  for (let attempt = 0; ; attempt++) {
    const outcome = await fetchPageOnce(url, options);
    if (outcome.kind === 'page') {
      return outcome.page;
    }
    if (attempt >= MAX_RETRIES) {
      throw outcome.error;
    }
    await sleep(outcome.retryAfterMs ?? options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS, options.signal);
  }
}

type PageOutcome =
  | { kind: 'page'; page: WfsPage }
  | { kind: 'retry'; error: BuildingsError; retryAfterMs: number | null };

async function fetchPageOnce(url: string, options: WfsOptions): Promise<PageOutcome> {
  const fetchFn = options.fetch ?? globalThis.fetch.bind(globalThis);
  const outer = options.signal;
  if (outer?.aborted) {
    throw abortError();
  }

  const controller = new AbortController();
  const forwardAbort = (): void => controller.abort();
  outer?.addEventListener('abort', forwardAbort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetchFn(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    } catch (error) {
      throw translateFailure(error, outer, timedOut, 'reseau', MESSAGES.reseau);
    }

    if (response.status === 429 || response.status === 503) {
      return {
        kind: 'retry',
        error: new BuildingsError('service-indisponible', MESSAGES.serviceIndisponible, {
          cause: new Error(`HTTP ${response.status} pour ${url}`),
        }),
        retryAfterMs: parseRetryAfter(response.headers.get('Retry-After')),
      };
    }

    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      throw translateFailure(error, outer, timedOut, 'reseau', MESSAGES.reseau);
    }

    if (!response.ok) {
      const detail = exceptionText(text);
      throw new BuildingsError('service-indisponible', MESSAGES.serviceIndisponible, {
        cause: new Error(`HTTP ${response.status} pour ${url}${detail ? ` : ${detail}` : ''}`),
      });
    }
    return { kind: 'page', page: parsePage(text, url) };
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', forwardAbort);
  }
}

/** Lit une page GeoJSON. Un rapport d'exception XML servi en HTTP 200 est une erreur. */
function parsePage(text: string, url: string): WfsPage {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (error) {
    const detail = exceptionText(text);
    throw new BuildingsError('reponse-invalide', MESSAGES.reponseInvalide, {
      cause: detail ? new Error(`Exception WFS pour ${url} : ${detail}`) : error,
    });
  }
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { features?: unknown }).features)) {
    throw new BuildingsError('reponse-invalide', MESSAGES.reponseInvalide, {
      cause: new Error(`Pas de liste « features » dans la réponse de ${url}`),
    });
  }
  const { features, numberMatched, totalFeatures } = body as {
    features: unknown[];
    numberMatched?: unknown;
    totalFeatures?: unknown;
  };
  const matched = [numberMatched, totalFeatures].find(
    (value): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0,
  );
  return { features, numberMatched: matched ?? null };
}

/** Texte d'un rapport d'exception OGC (`<ows:ExceptionText>`), s'il y en a un. */
export function exceptionText(body: string): string | null {
  const match = /<(?:\w+:)?ExceptionText>([\s\S]*?)<\/(?:\w+:)?ExceptionText>/.exec(body);
  return match ? match[1]!.trim() : null;
}

/** `Retry-After` en secondes (seule forme utilisée par la Géoplateforme) → ms. */
function parseRetryAfter(value: string | null): number | null {
  if (value === null) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds, 30) * 1000 : null;
}

/** Vrai si l'erreur vient d'une annulation demandée (et non d'une panne). */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name: unknown }).name === 'AbortError'
  );
}

function abortError(): DOMException {
  return new DOMException('Chargement des bâtiments annulé.', 'AbortError');
}

function translateFailure(
  error: unknown,
  outer: AbortSignal | undefined,
  timedOut: boolean,
  kind: BuildingsErrorKind,
  message: string,
): Error {
  if (outer?.aborted) {
    return abortError();
  }
  if (timedOut) {
    return new BuildingsError('delai-depasse', MESSAGES.delaiDepasse, { cause: error });
  }
  return new BuildingsError(kind, message, { cause: error });
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
