/**
 * Client Overpass API : une requête `[out:json]` (une grande zone dont la requête est
 * trop lourde est découpée en parties, voir `split.ts`).
 *
 * Overpass est le service public de lecture d'OpenStreetMap, gratuit et sans clé.
 * Politique d'usage (https://dev.overpass-api.de/overpass-doc/en/preface/commons.html) :
 * - une requête à la fois, pas de relance en boucle : en cas d'échec, on essaie une seule
 *   fois l'instance de secours, puis on rend la main avec un message clair ;
 * - un délai serveur raisonnable (`[timeout:…]`) et une emprise limitée (voir
 *   `ZONE_LIMITS` ; au-delà de 3 km de côté, une requête trop lourde est découpée en
 *   parties demandées l'une après l'autre, voir `split.ts`) ;
 * - requête POST en `application/x-www-form-urlencoded`, sans en-tête personnalisé :
 *   c'est une requête « simple » au sens CORS, sans pré-vol ; les deux instances
 *   par défaut répondent `Access-Control-Allow-Origin: *`.
 */
import type { GeoBBox } from '../../geo/types';
import { assertValidBBox } from '../../geo/localFrame';

/** Instance principale, maintenue par l'auteur d'Overpass (FOSSGIS). */
export const OVERPASS_PRIMARY_URL = 'https://overpass-api.de/api/interpreter';

/**
 * Instance de secours, interrogée une seule fois quand la principale échoue.
 * Instance publique VK Maps, listée sur le wiki OSM, à jour et ouverte au CORS.
 * Autre choix possible : `https://overpass.kumi.systems/api/interpreter`.
 */
export const OVERPASS_FALLBACK_URL = 'https://maps.mail.ru/osm/tools/overpass/api/interpreter';

/** Instances essayées dans l'ordre (au plus une tentative chacune). */
export const DEFAULT_OVERPASS_ENDPOINTS: readonly string[] = [OVERPASS_PRIMARY_URL, OVERPASS_FALLBACK_URL];

/** Délai demandé au serveur (`[timeout:…]`), en secondes. Une zone de 1 km² prend 5 à 40 s. */
export const OVERPASS_SERVER_TIMEOUT_S = 90;

/** Délai côté navigateur, en millisecondes : un peu plus que le délai serveur. */
export const DEFAULT_OVERPASS_TIMEOUT_MS = (OVERPASS_SERVER_TIMEOUT_S + 30) * 1000;

/**
 * Requête Overpass des routes, de l'eau et de la végétation d'une zone.
 *
 * `out body` renvoie les objets trouvés avec leurs étiquettes ; `>` ajoute tous les
 * chemins et nœuds qui les composent (même hors zone : un multipolygone doit être
 * complet pour être fermé) ; `out skel qt` les renvoie sans étiquettes, pour alléger.
 */
export function buildOverpassQuery(bbox: GeoBBox, serverTimeoutS = OVERPASS_SERVER_TIMEOUT_S): string {
  assertValidBBox(bbox);
  const box = [bbox.south, bbox.west, bbox.north, bbox.east].map((v) => v.toFixed(7)).join(',');
  const mp = 'relation["type"="multipolygon"]';
  return [
    `[out:json][timeout:${serverTimeoutS}][bbox:${box}];`,
    '(',
    '  way["highway"];',
    '  way["natural"~"^(water|wood|scrub|grassland)$"];',
    `  ${mp}["natural"~"^(water|wood|scrub|grassland)$"];`,
    '  way["water"="river"];',
    `  ${mp}["water"="river"];`,
    '  way["waterway"~"^(riverbank|river|stream|canal)$"];',
    `  ${mp}["waterway"="riverbank"];`,
    '  way["landuse"~"^(grass|forest|meadow)$"];',
    `  ${mp}["landuse"~"^(grass|forest|meadow)$"];`,
    '  way["leisure"~"^(park|garden)$"];',
    `  ${mp}["leisure"~"^(park|garden)$"];`,
    '  node["natural"="tree"];',
    ');',
    'out body;',
    '>;',
    'out skel qt;',
  ].join('\n');
}

