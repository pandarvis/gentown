/**
 * Recherche de communes françaises par leur nom.
 *
 * Source : API Découpage administratif (https://geo.api.gouv.fr), gratuite et sans clé.
 * Elle s'appuie sur le Code officiel géographique de l'INSEE (codes INSEE, codes postaux,
 * départements, populations) et sur les contours de l'IGN (Admin Express).
 *
 * Deux temps, pour rester léger pendant la frappe :
 * - `searchCommunes` renvoie les suggestions SANS contour (quelques ko par recherche,
 *   alors qu'un seul contour pèse souvent plus de 15 ko) ;
 * - `fetchCommune` / `completeCommune` récupèrent une commune choisie AVEC son contour.
 */

export const GEO_API_BASE_URL = 'https://geo.api.gouv.fr';

/** Nombre minimal de caractères (hors espaces autour) pour lancer une recherche. */
export const MIN_QUERY_LENGTH = 2;

/** Nombre de suggestions demandées au service. */
export const DEFAULT_LIMIT = 8;

/** Délai au-delà duquel on abandonne une requête, en millisecondes. */
export const DEFAULT_TIMEOUT_MS = 10_000;

/** Position WGS84 (EPSG:4326), en degrés décimaux. */
export interface PositionWgs84 {
  lon: number;
  lat: number;
}

/** Emprise rectangulaire WGS84 (EPSG:4326), en degrés décimaux. */
export interface EmpriseWgs84 {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

/** Contour GeoJSON (coordonnées [lon, lat] en WGS84). */
export type ContourGeoJson =
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] };

export interface Departement {
  /** Code du département : « 81 », « 2A », « 974 »… */
  code: string;
  /** Nom du département, quand le service le fournit : « Tarn ». */
  nom?: string;
}

/** Une commune française, telle que gentown l'utilise. */
export interface Commune {
  nom: string;
  /** Code officiel géographique INSEE (5 caractères) : « 81004 » pour Albi. */
  codeInsee: string;
  /** Codes postaux de la commune (souvent un seul, plusieurs pour les grandes villes). */
  codesPostaux: string[];
  departement: Departement;
  /** Centre de la commune (WGS84). */
  centre: PositionWgs84;
  /** Emprise de la commune (WGS84). */
  emprise: EmpriseWgs84;
  /** Contour officiel de la commune, absent des suggestions et quand le service ne le fournit pas. */
  contour?: ContourGeoJson;
  /** Population municipale, si connue. */
  population?: number;
}

export type CommuneErrorKind =
  | 'saisie-trop-courte'
  | 'reseau'
  | 'delai-depasse'
  | 'service-indisponible'
  | 'reponse-invalide'
  | 'commune-introuvable';

/**
 * Erreur de recherche de commune. Son `message` est rédigé en français, pour être
 * affiché tel quel à l'utilisatrice.
 */
export class CommuneSearchError extends Error {
  readonly kind: CommuneErrorKind;

  constructor(kind: CommuneErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CommuneSearchError';
    this.kind = kind;
  }
}

export const MESSAGES = {
  saisieTropCourte: `Tapez au moins ${MIN_QUERY_LENGTH} lettres du nom de la commune.`,
  reseau:
    "Impossible de joindre le service de recherche des communes. Vérifiez la connexion à Internet, puis réessayez.",
  delaiDepasse:
    'Le service de recherche des communes met trop de temps à répondre. Réessayez dans quelques instants.',
  serviceIndisponible:
    'Le service de recherche des communes ne répond pas correctement pour le moment. Réessayez dans quelques instants.',
  reponseInvalide:
    'Le service de recherche des communes a renvoyé une réponse incompréhensible. Réessayez plus tard.',
  communeIntrouvable: "Cette commune n'a pas été trouvée. Recherchez-la à nouveau par son nom.",
} as const;

/** Message à afficher quand aucune commune ne correspond à la saisie. */
export function aucuneCommuneMessage(query: string): string {
  return `Aucune commune ne correspond à « ${normalizeQuery(query)} ». Vérifiez l'orthographe.`;
}

