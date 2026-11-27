/**
 * Relief d'une zone d'après le RGE ALTI de l'IGN (modèle numérique de terrain au pas
 * de 1 m, sol nu : bâtiments et végétation retirés).
 *
 * ## Source : WMS raster de la Géoplateforme, gratuit et sans clé
 *
 * `https://data.geopf.fr/wms-r`, couche `ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES`
 * (« Modèle Numérique de Terrain issu du RGEALTI »), `FORMAT=image/x-bil;bits=32`,
 * `CRS=EPSG:2154`. Vérifié en novembre 2026 :
 * - le format brut flottant est annoncé dans les capacités et renvoie les altitudes
 *   en mètres (voir `bil.ts` pour l'ordre des octets et la valeur sans donnée) ;
 * - images d'au plus 5 010 × 5 010 pixels (`MaxWidth`/`MaxHeight`) ;
 * - en-tête `Access-Control-Allow-Origin: *` : l'appel marche depuis le navigateur.
 *
 * Pourquoi ce choix plutôt que le service REST de calcul altimétrique : une seule
 * requête rapporte toute la grille (≈ 380 000 altitudes pour 3 km × 3 km au pas de 5 m)
 * en 1,5 Mo de flottants bruts, quand le service REST en donne quelques milliers par
 * appel, en JSON : il en faudrait plus d'une centaine, freinées par la limite de débit.
 *
 * ## Étapes
 *
 * 1. Repère local de la zone (`createLocalFrame`) et grille de nœuds au pas voulu,
 *    alignée sur ses axes (`nodeGridCovering`).
 * 2. Grille source en Lambert-93 au même pas, qui englobe la grille locale avec un
 *    pixel de marge ; découpée en tuiles si elle dépasse la taille maximale d'image.
 * 3. Téléchargement des tuiles, l'une après l'autre (limite de débit du service),
 *    décodage, recollage.
 * 4. Rééchantillonnage bilinéaire de chaque nœud local : le repère local est tourné
 *    de la convergence des méridiens par rapport à Lambert-93 (0,6° à Albi).
 */
import { createLocalFrame, localBounds, type LocalFrame } from '../../geo/localFrame';
import type { GeoBBox, Lambert93BBox, LocalBBox } from '../../geo/types';
import { decodeBil32 } from './bil';
import { abortError, TERRAIN_MESSAGES, TerrainError, type TerrainErrorKind } from './errors';
import { createHeightmap, nodeGridCovering, type Heightmap } from './heightmap';
import { gridCovering, mosaic, planTiles, sampleRaster, type RasterTile } from './raster';

export const RGE_ALTI_WMS_URL = 'https://data.geopf.fr/wms-r';
export const RGE_ALTI_LAYER = 'ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES';
export const RGE_ALTI_FORMAT = 'image/x-bil;bits=32';
export const RGE_ALTI_CRS = 'EPSG:2154';

/** Pas de la grille d'altitudes, en mètres. Le RGE ALTI va jusqu'à 1 m. */
export const TERRAIN_STEP_M = 5;

/**
 * Pas essayés par `terrainStepFor`, du plus fin au plus grossier : le pas fin, puis son
 * double, puis son quadruple (toujours des multiples du pas fin du maillage du terrain).
 */
export const TERRAIN_STEPS_M: readonly number[] = [TERRAIN_STEP_M, 2 * TERRAIN_STEP_M, 4 * TERRAIN_STEP_M];

/**
 * Nombre maximal de nœuds du relief d'une zone (≈ 6 Mo de flottants, téléchargés puis
 * gardés dans le cache local). Mesuré à Albi le 27/11/2026 : une zone de 6 km × 6 km au
 * pas de 5 m fait 1 203 × 1 203 = 1,45 million de nœuds, une seule tuile, 5,9 Mo, 6 s.
 * Au-delà de ce budget, le pas double (voir `terrainStepFor`).
 */
export const TERRAIN_MAX_NODES = 1_500_000;

/**
 * Pas du relief pour une emprise locale : le plus fin de `TERRAIN_STEPS_M` dont la grille
 * de nœuds tient dans `maxNodes`. Avec les réglages par défaut : 5 m jusqu'à environ
 * 6,1 km de côté (donc pour toutes les zones permises aujourd'hui), 10 m jusqu'à
 * 12 km, 20 m au-delà.
 */
