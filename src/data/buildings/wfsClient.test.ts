import { describe, expect, it, vi } from 'vitest';
import type { Lambert93BBox } from '../../geo/types';
import { EXCEPTION_REPORT_UNKNOWN_LAYER, RESPONSE_ALBI_CENTRE } from './batiment.fixtures';
import {
  BATIMENT_PROPERTIES,
  BuildingsError,
  MAX_PAGE_SIZE,
  MESSAGES,
  buildGetFeatureUrl,
  exceptionText,
  fetchBatimentFeatures,
  isAbortError,
} from './wfsClient';

const BBOX: Lambert93BBox = { minX: 630700.123, minY: 6314250, maxX: 631700, maxY: 6315300.456 };
const ALL = RESPONSE_ALBI_CENTRE.features;

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

/**
 * Service WFS simulé : sert les objets enregistrés page par page, selon `STARTINDEX` et `COUNT`,
 * comme GeoServer. `withTotal: false` retire `numberMatched` / `totalFeatures`.
 */
function fakeWfs(features: readonly unknown[] = ALL, { withTotal = true } = {}) {
  return vi.fn<typeof globalThis.fetch>(async (input) => {
    const url = new URL(String(input));
    const start = Number(url.searchParams.get('STARTINDEX'));
    const count = Number(url.searchParams.get('COUNT'));
    const page = features.slice(start, start + count);
    const body: Record<string, unknown> = { ...RESPONSE_ALBI_CENTRE, features: page, numberReturned: page.length };
    if (withTotal) {
      body.numberMatched = features.length;
      body.totalFeatures = features.length;
    } else {
      delete body.numberMatched;
      delete body.totalFeatures;
    }
    return jsonResponse(body);
  });
}

function startIndexes(fetch: ReturnType<typeof fakeWfs>): number[] {
  return fetch.mock.calls.map((call) => Number(new URL(String(call[0])).searchParams.get('STARTINDEX')));
}