export interface RequestOptions {
  /** Pour annuler la requête (par exemple quand la saisie change). */
  signal?: AbortSignal;
  /** `fetch` à utiliser ; celui du navigateur par défaut (remplacé dans les tests). */
  fetch?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface SearchOptions extends RequestOptions {
  limit?: number;
}

/** Nettoie une saisie : espaces superflus retirés. */
export function normalizeQuery(query: string): string {
  return query.trim().replace(/\s+/g, ' ');
}

/** Vrai si la saisie est assez longue pour lancer une recherche. */
export function isQueryLongEnough(query: string): boolean {
  return normalizeQuery(query).length >= MIN_QUERY_LENGTH;
}

const SUGGESTION_FIELDS = [
  'nom',
  'code',
  'codesPostaux',
  'codeDepartement',
  'departement',
  'centre',
  'bbox',
  'population',
];

const DETAIL_FIELDS = [...SUGGESTION_FIELDS, 'contour'];

/**
 * Cherche les communes dont le nom ressemble à la saisie, les plus peuplées d'abord.
 *
 * Renvoie une liste vide quand rien ne correspond. Lève une `CommuneSearchError` (saisie
 * trop courte, réseau, service en panne, réponse illisible) ou, si `signal` est annulé,
 * l'erreur d'annulation (voir `isAbortError`).
 */
export async function searchCommunes(
  query: string,
  options: SearchOptions = {},
): Promise<Commune[]> {
  const nom = normalizeQuery(query);
  if (nom.length < MIN_QUERY_LENGTH) {
    throw new CommuneSearchError('saisie-trop-courte', MESSAGES.saisieTropCourte);
  }

  const params = new URLSearchParams({
    nom,
    fields: SUGGESTION_FIELDS.join(','),
    boost: 'population',
    limit: String(options.limit ?? DEFAULT_LIMIT),
  });
  const url = `${options.baseUrl ?? GEO_API_BASE_URL}/communes?${params.toString()}`;

  const body = await getJson(url, options);
  if (body === NOT_FOUND) {
    return [];
  }
  if (!Array.isArray(body)) {
    throw new CommuneSearchError('reponse-invalide', MESSAGES.reponseInvalide);
  }
  return body.map(parseCommune).filter((commune): commune is Commune => commune !== null);
}

/** Récupère une commune par son code INSEE, avec son contour. */
export async function fetchCommune(codeInsee: string, options: RequestOptions = {}): Promise<Commune> {
  const params = new URLSearchParams({ fields: DETAIL_FIELDS.join(',') });
  const url = `${options.baseUrl ?? GEO_API_BASE_URL}/communes/${encodeURIComponent(codeInsee)}?${params.toString()}`;

  const body = await getJson(url, options);
  if (body === NOT_FOUND) {
    throw new CommuneSearchError('commune-introuvable', MESSAGES.communeIntrouvable);
  }
  const commune = parseCommune(body);
  if (!commune) {
    throw new CommuneSearchError('reponse-invalide', MESSAGES.reponseInvalide);
  }
  return commune;
}

/**
 * Complète une suggestion avec son contour. Si le contour ne peut pas être récupéré,
 * renvoie la suggestion telle quelle : elle reste utilisable (centre et emprise).
 * Seule une annulation via `signal` est propagée.
 */
export async function completeCommune(commune: Commune, options: RequestOptions = {}): Promise<Commune> {
  if (commune.contour) {
    return commune;
  }
  try {
    return await fetchCommune(commune.codeInsee, options);
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    console.warn(`Contour de ${commune.nom} indisponible :`, error);
    return commune;
  }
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
  return new DOMException('Recherche annulée.', 'AbortError');
}

const NOT_FOUND = Symbol('404');

/** GET JSON avec délai maximal ; traduit les pannes en `CommuneSearchError`. */
async function getJson(url: string, options: RequestOptions): Promise<unknown> {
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
      response = await fetchFn(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
    } catch (error) {
      throw translateFailure(error, outer, timedOut, MESSAGES.reseau, 'reseau');
    }

    if (response.status === 404) {
      return NOT_FOUND;
    }
    if (!response.ok) {
      throw new CommuneSearchError('service-indisponible', MESSAGES.serviceIndisponible, {
        cause: new Error(`HTTP ${response.status} pour ${url}`),
      });
    }

    try {
      return await response.json();
    } catch (error) {
      throw translateFailure(error, outer, timedOut, MESSAGES.reponseInvalide, 'reponse-invalide');
    }
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', forwardAbort);
  }
}

function translateFailure(
  error: unknown,
  outer: AbortSignal | undefined,
  timedOut: boolean,
  message: string,
  kind: CommuneErrorKind,
): Error {
  if (outer?.aborted) {
    return abortError();
  }
  if (timedOut) {
    return new CommuneSearchError('delai-depasse', MESSAGES.delaiDepasse, { cause: error });
  }
  return new CommuneSearchError(kind, message, { cause: error });
}

// --- Lecture des réponses du service -------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function parsePosition(value: unknown): PositionWgs84 | null {
  if (!Array.isArray(value) || value.length < 2) {
    return null;
  }
  const [lon, lat] = value as unknown[];
  return isFiniteNumber(lon) && isFiniteNumber(lat) ? { lon, lat } : null;
}

function parseCentre(value: unknown): PositionWgs84 | null {
  if (!isRecord(value) || value.type !== 'Point') {
    return null;
  }
  return parsePosition(value.coordinates);
}