export function terrainStepFor(bounds: LocalBBox, maxNodes: number = TERRAIN_MAX_NODES): number {
  for (const step of TERRAIN_STEPS_M) {
    const grid = nodeGridCovering(bounds, step);
    if (grid.columns * grid.rows <= maxNodes) return step;
  }
  return TERRAIN_STEPS_M[TERRAIN_STEPS_M.length - 1]!;
}

/** Taille maximale d'image du WMS raster, en pixels de côté (capacités du service). */
export const WMS_MAX_SIZE_PX = 5_010;

/**
 * Côté maximal d'une tuile demandée, en pixels. Sous la limite du service, pour garder
 * des réponses de taille raisonnable (2 048² flottants = 16 Mo).
 */
export const TERRAIN_TILE_SIZE_PX = 2_048;

/** Nombre maximal de pixels sources pour une zone (64 Mo de flottants). */
export const TERRAIN_MAX_PIXELS = 16_000_000;

/** Délai maximal d'une requête (une tuile), en millisecondes. */
export const TERRAIN_TIMEOUT_MS = 30_000;

export interface TerrainOptions {
  /** Pas de la grille, en mètres (par défaut `terrainStepFor` : 5 m sauf très grande zone). */
  readonly step?: number;
  /** Pour annuler le chargement (par exemple quand la zone change). */
  readonly signal?: AbortSignal;
  /** `fetch` à utiliser ; celui du navigateur par défaut (remplacé dans les tests). */
  readonly fetch?: typeof fetch;
  /** Adresse du WMS raster (`RGE_ALTI_WMS_URL` par défaut). */
  readonly baseUrl?: string;
  /** Délai maximal de chaque requête, en millisecondes. */
  readonly timeoutMs?: number;
  /** Côté maximal d'une tuile, en pixels (borné à `WMS_MAX_SIZE_PX`). */
  readonly tileSize?: number;
  /** Prévenu après chaque tuile reçue. */
  readonly onProgress?: (done: number, total: number) => void;
}

/** Adresse GetMap d'une tuile. */
export function getMapUrl(tile: RasterTile, baseUrl: string = RGE_ALTI_WMS_URL): string {
  const { minX, minY, maxX, maxY } = tile.bbox;
  const params = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetMap',
    LAYERS: RGE_ALTI_LAYER,
    STYLES: 'normal',
    // En WMS 1.3.0, l'ordre des axes est celui du registre EPSG : pour EPSG:2154,
    // abscisse (est) puis ordonnée (nord).
    CRS: RGE_ALTI_CRS,
    BBOX: [minX, minY, maxX, maxY].join(','),
    WIDTH: String(tile.columns),
    HEIGHT: String(tile.rows),
    FORMAT: RGE_ALTI_FORMAT,
  });
  return `${baseUrl}?${params.toString()}`;
}

/**
 * Charge la grille d'altitudes d'une zone, alignée sur son repère local
 * (`createLocalFrame(bbox)`), au pas `options.step`.
 *
 * Lève une `TerrainError` (zone invalide ou trop grande, réseau, délai dépassé,
 * service en panne ou saturé, réponse illisible, zone sans aucune donnée) ou, si
 * `signal` est annulé, l'erreur d'annulation (voir `isAbortError`).
 */
