import { describe, expect, it, vi } from 'vitest';
import { createLocalFrame } from '../../geo/localFrame';
import type { GeoBBox, Lambert93Point } from '../../geo/types';
import { RGE_ALTI_NO_DATA } from './bil';
import { TerrainError, isAbortError } from './errors';
import {
  fetchHeightmap,
  getMapUrl,
  RGE_ALTI_LAYER,
  TERRAIN_MAX_NODES,
  TERRAIN_STEP_M,
  TERRAIN_STEPS_M,
  terrainStepFor,
} from './rgeAlti';
import { localBounds } from '../../geo/localFrame';
import { zoneAround } from '../../geo/zone';

/** Centre historique d'Albi, environ 600 m × 450 m. */
const ALBI: GeoBBox = { west: 2.138, south: 43.926, east: 2.1455, north: 43.93 };

/**
 * Faux WMS : lit BBOX, WIDTH et HEIGHT et renvoie un BIL petit-boutiste dont chaque
 * pixel vaut `relief` en son centre, ligne 0 au nord, comme le vrai service.
 */
function fakeWms(relief: (p: Lambert93Point) => number) {
  const requests: URL[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    requests.push(url);
    const [minX, minY, maxX, maxY] = url.searchParams.get('BBOX')!.split(',').map(Number) as [
      number,
      number,
      number,
      number,
    ];
    const width = Number(url.searchParams.get('WIDTH'));
    const height = Number(url.searchParams.get('HEIGHT'));
    const sx = (maxX - minX) / width;
    const sy = (maxY - minY) / height;
    const buffer = new ArrayBuffer(width * height * 4);
    const view = new DataView(buffer);
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const p = { x: minX + (c + 0.5) * sx, y: maxY - (r + 0.5) * sy };
        view.setFloat32((r * width + c) * 4, relief(p), true);
      }
    }
    return new Response(buffer, { status: 200, headers: { 'content-type': 'image/x-bil;bits=32' } });
  });
  return { fetch: fetchFn as unknown as typeof fetch, requests };
}

const frame = createLocalFrame(ALBI);

/** Relief en pente vers le nord du quadrillage Lambert-93, plus une légère pente vers l'est. */
const slope = (p: Lambert93Point): number =>
  150 + 0.05 * (p.y - frame.originLambert93.y) + 0.01 * (p.x - frame.originLambert93.x);

describe('getMapUrl', () => {
  it('demande la couche RGE ALTI en BIL flottant, en Lambert-93', () => {
    const url = new URL(
      getMapUrl({ column: 0, row: 0, columns: 200, rows: 100, bbox: { minX: 630_000, minY: 6_314_000, maxX: 631_000, maxY: 6_314_500 } }),
    );
    expect(url.origin + url.pathname).toBe('https://data.geopf.fr/wms-r');
    const p = url.searchParams;
    expect(p.get('SERVICE')).toBe('WMS');
    expect(p.get('VERSION')).toBe('1.3.0');
    expect(p.get('REQUEST')).toBe('GetMap');
    expect(p.get('LAYERS')).toBe(RGE_ALTI_LAYER);
    expect(p.get('CRS')).toBe('EPSG:2154');
    expect(p.get('FORMAT')).toBe('image/x-bil;bits=32');
    expect(p.get('BBOX')).toBe('630000,6314000,631000,6314500');
    expect(p.get('WIDTH')).toBe('200');
    expect(p.get('HEIGHT')).toBe('100');
    expect(url.search).not.toMatch(/key|apikey/i);
  });
});

