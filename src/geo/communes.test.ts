import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CommuneSearchError,
  MESSAGES,
  aucuneCommuneMessage,
  completeCommune,
  describeCommune,
  fetchCommune,
  formatCodesPostaux,
  isAbortError,
  parseCommune,
  searchCommunes,
  type Commune,
} from './communes';
import { RESPONSE_ALB, RESPONSE_ALBI_DETAIL, RESPONSE_SAINT_MARTIN } from './communes.fixtures';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** `fetch` simulé qui renvoie toujours la même réponse et garde les URL demandées. */
function fakeFetch(respond: () => Response | Promise<Response>) {
  return vi.fn<typeof globalThis.fetch>(async () => respond());
}

async function expectSearchError(promise: Promise<unknown>, kind: string, message: string) {
  const error = await promise.then(
    () => {
      throw new Error('La recherche aurait dû échouer.');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CommuneSearchError);
  expect((error as CommuneSearchError).kind).toBe(kind);
  expect((error as CommuneSearchError).message).toBe(message);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('searchCommunes', () => {
  it('propose Albi (Tarn, 81) en premier pour « alb »', async () => {
    const fetch = fakeFetch(() => jsonResponse(RESPONSE_ALB));

    const communes = await searchCommunes('alb', { fetch });

    expect(communes.map((c) => c.nom)).toEqual(['Albi', 'Albert', 'Albias', 'Albine']);
    const albi = communes[0];
    expect(albi).toEqual<Commune>({
      nom: 'Albi',
      codeInsee: '81004',
      codesPostaux: ['81000'],
      departement: { code: '81', nom: 'Tarn' },
      centre: { lon: 2.1323, lat: 43.929 },
      emprise: { minLon: 2.052789, minLat: 43.888476, maxLon: 2.211823, maxLat: 43.96959 },
      population: 51290,
    });
    expect(albi?.contour).toBeUndefined();
  });

  it('interroge geo.api.gouv.fr sans clé, avec les champs utiles et le tri par population', async () => {
    const fetch = fakeFetch(() => jsonResponse(RESPONSE_ALB));

    await searchCommunes('  Saint   Martin ', { fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.origin + url.pathname).toBe('https://geo.api.gouv.fr/communes');
    expect(url.searchParams.get('nom')).toBe('Saint Martin');
    expect(url.searchParams.get('boost')).toBe('population');
    expect(url.searchParams.get('limit')).toBe('8');
    expect(url.searchParams.get('fields')?.split(',')).toEqual(
      expect.arrayContaining(['nom', 'code', 'codesPostaux', 'departement', 'centre', 'bbox', 'population']),
    );
    // Pas de contour pendant la frappe : trop lourd pour des suggestions.
    expect(url.searchParams.get('fields')).not.toContain('contour');
    expect(url.search.toLowerCase()).not.toMatch(/key|token/);
  });

  it('rend les homonymes distinguables par leur département et leur code postal', async () => {
    const fetch = fakeFetch(() => jsonResponse(RESPONSE_SAINT_MARTIN));

    const communes = await searchCommunes('saint-martin', { fetch });

    expect(communes).toHaveLength(4);
    expect(new Set(communes.map((c) => c.nom))).toEqual(new Set(['Saint-Martin']));
    expect(new Set(communes.map((c) => c.codeInsee)).size).toBe(4);
    const descriptions = communes.map(describeCommune);
    expect(new Set(descriptions).size).toBe(4);
    expect(descriptions[1]).toBe('Hautes-Pyrénées (65) · 65360 · 436 hab.');
    expect(descriptions[2]).toBe('Gers (32) · 32300 · 434 hab.');
  });

  it('renvoie une liste vide quand aucune commune ne correspond', async () => {
    const fetch = fakeFetch(() => jsonResponse([]));

    await expect(searchCommunes('zzzzqx', { fetch })).resolves.toEqual([]);
    expect(aucuneCommuneMessage(' zzzzqx ')).toBe(
      "Aucune commune ne correspond à « zzzzqx ». Vérifiez l'orthographe.",
    );
  });

  it('ignore les entrées inutilisables sans faire échouer la recherche', async () => {
    const fetch = fakeFetch(() =>
      jsonResponse([{ nom: 'Sans code' }, { code: '00000' }, 'bruit', ...RESPONSE_ALB.slice(0, 1)]),
    );

    const communes = await searchCommunes('alb', { fetch });

    expect(communes.map((c) => c.codeInsee)).toEqual(['81004']);
  });

  it.each(['', ' ', 'a', '  b  '])('refuse une saisie trop courte (%j) sans appeler le service', async (query) => {
    const fetch = fakeFetch(() => jsonResponse(RESPONSE_ALB));

    await expectSearchError(searchCommunes(query, { fetch }), 'saisie-trop-courte', MESSAGES.saisieTropCourte);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('explique une panne réseau en français', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });

    await expectSearchError(searchCommunes('alb', { fetch }), 'reseau', MESSAGES.reseau);
    expect(MESSAGES.reseau).toContain('connexion à Internet');
  });

  it.each([500, 502, 503, 429])('explique une erreur du service (HTTP %i)', async (status) => {
    const fetch = fakeFetch(() => new Response('Internal error', { status }));

    await expectSearchError(
      searchCommunes('alb', { fetch }),
      'service-indisponible',
      MESSAGES.serviceIndisponible,
    );
  });

  it('explique une réponse illisible', async () => {
    const fetch = fakeFetch(() => new Response('<html>maintenance</html>', { status: 200 }));

    await expectSearchError(searchCommunes('alb', { fetch }), 'reponse-invalide', MESSAGES.reponseInvalide);
  });

  it("explique une réponse qui n'est pas une liste", async () => {
    const fetch = fakeFetch(() => jsonResponse({ message: 'oups' }));

    await expectSearchError(searchCommunes('alb', { fetch }), 'reponse-invalide', MESSAGES.reponseInvalide);
  });

  it('abandonne une requête trop longue', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );

    const search = searchCommunes('alb', { fetch, timeoutMs: 5000 });
    const assertion = expectSearchError(search, 'delai-depasse', MESSAGES.delaiDepasse);
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
  });

  it("propage l'annulation demandée par l'appelant, sans la confondre avec une panne", async () => {
    const controller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );

    const search = searchCommunes('alb', { fetch, signal: controller.signal });
    controller.abort();

    const error = await search.catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);
    expect(error).not.toBeInstanceOf(CommuneSearchError);
  });

  it("n'appelle pas le service si la recherche est déjà annulée", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = fakeFetch(() => jsonResponse(RESPONSE_ALB));

    const error = await searchCommunes('alb', { fetch, signal: controller.signal }).catch((e: unknown) => e);

    expect(isAbortError(error)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('fetchCommune', () => {
  it('récupère Albi avec son contour GeoJSON', async () => {
    const fetch = fakeFetch(() => jsonResponse(RESPONSE_ALBI_DETAIL));

    const albi = await fetchCommune('81004', { fetch });

    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.pathname).toBe('/communes/81004');
    expect(url.searchParams.get('fields')).toContain('contour');
    expect(albi.nom).toBe('Albi');
    expect(albi.contour?.type).toBe('Polygon');
    expect(albi.contour?.coordinates[0]?.[0]).toEqual([2.117258, 43.897583]);
  });

  it('signale une commune inconnue (HTTP 404)', async () => {
    const fetch = fakeFetch(() => jsonResponse({ code: 404, message: 'Commune non trouvée' }, 404));

    await expectSearchError(fetchCommune('99999', { fetch }), 'commune-introuvable', MESSAGES.communeIntrouvable);
  });
});

describe('completeCommune', () => {
  it('ajoute le contour à une suggestion', async () => {
    const suggestion = parseCommune(RESPONSE_ALB[0]);
    if (!suggestion) throw new Error('fixture invalide');
    const fetch = fakeFetch(() => jsonResponse(RESPONSE_ALBI_DETAIL));

    const albi = await completeCommune(suggestion, { fetch });

    expect(albi.contour).toBeDefined();
    expect(albi.codeInsee).toBe('81004');
  });

  it('garde la suggestion sans contour si le service est en panne', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const suggestion = parseCommune(RESPONSE_ALB[0]);
    if (!suggestion) throw new Error('fixture invalide');
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });

    await expect(completeCommune(suggestion, { fetch })).resolves.toBe(suggestion);
  });
});