async function expectError(promise: Promise<unknown>, kind: string): Promise<BuildingsError> {
  const error = await promise.then(
    () => {
      throw new Error('Le chargement aurait dû échouer.');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BuildingsError);
  expect((error as BuildingsError).kind).toBe(kind);
  return error as BuildingsError;
}

describe('buildGetFeatureUrl', () => {
  it('interroge la couche BDTOPO_V3:batiment de la Géoplateforme en GeoJSON Lambert-93, sans clé', () => {
    const url = new URL(buildGetFeatureUrl(BBOX, 5000, 2500));
    expect(url.origin + url.pathname).toBe('https://data.geopf.fr/wfs/ows');
    const params = Object.fromEntries(url.searchParams);
    expect(params).toEqual({
      SERVICE: 'WFS',
      VERSION: '2.0.0',
      REQUEST: 'GetFeature',
      TYPENAMES: 'BDTOPO_V3:batiment',
      OUTPUTFORMAT: 'application/json',
      SRSNAME: 'EPSG:2154',
      BBOX: '630700.12,6314250,631700,6315300.46,EPSG:2154',
      PROPERTYNAME: BATIMENT_PROPERTIES.join(','),
      SORTBY: 'cleabs',
      COUNT: '2500',
      STARTINDEX: '5000',
    });
    expect(url.toString()).not.toMatch(/apikey|key=/i);
  });

  it('accepte une autre adresse de service (proxy)', () => {
    expect(buildGetFeatureUrl(BBOX, 0, 10, '/ign/wfs')).toMatch(/^\/ign\/wfs\?SERVICE=WFS&/);
  });
});

describe('fetchBatimentFeatures : pagination', () => {
  it('fait une seule requête quand tout tient dans une page', async () => {
    const fetch = fakeWfs();
    const features = await fetchBatimentFeatures(BBOX, { fetch });
    expect(features).toHaveLength(ALL.length);
    expect(fetch).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetch.mock.calls[0]![0]));
    expect(url.searchParams.get('COUNT')).toBe(String(MAX_PAGE_SIZE));
  });

  it('enchaîne les pages avec count / startIndex jusqu’au total annoncé', async () => {
    const fetch = fakeWfs();
    const progress: unknown[] = [];
    const features = await fetchBatimentFeatures(BBOX, { fetch, pageSize: 4, onProgress: (p) => progress.push(p) });

    expect(startIndexes(fetch)).toEqual([0, 4, 8]);
    expect(features).toEqual(ALL);
    expect(progress).toEqual([
      { loaded: 4, total: 10 },
      { loaded: 8, total: 10 },
      { loaded: 10, total: 10 },
    ]);
  });

  it('s’arrête sur une page incomplète quand le total n’est pas annoncé', async () => {
    const fetch = fakeWfs(ALL, { withTotal: false });
    const features = await fetchBatimentFeatures(BBOX, { fetch, pageSize: 4 });
    expect(startIndexes(fetch)).toEqual([0, 4, 8]);
    expect(features).toHaveLength(10);
  });

  it('s’arrête sur une page vide quand le total n’est pas annoncé et tombe juste', async () => {
    const fetch = fakeWfs(ALL, { withTotal: false });
    const features = await fetchBatimentFeatures(BBOX, { fetch, pageSize: 5 });
    expect(startIndexes(fetch)).toEqual([0, 5, 10]);
    expect(features).toHaveLength(10);
  });

  it('pagine une zone de plusieurs milliers de bâtiments par pages de 5 000', async () => {
    const many = Array.from({ length: 12_345 }, (_, i) => ({
      type: 'Feature',
      id: `batiment.${i}`,
      properties: { cleabs: `BATIMENT${String(i).padStart(16, '0')}` },
      geometry: null,
    }));
    const fetch = fakeWfs(many);
    const features = await fetchBatimentFeatures(BBOX, { fetch });
    expect(startIndexes(fetch)).toEqual([0, 5000, 10_000]);
    expect(features).toHaveLength(12_345);
  });

  it('ne garde pas deux fois le même bâtiment si deux pages se chevauchent', async () => {
    const pages = [ALL.slice(0, 4), ALL.slice(3, 7), ALL.slice(7, 10)];
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      jsonResponse({ type: 'FeatureCollection', features: pages.shift() ?? [] }),
    );
    const features = await fetchBatimentFeatures(BBOX, { fetch, pageSize: 4 });
    expect(features).toEqual(ALL);
  });

  it('refuse une zone trop chargée dès la première page', async () => {
    const fetch = fakeWfs();
    const error = await expectError(fetchBatimentFeatures(BBOX, { fetch, pageSize: 4, maxFeatures: 9 }), 'trop-de-batiments');
    expect(error.message).toBe(MESSAGES.tropDeBatiments(10, 9));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('refuse une zone trop chargée quand le total n’est pas annoncé', async () => {
    const fetch = fakeWfs(ALL, { withTotal: false });
    await expectError(fetchBatimentFeatures(BBOX, { fetch, pageSize: 4, maxFeatures: 6 }), 'trop-de-batiments');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('fetchBatimentFeatures : erreurs', () => {
  it('traduit un rapport d’exception OGC (HTTP 400) en service indisponible, avec le détail en cause', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(EXCEPTION_REPORT_UNKNOWN_LAYER, { status: 400, headers: { 'Content-Type': 'application/xml' } }),
    );
    const error = await expectError(fetchBatimentFeatures(BBOX, { fetch }), 'service-indisponible');
    expect(error.message).toBe(MESSAGES.serviceIndisponible);
    expect(String((error.cause as Error).message)).toContain('Feature type BDTOPO_V3:batimentx unknown');
  });

  it('traduit une réponse qui n’est pas du GeoJSON en réponse invalide', async () => {
    const xml = vi.fn<typeof globalThis.fetch>(async () => new Response(EXCEPTION_REPORT_UNKNOWN_LAYER, { status: 200 }));
    const error = await expectError(fetchBatimentFeatures(BBOX, { fetch: xml }), 'reponse-invalide');
    expect(String((error.cause as Error).message)).toContain('BDTOPO_V3:batimentx');

    const noFeatures = vi.fn<typeof globalThis.fetch>(async () => jsonResponse({ type: 'FeatureCollection' }));
    await expectError(fetchBatimentFeatures(BBOX, { fetch: noFeatures }), 'reponse-invalide');
  });

  it('traduit une panne réseau (CORS, hors ligne)', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    const error = await expectError(fetchBatimentFeatures(BBOX, { fetch }), 'reseau');
    expect(error.message).toBe(MESSAGES.reseau);
  });

  it('abandonne une page trop lente (délai maximal)', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );
    const error = await expectError(fetchBatimentFeatures(BBOX, { fetch, timeoutMs: 20 }), 'delai-depasse');
    expect(error.message).toBe(MESSAGES.delaiDepasse);
  });

  it('propage l’annulation demandée', async () => {
    const controller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          controller.abort();
        }),
    );
    const error = await fetchBatimentFeatures(BBOX, { fetch, signal: controller.signal }).catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);
    expect(error).not.toBeInstanceOf(BuildingsError);
  });

  it('retente après une limitation de débit (429), en respectant Retry-After', async () => {
    const responses = [
      jsonResponse({}, 429, { 'Retry-After': '0' }),
      jsonResponse({}, 503),
      jsonResponse(RESPONSE_ALBI_CENTRE),
    ];
    const fetch = vi.fn<typeof globalThis.fetch>(async () => responses.shift()!);
    const features = await fetchBatimentFeatures(BBOX, { fetch, retryDelayMs: 0 });
    expect(features).toHaveLength(10);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('abandonne après plusieurs limitations de débit', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => jsonResponse({}, 429));
    await expectError(fetchBatimentFeatures(BBOX, { fetch, retryDelayMs: 0 }), 'service-indisponible');
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe('exceptionText', () => {
  it('extrait le texte d’un rapport d’exception OGC', () => {
    expect(exceptionText(EXCEPTION_REPORT_UNKNOWN_LAYER)).toBe('Feature type BDTOPO_V3:batimentx unknown');
    expect(exceptionText('{"type":"FeatureCollection"}')).toBeNull();
  });
});
