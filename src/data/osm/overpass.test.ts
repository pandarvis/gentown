import { afterEach, describe, expect, it, vi } from 'vitest';
import { RESPONSE_ALBI, RESPONSE_RUNTIME_ERROR, ZONE_ALBI } from './overpass.fixtures';
import {
  DEFAULT_OVERPASS_ENDPOINTS,
  OSM_MESSAGES,
  OVERPASS_FALLBACK_URL,
  OVERPASS_PRIMARY_URL,
  OsmError,
  buildOverpassQuery,
  fetchOverpass,
  isAbortError,
  type OsmErrorKind,
} from './overpass';

const jsonResponse = (body: unknown, init?: ResponseInit): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' }, ...init });

/** `fetch` simulé : une réponse par appel, dans l'ordre. */
function fakeFetch(...responses: (() => Response | Promise<Response>)[]) {
  let call = 0;
  return vi.fn<typeof globalThis.fetch>(async () => {
    const respond = responses[Math.min(call++, responses.length - 1)]!;
    return respond();
  });
}

async function expectOsmError(promise: Promise<unknown>, kind: OsmErrorKind): Promise<OsmError> {
  const error = await promise.then(
    () => {
      throw new Error('aurait dû échouer');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(OsmError);
  expect((error as OsmError).kind).toBe(kind);
  return error as OsmError;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('buildOverpassQuery', () => {
  const query = buildOverpassQuery(ZONE_ALBI);

  it('demande du JSON, avec un délai serveur et l’emprise sud, ouest, nord, est', () => {
    expect(query.startsWith('[out:json][timeout:90][bbox:43.9270000,2.1400000,43.9310000,2.1450000];')).toBe(true);
  });

  it('demande routes, eau, végétation et arbres, puis la géométrie complète', () => {
    for (const part of [
      'way["highway"]',
      'relation["type"="multipolygon"]["natural"~"^(water|wood|scrub|grassland)$"]',
      'way["waterway"~"^(riverbank|river|stream|canal)$"]',
      'relation["type"="multipolygon"]["waterway"="riverbank"]',
      'way["landuse"~"^(grass|forest|meadow)$"]',
      'way["leisure"~"^(park|garden)$"]',
      'node["natural"="tree"]',
      'out body;\n>;\nout skel qt;',
    ]) {
      expect(query).toContain(part);
    }
  });

  it('refuse une emprise invalide', () => {
    expect(() => buildOverpassQuery({ west: 3, south: 44, east: 2, north: 45 })).toThrow(RangeError);
  });
});

describe('fetchOverpass', () => {
  it('envoie une seule requête POST « simple » (sans pré-vol CORS) et renvoie le JSON', async () => {
    const fetch = fakeFetch(() => jsonResponse(RESPONSE_ALBI));
    const query = buildOverpassQuery(ZONE_ALBI);

    await expect(fetchOverpass(query, { fetch })).resolves.toEqual(RESPONSE_ALBI);

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(OVERPASS_PRIMARY_URL);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' });
    expect(new URLSearchParams(String(init?.body)).get('data')).toBe(query);
  });

  it('utilise par défaut l’instance principale puis celle de secours', () => {
    expect(DEFAULT_OVERPASS_ENDPOINTS).toEqual([OVERPASS_PRIMARY_URL, OVERPASS_FALLBACK_URL]);
  });

  it('essaie une seule fois l’instance de secours après un 429', async () => {
    const fetch = fakeFetch(
      () => new Response('rate limited', { status: 429 }),
      () => jsonResponse(RESPONSE_ALBI),
    );
    await expect(fetchOverpass('q', { fetch })).resolves.toEqual(RESPONSE_ALBI);
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([OVERPASS_PRIMARY_URL, OVERPASS_FALLBACK_URL]);
  });

  it('s’arrête après un échec sur chaque instance, sans boucle de relance', async () => {
    const fetch = fakeFetch(() => new Response('Gateway Timeout', { status: 504 }));
    const error = await expectOsmError(fetchOverpass('q', { fetch }), 'serveur-surcharge');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(error.message).toBe(OSM_MESSAGES['serveur-surcharge']);
    expect(error.attempts).toEqual([
      { endpoint: OVERPASS_PRIMARY_URL, kind: 'serveur-surcharge', status: 504 },
      { endpoint: OVERPASS_FALLBACK_URL, kind: 'serveur-surcharge', status: 504 },
    ]);
  });

  it('explique un 429 en français, avec le délai demandé par le serveur', async () => {
    const fetch = fakeFetch(() => new Response('', { status: 429, headers: { 'Retry-After': '45' } }));
    const error = await expectOsmError(fetchOverpass('q', { fetch, endpoints: ['https://x/api'] }), 'trop-de-requetes');
    expect(error.message).toContain('trop de demandes');
    expect(error.message).toContain('Attendez 45 secondes');
  });

  it('donne un message clair sans Retry-After', async () => {
    const fetch = fakeFetch(() => new Response('', { status: 429 }));
    const error = await expectOsmError(fetchOverpass('q', { fetch, endpoints: ['https://x/api'] }), 'trop-de-requetes');
    expect(error.message).toBe(OSM_MESSAGES['trop-de-requetes']);
  });

  it('ne retente pas ailleurs une requête refusée (400)', async () => {
    const fetch = fakeFetch(() => new Response('parse error', { status: 400 }));
    await expectOsmError(fetchOverpass('q', { fetch }), 'requete-invalide');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('traite une réponse tronquée par le délai serveur comme un échec', async () => {
    const fetch = fakeFetch(() => jsonResponse(RESPONSE_RUNTIME_ERROR));
    await expectOsmError(fetchOverpass('q', { fetch, endpoints: ['https://x/api'] }), 'requete-trop-lourde');
  });

  it('signale une réponse illisible', async () => {
    const fetch = fakeFetch(() => new Response('<html>maintenance</html>', { status: 200 }));
    await expectOsmError(fetchOverpass('q', { fetch, endpoints: ['https://x/api'] }), 'reponse-invalide');
  });

  it('signale une panne réseau', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    const error = await expectOsmError(fetchOverpass('q', { fetch }), 'reseau');
    expect(error.message).toBe(OSM_MESSAGES.reseau);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('abandonne après le délai maximal', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const promise = fetchOverpass('q', { fetch, timeoutMs: 1000, endpoints: ['https://x/api'] });
    const check = expectOsmError(promise, 'delai-depasse');
    await vi.advanceTimersByTimeAsync(1000);
    await check;
  });

  it('propage l’annulation sans essayer l’instance de secours', async () => {
    const controller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const promise = fetchOverpass('q', { fetch, signal: controller.signal });
    controller.abort();
    const error = await promise.catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