export async function fetchHeightmap(bbox: GeoBBox, options: TerrainOptions = {}): Promise<Heightmap> {
  if (options.step !== undefined && (!(options.step > 0) || !Number.isFinite(options.step))) {
    throw new TerrainError('zone-invalide', TERRAIN_MESSAGES.zoneInvalide, {
      cause: new RangeError(`Pas de grille invalide : ${options.step}.`),
    });
  }
  let frame: LocalFrame;
  try {
    frame = createLocalFrame(bbox);
  } catch (error) {
    throw new TerrainError('zone-invalide', TERRAIN_MESSAGES.zoneInvalide, { cause: error });
  }
  const step = options.step ?? terrainStepFor(localBounds(frame));

  // 1. Grille de nœuds dans le repère local.
  const nodes = nodeGridCovering(localBounds(frame), step);

  // 2. Grille source en Lambert-93 : le repère local est une similitude de Lambert-93,
  //    les quatre coins suffisent à en avoir l'enveloppe.
  const { minX, minY, maxX, maxY } = nodes.bounds;
  const corners = [
    frame.toLambert93({ x: minX, y: minY }),
    frame.toLambert93({ x: maxX, y: minY }),
    frame.toLambert93({ x: maxX, y: maxY }),
    frame.toLambert93({ x: minX, y: maxY }),
  ];
  const envelope: Lambert93BBox = {
    minX: Math.min(...corners.map((p) => p.x)),
    minY: Math.min(...corners.map((p) => p.y)),
    maxX: Math.max(...corners.map((p) => p.x)),
    maxY: Math.max(...corners.map((p) => p.y)),
  };
  const grid = gridCovering(envelope, step);
  if (grid.columns * grid.rows > TERRAIN_MAX_PIXELS) {
    throw new TerrainError('zone-trop-grande', TERRAIN_MESSAGES.zoneTropGrande, {
      cause: new RangeError(`${grid.columns} × ${grid.rows} pixels au pas de ${step} m.`),
    });
  }

  // 3. Tuiles, l'une après l'autre.
  const tileSize = Math.min(Math.floor(options.tileSize ?? TERRAIN_TILE_SIZE_PX), WMS_MAX_SIZE_PX);
  const tiles = planTiles(grid, tileSize);
  const decoded: { tile: RasterTile; values: Float32Array }[] = [];
  for (const tile of tiles) {
    decoded.push({ tile, values: await fetchTile(tile, options) });
    options.onProgress?.(decoded.length, tiles.length);
  }
  const raster = mosaic(grid, decoded);

  // 4. Rééchantillonnage sur les nœuds locaux.
  const heights = new Float32Array(nodes.columns * nodes.rows);
  for (let r = 0; r < nodes.rows; r++) {
    const y = maxY - r * step;
    for (let c = 0; c < nodes.columns; c++) {
      heights[r * nodes.columns + c] = sampleRaster(raster, frame.toLambert93({ x: minX + c * step, y }));
    }
  }

  const heightmap = createHeightmap({ bounds: nodes.bounds, columns: nodes.columns, rows: nodes.rows, step, heights });
  if (heightmap.noDataCount === heights.length) {
    throw new TerrainError('hors-couverture', TERRAIN_MESSAGES.horsCouverture);
  }
  return heightmap;
}

/** Télécharge et décode une tuile, avec délai maximal ; traduit les pannes en `TerrainError`. */
async function fetchTile(tile: RasterTile, options: TerrainOptions): Promise<Float32Array> {
  const url = getMapUrl(tile, options.baseUrl);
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
  }, options.timeoutMs ?? TERRAIN_TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetchFn(url, { signal: controller.signal });
    } catch (error) {
      throw translateFailure(error, outer, timedOut, 'reseau', TERRAIN_MESSAGES.reseau);
    }

    if (response.status === 429) {
      throw new TerrainError('service-sature', TERRAIN_MESSAGES.serviceSature, {
        cause: new Error(`HTTP 429 pour ${url}`),
      });
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || /xml|html|text/i.test(contentType)) {
      const detail = await serviceException(response);
      throw new TerrainError('service-indisponible', TERRAIN_MESSAGES.serviceIndisponible, {
        cause: new Error(`HTTP ${response.status} pour ${url}${detail ? ` : ${detail}` : ''}`),
      });
    }

    let buffer: ArrayBuffer;
    try {
      buffer = await response.arrayBuffer();
    } catch (error) {
      throw translateFailure(error, outer, timedOut, 'reseau', TERRAIN_MESSAGES.reseau);
    }
    try {
      return decodeBil32(buffer, tile.columns, tile.rows);
    } catch (error) {
      throw new TerrainError('reponse-invalide', TERRAIN_MESSAGES.reponseInvalide, { cause: error });
    }
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', forwardAbort);
  }
}

/** Texte de l'exception WMS (`<ServiceException>`), s'il y en a une. */
async function serviceException(response: Response): Promise<string | undefined> {
  try {
    const text = await response.text();
    const match = /<ServiceException[^>]*>([\s\S]*?)<\/ServiceException>/.exec(text);
    return (match?.[1] ?? text).trim().slice(0, 300) || undefined;
  } catch {
    return undefined;
  }
}

function translateFailure(
  error: unknown,
  outer: AbortSignal | undefined,
  timedOut: boolean,
  kind: TerrainErrorKind,
  message: string,
): Error {
  if (outer?.aborted) {
    return abortError();
  }
  if (timedOut) {
    return new TerrainError('delai-depasse', TERRAIN_MESSAGES.delaiDepasse, { cause: error });
  }
  return new TerrainError(kind, message, { cause: error });
}