export type OsmErrorKind =
  | 'trop-de-requetes'
  | 'serveur-surcharge'
  | 'delai-depasse'
  | 'requete-trop-lourde'
  | 'service-indisponible'
  | 'reseau'
  | 'requete-invalide'
  | 'reponse-invalide';

export const OSM_MESSAGES: Readonly<Record<OsmErrorKind, string>> = {
  'trop-de-requetes':
    'Le serveur OpenStreetMap (Overpass) reçoit trop de demandes venant de cet ordinateur. ' +
    'Attendez une à deux minutes, puis réessayez.',
  'serveur-surcharge':
    'Le serveur OpenStreetMap (Overpass) est surchargé et n’a pas pu traiter la demande. ' +
    'Réessayez dans quelques minutes.',
  'delai-depasse':
    'Le serveur OpenStreetMap (Overpass) met trop de temps à répondre. ' +
    'Réessayez dans quelques minutes, ou choisissez une zone plus petite.',
  'requete-trop-lourde':
    'La zone contient trop de données pour le serveur OpenStreetMap (Overpass). ' +
    'Choisissez une zone plus petite, ou réessayez plus tard.',
  'service-indisponible':
    'Le serveur OpenStreetMap (Overpass) ne répond pas correctement pour le moment. ' +
    'Réessayez dans quelques minutes.',
  reseau:
    'Impossible de joindre le serveur OpenStreetMap (Overpass). ' +
    'Vérifiez la connexion à Internet, puis réessayez.',
  'requete-invalide':
    'Le serveur OpenStreetMap (Overpass) a refusé la demande de gentown. ' +
    'C’est une erreur de gentown : signalez-la.',
  'reponse-invalide':
    'Le serveur OpenStreetMap (Overpass) a renvoyé une réponse incompréhensible. Réessayez plus tard.',
};

/** Une tentative ratée sur une instance. */
export interface OverpassAttempt {
  readonly endpoint: string;
  readonly kind: OsmErrorKind;
  /** Code HTTP, s'il y a eu une réponse. */
  readonly status?: number;
}

/**
 * Erreur de chargement des données OpenStreetMap. Son `message` est en français,
 * pour être affiché tel quel à l'utilisatrice.
 */
export class OsmError extends Error {
  readonly kind: OsmErrorKind;
  /** Tentatives faites, dans l'ordre (vide pour une erreur de lecture de la réponse). */
  readonly attempts: readonly OverpassAttempt[];

  constructor(
    kind: OsmErrorKind,
    message: string = OSM_MESSAGES[kind],
    options?: { cause?: unknown; attempts?: readonly OverpassAttempt[] },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'OsmError';
    this.kind = kind;
    this.attempts = options?.attempts ?? [];
  }
}

export interface OverpassOptions {
  /** Instances à essayer dans l'ordre, une fois chacune. Par défaut `DEFAULT_OVERPASS_ENDPOINTS`. */
  endpoints?: readonly string[];
  /** Pour annuler le chargement. */
  signal?: AbortSignal;
  /** `fetch` à utiliser ; celui du navigateur par défaut (remplacé dans les tests). */
  fetch?: typeof fetch;
  /** Délai maximal par tentative, en millisecondes. */
  timeoutMs?: number;
  /**
   * Erreurs après lesquelles on n'essaie pas l'instance suivante (aucune par défaut).
   * Sert aux grandes zones : une requête trop lourde pour une instance l'est aussi pour
   * l'autre, mieux vaut passer tout de suite au découpage (`split.ts`).
   */
  giveUpOn?: ReadonlySet<OsmErrorKind>;
}

/** Vrai si l'erreur vient d'une annulation via `signal`. */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name: unknown }).name === 'AbortError'
  );
}

function abortError(): DOMException {
  return new DOMException('Chargement OpenStreetMap annulé.', 'AbortError');
}

/** Erreurs qui justifient d'essayer l'instance de secours. */
const RETRY_ELSEWHERE: ReadonlySet<OsmErrorKind> = new Set<OsmErrorKind>([
  'trop-de-requetes',
  'serveur-surcharge',
  'delai-depasse',
  'requete-trop-lourde',
  'service-indisponible',
  'reseau',
  'reponse-invalide',
]);