describe('parseCommune', () => {
  it("calcule l'emprise depuis le contour quand la bbox manque", () => {
    const { bbox: _bbox, ...raw } = RESPONSE_ALBI_DETAIL;

    const albi = parseCommune(raw);

    expect(albi?.emprise).toEqual({ minLon: 2.052789, minLat: 43.897583, maxLon: 2.211823, maxLat: 43.96959 });
  });

  it('accepte un contour MultiPolygon et un département sans nom', () => {
    const commune = parseCommune({
      nom: 'Île-aux-Moines',
      code: '56087',
      codeDepartement: '56',
      centre: { type: 'Point', coordinates: [-2.85, 47.6] },
      contour: {
        type: 'MultiPolygon',
        coordinates: [
          [[[-2.9, 47.5], [-2.8, 47.5], [-2.8, 47.6], [-2.9, 47.5]]],
          [[[-2.7, 47.7], [-2.6, 47.7], [-2.6, 47.8], [-2.7, 47.7]]],
        ],
      },
    });

    expect(commune?.departement).toEqual({ code: '56' });
    expect(commune?.codesPostaux).toEqual([]);
    expect(commune?.population).toBeUndefined();
    expect(commune?.contour?.type).toBe('MultiPolygon');
    expect(commune?.emprise).toEqual({ minLon: -2.9, minLat: 47.5, maxLon: -2.6, maxLat: 47.8 });
    expect(describeCommune(commune as Commune)).toBe('56');
  });
});

describe('présentation', () => {
  it('décrit Albi avec département, code postal et population', () => {
    const albi = parseCommune(RESPONSE_ALB[0]) as Commune;
    // Intl sépare les milliers par une espace insécable fine.
    expect(describeCommune(albi).replace(/\s/g, ' ')).toBe('Tarn (81) · 81000 · 51 290 hab.');
  });

  it('abrège les longues listes de codes postaux', () => {
    expect(formatCodesPostaux(['81000'])).toBe('81000');
    expect(formatCodesPostaux(['1', '2', '3'])).toBe('1, 2, 3');
    const marseille = Array.from({ length: 16 }, (_, i) => String(13001 + i));
    expect(formatCodesPostaux(marseille)).toBe('13001, 13002 +14');
  });
});
