import { describe, expect, it, vi } from 'vitest';
import { createLocalFrame, zoneSize } from '../../geo/localFrame';
import type { GeoBBox } from '../../geo/types';
import { zoneAround } from '../../geo/zone';
import { buildOsmData } from './osmData';
import { RESPONSE_ALBI, RESPONSE_RUNTIME_ERROR, TARN_RELATION, ZONE_ALBI } from './overpass.fixtures';
import { OVERPASS_FALLBACK_URL, OVERPASS_PRIMARY_URL, OsmError } from './overpass';
import { fetchOverpassZone, mergeOverpassResponses, OVERPASS_PART_MAX_SIDE_M, splitBBox } from './split';

const CATHEDRALE = { lon: 2.142778, lat: 43.928611 };

type Element = Record<string, unknown> & { type: string; id: number };

/** Emprise `[bbox:sud,ouest,nord,est]` d'une requête Overpass. */
function queryBBox(query: string): GeoBBox {
  const match = /\[bbox:([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\]/.exec(query);
  if (!match) throw new Error(`Requête sans emprise : ${query}`);
  const [south, west, north, east] = match.slice(1).map(Number) as [number, number, number, number];
  return { west, south, east, north };
}

/**
 * Faux serveur Overpass qui rejoue `RESPONSE_ALBI` comme le vrai : `out body` donne les
 * objets étiquetés qui touchent l'emprise (un nœud dedans, un chemin dont un nœud est
 * dedans, une relation dont un chemin membre touche l'emprise) ; `>; out skel qt;`
 * ajoute, sans étiquettes, tous les chemins et nœuds qui les composent, même dehors.
 */
function overpassAnswer(bbox: GeoBBox): { elements: Element[] } {
  const all = RESPONSE_ALBI.elements as Element[];
  const nodes = new Map(all.filter((e) => e.type === 'node').map((e) => [e.id, e]));
  const ways = new Map(all.filter((e) => e.type === 'way').map((e) => [e.id, e]));
  const inside = (id: number): boolean => {
    const n = nodes.get(id)!;
    const lat = n.lat as number;
    const lon = n.lon as number;
    return lon >= bbox.west && lon <= bbox.east && lat >= bbox.south && lat <= bbox.north;
  };
  const wayTouches = (way: Element): boolean => (way.nodes as number[]).some(inside);
  const members = (relation: Element): Element[] =>
    (relation.members as { type: string; ref: number }[]).filter((m) => m.type === 'way').map((m) => ways.get(m.ref)!);

  const found = all.filter((e) => {
    if (e.tags === undefined) return false;
    if (e.type === 'node') return inside(e.id);
    if (e.type === 'way') return wayTouches(e);
    return members(e).some(wayTouches);
  });
  const down = new Map<string, Element>();
  const addWay = (way: Element): void => {
    down.set(`way/${way.id}`, { type: 'way', id: way.id, nodes: way.nodes });
    for (const id of way.nodes as number[]) {
      const n = nodes.get(id)!;
      down.set(`node/${id}`, { type: 'node', id, lat: n.lat, lon: n.lon });
    }
  };
  for (const e of found) {
    if (e.type === 'way') addWay(e);
    if (e.type === 'relation') members(e).forEach(addWay);
  }
  return { elements: [...found, ...[...down.values()].filter((e) => e.type === 'way'), ...[...down.values()].filter((e) => e.type === 'node')] };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** `fetch` simulé : la zone entière reçoit `whole`, chaque partie la réponse du faux serveur. */
function fakeOverpass(whole: (bbox: GeoBBox) => Response, zone: GeoBBox) {
  const calls: { url: string; bbox: GeoBBox }[] = [];
  const fetchFn = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const query = new URLSearchParams(String(init?.body)).get('data')!;
    const bbox = queryBBox(query);
    calls.push({ url: String(input), bbox });
    const isWhole =
      Math.abs(bbox.west - zone.west) < 1e-7 &&
      Math.abs(bbox.east - zone.east) < 1e-7 &&
      Math.abs(bbox.south - zone.south) < 1e-7 &&
      Math.abs(bbox.north - zone.north) < 1e-7;
    return isWhole ? whole(bbox) : json(overpassAnswer(bbox));
  });
  return { fetch: fetchFn, calls };
}

/** Objets OSM rangés dans un ordre stable, pour comparer deux lectures. */
function sorted<T extends { osmId: string }>(items: readonly T[]): string[] {
  return items.map((item) => JSON.stringify(item)).sort();
}

describe('splitBBox', () => {
  it('ne découpe pas une zone de 3 km ou moins', () => {
    const zone = zoneAround(CATHEDRALE, 3_000, 3_000);
    expect(splitBBox(zone)).toEqual([zone]);
    expect(splitBBox(zoneAround(CATHEDRALE, 3_000.4, 1_000))).toHaveLength(1);
    expect(splitBBox(ZONE_ALBI)).toEqual([ZONE_ALBI]);
  });

  it('découpe une zone de 6 km × 6 km en 4 parties de 3 km, qui se touchent exactement', () => {
    const zone = zoneAround(CATHEDRALE, 6_000, 6_000);
    const parts = splitBBox(zone);
    expect(parts).toHaveLength(4);
    for (const part of parts) {
      const size = zoneSize(part);
      // À quelques décimètres près : les méridiens se rapprochent vers le nord.
      expect(size.width).toBeLessThan(OVERPASS_PART_MAX_SIDE_M + 1);
      expect(size.height).toBeLessThan(OVERPASS_PART_MAX_SIDE_M + 1);
    }
    // Du nord-ouest au sud-est : NO, NE, SO, SE.
    const [nw, ne, sw, se] = parts as [GeoBBox, GeoBBox, GeoBBox, GeoBBox];
    expect(nw.west).toBe(zone.west);
    expect(nw.north).toBe(zone.north);
    expect(se.east).toBe(zone.east);
    expect(se.south).toBe(zone.south);
    expect(nw.east).toBe(ne.west);
    expect(sw.east).toBe(se.west);
    expect(nw.south).toBe(sw.north);
    expect(ne.south).toBe(se.north);
    // Aire totale : celle de la zone.
    const area = parts.reduce((sum, p) => sum + (p.east - p.west) * (p.north - p.south), 0);
    expect(area).toBeCloseTo((zone.east - zone.west) * (zone.north - zone.south), 12);
  });

  it('découpe selon chaque côté : 5 km × 2 km donne 2 parties côte à côte', () => {
    const parts = splitBBox(zoneAround(CATHEDRALE, 5_000, 2_000));
    expect(parts).toHaveLength(2);
    expect(parts[0]!.north).toBe(parts[1]!.north);
    expect(parts[0]!.east).toBe(parts[1]!.west);
  });

  it('refuse un côté de partie invalide', () => {
    expect(() => splitBBox(ZONE_ALBI, 0)).toThrow(RangeError);
    expect(() => splitBBox(ZONE_ALBI, Number.NaN)).toThrow(RangeError);
  });
});

describe('mergeOverpassResponses', () => {
  it('garde chaque objet une seule fois, avec ses étiquettes, quel que soit l’ordre', () => {
    const tagged = { type: 'way', id: 1, nodes: [10, 11], tags: { highway: 'residential' } };
    const skel = { type: 'way', id: 1, nodes: [10, 11] };
    const n10 = { type: 'node', id: 10, lat: 43.9, lon: 2.1 };
    const n11 = { type: 'node', id: 11, lat: 43.91, lon: 2.11 };
    const merged = mergeOverpassResponses([
      { elements: [skel, n10] },
      { elements: [n10, tagged, n11] },
    ]);
    expect(merged.elements).toEqual([tagged, n10, n11]);
  });

  it('ne garde qu’une relation, la plus complète', () => {
    const partial = { ...TARN_RELATION, members: (TARN_RELATION.members as unknown[]).slice(0, 2) };
    const merged = mergeOverpassResponses([{ elements: [partial] }, { elements: [TARN_RELATION] }, { elements: [partial] }]);
    expect(merged.elements).toEqual([TARN_RELATION]);
  });

  it('un nœud et un chemin de même numéro restent deux objets distincts', () => {
    const merged = mergeOverpassResponses([
      { elements: [{ type: 'node', id: 5, lat: 0, lon: 0 }] },
      { elements: [{ type: 'way', id: 5, nodes: [] }] },
    ]);
    expect(merged.elements).toHaveLength(2);
  });

  it('refuse une réponse mal formée', () => {
    expect(() => mergeOverpassResponses([{ elements: [] }, { remark: 'rien' }])).toThrow(OsmError);
    expect(() => mergeOverpassResponses([{ elements: [{ id: 1 }] }])).toThrow(OsmError);
  });
});

describe('fetchOverpassZone', () => {
  it('petite zone : une seule requête, comme avant (secours après un 502), sans avancement', async () => {
    let call = 0;
    const fetchFn = vi.fn<typeof globalThis.fetch>(async () => (call++ === 0 ? json({}, 502) : json(RESPONSE_ALBI)));
    const onProgress = vi.fn();
    const response = await fetchOverpassZone(ZONE_ALBI, { fetch: fetchFn, onProgress, pauseMs: 0 });
    expect(response).toEqual(RESPONSE_ALBI);
    expect(fetchFn.mock.calls.map((c) => String(c[0]))).toEqual([OVERPASS_PRIMARY_URL, OVERPASS_FALLBACK_URL]);
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('grande zone : une seule requête si la zone entière passe', async () => {
    const zone = zoneAround(CATHEDRALE, 6_000, 6_000);
    const { fetch, calls } = fakeOverpass(() => json(RESPONSE_ALBI), zone);
    const onProgress = vi.fn();
    expect(await fetchOverpassZone(zone, { fetch, onProgress, pauseMs: 0 })).toEqual(RESPONSE_ALBI);
    expect(calls).toHaveLength(1);
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('grande zone trop lourde : découpe tout de suite (sans l’instance de secours) et fusionne', async () => {
    // Zone de test d'environ 400 m × 445 m, découpée en parties de 250 m : 2 × 2.
    const { fetch, calls } = fakeOverpass(() => json(RESPONSE_RUNTIME_ERROR), ZONE_ALBI);
    const onProgress = vi.fn();
    const merged = await fetchOverpassZone(ZONE_ALBI, { fetch, onProgress, pauseMs: 0, partMaxSide: 250 });

    expect(calls).toHaveLength(5);
    expect(calls[0]!.url).toBe(OVERPASS_PRIMARY_URL);
    expect(calls.slice(1).every((c) => c.url === OVERPASS_PRIMARY_URL)).toBe(true);
    expect(onProgress.mock.calls).toEqual([
      [0, 4],
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);

    // Chaque objet une seule fois : la relation du Tarn, touchée par plusieurs parties, aussi.
    const elements = (merged as { elements: Element[] }).elements;
    const keys = elements.map((e) => `${e.type}/${e.id}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(elements.filter((e) => e.type === 'relation')).toEqual([TARN_RELATION]);

    // La lecture de la réponse fusionnée donne exactement les mêmes objets que la réponse
    // d'une seule requête : multipolygone du Tarn entier (îlots compris), routes, arbres.
    const frame = createLocalFrame(ZONE_ALBI);
    const fromParts = buildOsmData(merged, frame);
    const fromWhole = buildOsmData(RESPONSE_ALBI, frame);
    expect(fromParts.warnings).toEqual([]);
    expect(sorted(fromParts.water)).toEqual(sorted(fromWhole.water));
    expect(sorted(fromParts.roads)).toEqual(sorted(fromWhole.roads));
    expect(sorted(fromParts.vegetation)).toEqual(sorted(fromWhole.vegetation));
    const tarn = fromParts.water.filter((w) => w.osmId === 'relation/1364862');

    expect(tarn).toHaveLength(1);
    expect(tarn[0]).toMatchObject({ shape: 'surface', type: 'river' });
    expect(tarn[0]!.shape === 'surface' && tarn[0]!.polygon.holes).toHaveLength(1);
  });

  it('ne découpe pas quand le serveur est surchargé : l’erreur est rendue telle quelle', async () => {
    const zone = zoneAround(CATHEDRALE, 6_000, 6_000);
    const { fetch, calls } = fakeOverpass(() => json({}, 504), zone);
    const error = await fetchOverpassZone(zone, { fetch, pauseMs: 0 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OsmError);
    expect((error as OsmError).kind).toBe('serveur-surcharge');
    expect(calls.map((c) => c.url)).toEqual([OVERPASS_PRIMARY_URL, OVERPASS_FALLBACK_URL]);
  });

  it('une partie en échec fait échouer le tout, avec toutes les tentatives', async () => {
    let call = 0;
    const fetchFn = vi.fn<typeof globalThis.fetch>(async () => {
      call++;
      if (call === 1) return json(RESPONSE_RUNTIME_ERROR);
      if (call === 2) return json({ elements: [] });
      return json({}, 429);
    });
    const error = await fetchOverpassZone(ZONE_ALBI, { fetch: fetchFn, pauseMs: 0, partMaxSide: 250 }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(OsmError);
    expect((error as OsmError).kind).toBe('trop-de-requetes');
    expect((error as OsmError).attempts.map((a) => a.kind)).toEqual([
      'requete-trop-lourde',
      'trop-de-requetes',
      'trop-de-requetes',
    ]);
    // Zone entière, partie 1, puis partie 2 sur les deux instances : on s'arrête là.
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it('s’arrête pendant la pause entre deux parties si le chargement est annulé', async () => {
    const controller = new AbortController();
    const { fetch, calls } = fakeOverpass(() => json(RESPONSE_RUNTIME_ERROR), ZONE_ALBI);
    const promise = fetchOverpassZone(ZONE_ALBI, {
      fetch,
      signal: controller.signal,
      pauseMs: 60_000,
      partMaxSide: 250,
      onProgress: (done) => {
        if (done === 1) controller.abort();
      },
    });
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(2);
  });
});