/**
 * Envoie une requête Overpass et renvoie le JSON brut.
 *
 * Essaie chaque instance au plus une fois, dans l'ordre ; s'arrête dès qu'une répond.
 * Lève une `OsmError` (message de la dernière tentative, liste des tentatives dans
 * `attempts`) ou, si `signal` est annulé, l'erreur d'annulation (voir `isAbortError`).
 */
export async function fetchOverpass(query: string, options: OverpassOptions = {}): Promise<unknown> {
  const endpoints = options.endpoints ?? DEFAULT_OVERPASS_ENDPOINTS;
  if (endpoints.length === 0) {
    throw new RangeError('Aucune instance Overpass configurée.');
  }
  const attempts: OverpassAttempt[] = [];
  let lastError: OsmError | undefined;
  for (const endpoint of endpoints) {
    try {
      return await postOnce(endpoint, query, options);
    } catch (error) {
      if (!(error instanceof OsmError)) {
        throw error; // annulation
      }
      attempts.push(...error.attempts);
      lastError = error;
      if (!RETRY_ELSEWHERE.has(error.kind) || options.giveUpOn?.has(error.kind)) {
        break;
      }
    }
  }
  throw new OsmError(lastError!.kind, lastError!.message, { cause: lastError, attempts });
}

/** Une tentative sur une instance. */
async function postOnce(endpoint: string, query: string, options: OverpassOptions): Promise<unknown> {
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
  }, options.timeoutMs ?? DEFAULT_OVERPASS_TIMEOUT_MS);

  const fail = (kind: OsmErrorKind, cause: unknown, status?: number, message?: string): OsmError =>
    new OsmError(kind, message ?? OSM_MESSAGES[kind], {
      cause,
      attempts: [status === undefined ? { endpoint, kind } : { endpoint, kind, status }],
    });
  const translate = (error: unknown, kind: OsmErrorKind): Error => {
    if (outer?.aborted) {
      return abortError();
    }
    return fail(timedOut ? 'delai-depasse' : kind, error);
  };

  try {
    let response: Response;
    try {
      response = await fetchFn(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: new URLSearchParams({ data: query }).toString(),
      });
    } catch (error) {
      throw translate(error, 'reseau');
    }

    if (!response.ok) {
      const { kind, message } = classifyStatus(response);
      throw fail(kind, new Error(`HTTP ${response.status} sur ${endpoint}`), response.status, message);
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch (error) {
      throw translate(error, 'reponse-invalide');
    }
    const remark = isRecord(json) && typeof json.remark === 'string' ? json.remark : '';
    if (/runtime error/i.test(remark)) {
      // Délai ou mémoire dépassés côté serveur : la réponse est tronquée, inutilisable.
      throw fail('requete-trop-lourde', new Error(`Overpass : ${remark}`), response.status);
    }
    if (!isRecord(json) || !Array.isArray(json.elements)) {
      throw fail('reponse-invalide', new Error('Réponse Overpass sans « elements ».'), response.status);
    }
    return json;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', forwardAbort);
  }
}

/** Traduit un code HTTP d'erreur Overpass. */
function classifyStatus(response: Response): { kind: OsmErrorKind; message?: string } {
  const { status } = response;
  if (status === 429) {
    const retryAfter = Number(response.headers.get('Retry-After'));
    const message =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? 'Le serveur OpenStreetMap (Overpass) reçoit trop de demandes venant de cet ordinateur. ' +
          `Attendez ${formatDelay(retryAfter)}, puis réessayez.`
        : undefined;
    return message === undefined ? { kind: 'trop-de-requetes' } : { kind: 'trop-de-requetes', message };
  }
  if (status === 502 || status === 503 || status === 504) {
    // Overpass répond 504 quand sa file d'attente est pleine (« Gateway Timeout »),
    // et 502 / 503 quand tous ses processus sont occupés.
    return { kind: 'serveur-surcharge' };
  }
  if (status === 400) {
    return { kind: 'requete-invalide' };
  }
  return { kind: 'service-indisponible' };
}

function formatDelay(seconds: number): string {
  const s = Math.ceil(seconds);
  if (s < 90) {
    return `${s} seconde${s > 1 ? 's' : ''}`;
  }
  const min = Math.ceil(s / 60);
  return `${min} minutes`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