describe('fetchHeightmap', () => {
  it('rend une grille locale au pas par défaut, qui couvre la zone', async () => {
    const wms = fakeWms(slope);
    const map = await fetchHeightmap(ALBI, { fetch: wms.fetch });
    expect(map.step).toBe(TERRAIN_STEP_M);
    expect(wms.requests).toHaveLength(1);
    expect(map.columns).toBe(Math.round((map.bounds.maxX - map.bounds.minX) / map.step) + 1);
    expect(map.rows).toBe(Math.round((map.bounds.maxY - map.bounds.minY) / map.step) + 1);
    // ≈ 600 m × 450 m
    expect(map.bounds.maxX - map.bounds.minX).toBeGreaterThan(600);
    expect(map.bounds.maxY - map.bounds.minY).toBeGreaterThan(440);
    for (const corner of [
      { lon: ALBI.west, lat: ALBI.south },
      { lon: ALBI.east, lat: ALBI.north },
    ]) {
      const p = frame.fromLonLat(corner);
      expect(p.x).toBeGreaterThanOrEqual(map.bounds.minX);
      expect(p.x).toBeLessThanOrEqual(map.bounds.maxX);
      expect(p.y).toBeGreaterThanOrEqual(map.bounds.minY);
      expect(p.y).toBeLessThanOrEqual(map.bounds.maxY);
    }
    expect(map.noDataCount).toBe(0);
  });

  it('garde le nord en haut : altitudes et positions concordent avec la source', async () => {
    const map = await fetchHeightmap(ALBI, { fetch: fakeWms(slope).fetch });
    // Ligne 0 = nord : plus haute que la dernière ligne, pour un relief qui monte vers le nord.
    const north = map.heights[Math.floor(map.columns / 2)]!;
    const south = map.heights[(map.rows - 1) * map.columns + Math.floor(map.columns / 2)]!;
    expect(north).toBeGreaterThan(south + 15);
    // En tout point, l'altitude locale est celle de la source au même endroit
    // (relief linéaire : la double interpolation est exacte).
    for (const p of [
      { x: 0, y: 0 },
      { x: 123.4, y: -87.6 },
      { x: -250, y: 180 },
      { x: 290, y: 210 },
    ]) {
      expect(map.heightAt(p.x, p.y)).toBeCloseTo(slope(frame.toLambert93(p)), 2);
    }
    expect(map.minElevation).toBeLessThan(map.maxElevation);
  });

  it('découpe en tuiles quand la grille dépasse la taille maximale, sans couture', async () => {
    const tiled = fakeWms(slope);
    const progress: [number, number][] = [];
    const map = await fetchHeightmap(ALBI, {
      fetch: tiled.fetch,
      tileSize: 40,
      onProgress: (done, total) => progress.push([done, total]),
    });
    expect(tiled.requests.length).toBeGreaterThan(4);
    for (const url of tiled.requests) {
      expect(Number(url.searchParams.get('WIDTH'))).toBeLessThanOrEqual(40);
      expect(Number(url.searchParams.get('HEIGHT'))).toBeLessThanOrEqual(40);
    }
    expect(progress.at(-1)).toEqual([tiled.requests.length, tiled.requests.length]);

    const whole = await fetchHeightmap(ALBI, { fetch: fakeWms(slope).fetch });
    expect(Array.from(map.heights)).toEqual(Array.from(whole.heights));
  });

  it('respecte un pas configurable', async () => {
    const map = await fetchHeightmap(ALBI, { fetch: fakeWms(slope).fetch, step: 20 });
    expect(map.step).toBe(20);
    expect(map.columns).toBeLessThan(40);
  });

  it('garde les trous (pas de donnée) et échoue si toute la zone en manque', async () => {
    // Pas de donnée au sud du centre : comme la mer au bord d'une côte.
    const coast = (p: Lambert93Point): number => (p.y < frame.originLambert93.y - 100 ? RGE_ALTI_NO_DATA : 20);
    const map = await fetchHeightmap(ALBI, { fetch: fakeWms(coast).fetch });
    expect(map.noDataCount).toBeGreaterThan(0);
    expect(map.minElevation).toBe(20);
    expect(map.maxElevation).toBe(20);
    expect(map.heightAt(0, 100)).toBe(20);
    expect(Number.isNaN(map.heightAt(0, -200))).toBe(true);

    await expect(fetchHeightmap(ALBI, { fetch: fakeWms(() => RGE_ALTI_NO_DATA).fetch })).rejects.toMatchObject({
      kind: 'hors-couverture',
    });
  });

  it('refuse une zone invalide ou hors de France', async () => {
    const fetchFn = vi.fn();
    await expect(
      fetchHeightmap({ west: 2, south: 44, east: 1, north: 45 }, { fetch: fetchFn as unknown as typeof fetch }),
    ).rejects.toMatchObject({ kind: 'zone-invalide' });
    await expect(
      fetchHeightmap({ west: -20, south: 30, east: -19, north: 31 }, { fetch: fetchFn as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(TerrainError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('refuse une zone trop grande pour la résolution', async () => {
    const fetchFn = vi.fn();
    await expect(
      fetchHeightmap({ west: 1, south: 44, east: 1.5, north: 44.5 }, { fetch: fetchFn as unknown as typeof fetch, step: 1 }),
    ).rejects.toMatchObject({ kind: 'zone-trop-grande' });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('fetchHeightmap : pannes du service', () => {
  const respond = (body: BodyInit | null, init: ResponseInit) =>
    (async () => new Response(body, init)) as unknown as typeof fetch;

  it('traduit une exception WMS en message français', async () => {
    const xml =
      '<ServiceExceptionReport><ServiceException code="LayerNotDefined">Layer NOPE unknown</ServiceException></ServiceExceptionReport>';
    const error = await fetchHeightmap(ALBI, {
      fetch: respond(xml, { status: 400, headers: { 'content-type': 'text/xml; charset=UTF-8' } }),
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TerrainError);
    expect((error as TerrainError).kind).toBe('service-indisponible');
    expect((error as TerrainError).message).toMatch(/relief de l'IGN ne répond pas correctement/);
    expect(String(((error as TerrainError).cause as Error).message)).toContain('Layer NOPE unknown');
  });

  it('repère une exception renvoyée avec le statut 200', async () => {
    await expect(
      fetchHeightmap(ALBI, { fetch: respond('<ServiceExceptionReport/>', { status: 200, headers: { 'content-type': 'text/xml' } }) }),
    ).rejects.toMatchObject({ kind: 'service-indisponible' });
  });

  it('signale un service saturé (429)', async () => {
    await expect(fetchHeightmap(ALBI, { fetch: respond(null, { status: 429 }) })).rejects.toMatchObject({
      kind: 'service-sature',
    });
  });

  it('signale une réponse de mauvaise taille', async () => {
    await expect(
      fetchHeightmap(ALBI, {
        fetch: respond(new ArrayBuffer(12), { status: 200, headers: { 'content-type': 'image/x-bil;bits=32' } }),
      }),
    ).rejects.toMatchObject({ kind: 'reponse-invalide' });
  });

  it('signale une panne réseau', async () => {
    const fetchFn = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const error = await fetchHeightmap(ALBI, { fetch: fetchFn }).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'reseau' });
    expect((error as Error).message).toMatch(/Vérifiez la connexion à Internet/);
  });

  /** `fetch` qui ne répond jamais, mais s'arrête quand on l'annule. */
  const hanging = (async (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })) as unknown as typeof fetch;

  it('abandonne après le délai maximal', async () => {
    const error = await fetchHeightmap(ALBI, { fetch: hanging, timeoutMs: 20 }).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'delai-depasse' });
    expect((error as Error).message).toMatch(/trop de temps/);
  });

  it("propage l'annulation demandée", async () => {
    const controller = new AbortController();
    const pending = fetchHeightmap(ALBI, { fetch: hanging, signal: controller.signal });
    controller.abort();
    const error = await pending.catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);

    const already = await fetchHeightmap(ALBI, { fetch: hanging, signal: controller.signal }).catch((e: unknown) => e);
    expect(isAbortError(already)).toBe(true);
  });
});

describe('terrainStepFor : pas du relief selon la taille de la zone', () => {
  const CATHEDRALE = { lon: 2.142778, lat: 43.928611 };
  const boundsOf = (side: number) => localBounds(createLocalFrame(zoneAround(CATHEDRALE, side, side)));

  it('essaie 5 m, puis 10 m, puis 20 m', () => {
    expect(TERRAIN_STEPS_M).toEqual([5, 10, 20]);
    expect(TERRAIN_STEP_M).toBe(5);
  });

  it('garde 5 m pour toutes les zones permises, jusqu’à 6 km de côté (à la tolérance près)', () => {
    for (const side of [100, 1_000, 3_000, 4_000, 5_000, 6_000, 6_000.5]) {
      expect(terrainStepFor(boundsOf(side))).toBe(5);
    }
  });

  it('passe à 10 m puis à 20 m pour des zones plus grandes, sans dépasser le budget de nœuds', () => {
    expect(terrainStepFor(boundsOf(6_500))).toBe(10);
    expect(terrainStepFor(boundsOf(12_000))).toBe(10);
    expect(terrainStepFor(boundsOf(13_000))).toBe(20);
    expect(terrainStepFor(boundsOf(40_000))).toBe(20);
  });

  it('suit le budget donné', () => {
    // Carré de 1 km : 201 × 201 = 40 401 nœuds au pas de 5 m ; 101 × 101 = 10 201 au pas de 10 m.
    const square = { minX: -500, minY: -500, maxX: 500, maxY: 500 };
    expect(terrainStepFor(square, 40_000)).toBe(10);
    expect(terrainStepFor(square, 10_000)).toBe(20);
    expect(terrainStepFor(square, 40_401)).toBe(5);
    expect(TERRAIN_MAX_NODES).toBe(1_500_000);
  });

  it('fetchHeightmap prend ce pas quand aucun n’est imposé', async () => {
    const wms = fakeWms(() => 150);
    const map = await fetchHeightmap(ALBI, { fetch: wms.fetch });
    expect(map.step).toBe(terrainStepFor(localBounds(createLocalFrame(ALBI))));
  });
});