function isRing(value: unknown): value is number[][] {
  return Array.isArray(value) && value.every((point) => parsePosition(point) !== null);
}

function isPolygonCoordinates(value: unknown): value is number[][][] {
  return Array.isArray(value) && value.length > 0 && value.every(isRing);
}

function parseContour(value: unknown): ContourGeoJson | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  if (value.type === 'Polygon' && isPolygonCoordinates(value.coordinates)) {
    return { type: 'Polygon', coordinates: value.coordinates };
  }
  if (
    value.type === 'MultiPolygon' &&
    Array.isArray(value.coordinates) &&
    value.coordinates.length > 0 &&
    value.coordinates.every(isPolygonCoordinates)
  ) {
    return { type: 'MultiPolygon', coordinates: value.coordinates as number[][][][] };
  }
  return undefined;
}

/** Emprise d'une géométrie GeoJSON Polygon ou MultiPolygon. */
export function empriseOf(geometry: ContourGeoJson): EmpriseWgs84 | null {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let emprise: EmpriseWgs84 | null = null;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (const point of ring) {
        const position = parsePosition(point);
        if (!position) continue;
        emprise = emprise
          ? {
              minLon: Math.min(emprise.minLon, position.lon),
              minLat: Math.min(emprise.minLat, position.lat),
              maxLon: Math.max(emprise.maxLon, position.lon),
              maxLat: Math.max(emprise.maxLat, position.lat),
            }
          : { minLon: position.lon, minLat: position.lat, maxLon: position.lon, maxLat: position.lat };
      }
    }
  }
  return emprise;
}

/**
 * Transforme une entrée brute du service en `Commune`. Renvoie `null` si l'entrée est
 * inutilisable (pas de nom, de code ou de position).
 */
export function parseCommune(raw: unknown): Commune | null {
  if (!isRecord(raw)) {
    return null;
  }
  const nom = asString(raw.nom);
  const codeInsee = asString(raw.code);
  if (!nom || !codeInsee) {
    return null;
  }

  const contour = parseContour(raw.contour);
  const bbox = parseContour(raw.bbox);
  let emprise = (bbox && empriseOf(bbox)) ?? (contour && empriseOf(contour)) ?? null;
  let centre = parseCentre(raw.centre);
  if (!centre && emprise) {
    centre = { lon: (emprise.minLon + emprise.maxLon) / 2, lat: (emprise.minLat + emprise.maxLat) / 2 };
  }
  if (!centre) {
    return null;
  }
  emprise ??= { minLon: centre.lon, minLat: centre.lat, maxLon: centre.lon, maxLat: centre.lat };

  const departementRaw = isRecord(raw.departement) ? raw.departement : undefined;
  const departementCode = asString(departementRaw?.code) ?? asString(raw.codeDepartement) ?? '';
  const departementNom = asString(departementRaw?.nom);
  const departement: Departement = departementNom
    ? { code: departementCode, nom: departementNom }
    : { code: departementCode };

  const codesPostaux = Array.isArray(raw.codesPostaux)
    ? raw.codesPostaux.filter((code): code is string => typeof code === 'string' && code.length > 0)
    : [];

  const commune: Commune = { nom, codeInsee, codesPostaux, departement, centre, emprise };
  if (contour) {
    commune.contour = contour;
  }
  if (isFiniteNumber(raw.population)) {
    commune.population = raw.population;
  }
  return commune;
}

// --- Présentation ---------------------------------------------------------------------

/** « Tarn (81) », ou « 81 » si le nom du département est inconnu. */
export function formatDepartement(departement: Departement): string {
  if (departement.nom && departement.code) {
    return `${departement.nom} (${departement.code})`;
  }
  return departement.nom ?? departement.code;
}

/** « 81000 » ; « 13001, 13002 +14 » pour les communes à nombreux codes postaux. */
export function formatCodesPostaux(codes: readonly string[], max = 2): string {
  if (codes.length <= max + 1) {
    return codes.join(', ');
  }
  return `${codes.slice(0, max).join(', ')} +${codes.length - max}`;
}

const populationFormat = new Intl.NumberFormat('fr-FR');

/** « 51 290 hab. » */
export function formatPopulation(population: number): string {
  return `${populationFormat.format(population)} hab.`;
}

/**
 * Détail affiché sous le nom d'une commune pour distinguer les homonymes :
 * « Tarn (81) · 81000 · 51 290 hab. »
 */
export function describeCommune(commune: Commune): string {
  const parts = [formatDepartement(commune.departement), formatCodesPostaux(commune.codesPostaux)];
  if (commune.population !== undefined && commune.population > 0) {
    parts.push(formatPopulation(commune.population));
  }
  return parts.filter((part) => part.length > 0).join(' · ');
}
