import { describe, expect, it, vi } from 'vitest';
import type { LocalBBox, LocalPoint } from '../../geo/types';
import { createLocalFrame, localBounds } from '../../geo/localFrame';
import { polygonArea, signedArea } from './geometry';
import { OSM_ATTRIBUTION, OSM_ATTRIBUTION_URL, OsmError, buildOsmData, loadOsmData } from './index';
import { RESPONSE_ALBI, RESPONSE_TARN_INCOMPLETE, ZONE_ALBI } from './overpass.fixtures';
import type { OsmRoad, OsmWaterArea, OsmWaterLine } from './types';

const frame = createLocalFrame(ZONE_ALBI);
const clip = localBounds(frame);
const data = buildOsmData(RESPONSE_ALBI, frame);

/** Découpe de Sutherland-Hodgman : juste pour l'aire, sert d'oracle indépendant. */
function sutherlandHodgmanArea(ring: readonly LocalPoint[], r: LocalBBox): number {
  const edges: [(p: LocalPoint) => boolean, (a: LocalPoint, b: LocalPoint) => LocalPoint][] = [
    [(p) => p.x >= r.minX, (a, b) => at(a, b, (r.minX - a.x) / (b.x - a.x))],
    [(p) => p.x <= r.maxX, (a, b) => at(a, b, (r.maxX - a.x) / (b.x - a.x))],
    [(p) => p.y >= r.minY, (a, b) => at(a, b, (r.minY - a.y) / (b.y - a.y))],
    [(p) => p.y <= r.maxY, (a, b) => at(a, b, (r.maxY - a.y) / (b.y - a.y))],
  ];
  const at = (a: LocalPoint, b: LocalPoint, t: number): LocalPoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  let out = [...ring];
  for (const [inside, cut] of edges) {
    const input = out;
    out = [];
    input.forEach((b, i) => {
      const a = input[(i + input.length - 1) % input.length]!;
      if (inside(b)) {
        if (!inside(a)) out.push(cut(a, b));
        out.push(b);
      } else if (inside(a)) {
        out.push(cut(a, b));
      }
    });
  }
  return Math.abs(signedArea(out));
}

const lonLatRing = (...coords: [number, number][]): LocalPoint[] =>
  coords.map(([lat, lon]) => frame.fromLonLat({ lon, lat }));

function expectInsideClip(points: readonly LocalPoint[]): void {
  for (const p of points) {
    expect(p.x).toBeGreaterThanOrEqual(clip.minX);
    expect(p.x).toBeLessThanOrEqual(clip.maxX);
    expect(p.y).toBeGreaterThanOrEqual(clip.minY);
    expect(p.y).toBeLessThanOrEqual(clip.maxY);
  }
}

const road = (osmId: string): OsmRoad[] => data.roads.filter((r) => r.osmId === osmId);

describe('buildOsmData : le Tarn (multipolygone en plusieurs morceaux, qui déborde)', () => {
  const tarn = data.water.filter((w): w is OsmWaterArea => w.osmId === 'relation/1364862');

  it('donne une seule surface d’eau, fermée, orientée, avec l’îlot intérieur pour trou', () => {
    expect(tarn).toHaveLength(1);
    const [river] = tarn;
    expect(river).toMatchObject({ category: 'eau', shape: 'surface', type: 'river' });
    expect(river!.tags.natural).toBe('water');
    expect(signedArea(river!.polygon.outer)).toBeGreaterThan(0);
    expect(river!.polygon.holes).toHaveLength(1);
    expect(signedArea(river!.polygon.holes[0]!)).toBeLessThan(0);
    expectInsideClip(river!.polygon.outer);
  });

  it('touche les bords ouest et est de la zone (découpe à la limite)', () => {
    const outer = tarn[0]!.polygon.outer;
    expect(outer.some((p) => p.x === clip.minX)).toBe(true);
    expect(outer.some((p) => p.x === clip.maxX)).toBe(true);
  });

  it('a l’aire attendue : bande découpée moins les deux îlots (dont un coupé par le bord)', () => {
    const band = lonLatRing(
      [43.9285, 2.138], [43.9284, 2.141], [43.9286, 2.144], [43.9287, 2.147],
      [43.9301, 2.147], [43.93, 2.144], [43.9299, 2.141], [43.93, 2.138],
    );
    const islet = lonLatRing([43.9291, 2.1415], [43.929, 2.1425], [43.9293, 2.143], [43.9294, 2.142]);
    const edgeIslet = lonLatRing([43.9292, 2.1445], [43.9291, 2.1455], [43.9293, 2.1458], [43.9296, 2.1452]);
    const expected =
      sutherlandHodgmanArea(band, clip) - sutherlandHodgmanArea(islet, clip) - sutherlandHodgmanArea(edgeIslet, clip);
    expect(polygonArea(tarn[0]!.polygon)).toBeCloseTo(expected, 3);
    expect(expected).toBeGreaterThan(50_000); // ≈ 400 m × 150 m
  });

  it('signale un multipolygone incomplet sans planter', () => {
    const partial = buildOsmData(RESPONSE_TARN_INCOMPLETE, frame);
    expect(partial.water).toEqual([]);
    expect(partial.warnings.join('\n')).toContain('relation 1364862');
    expect(partial.warnings.join('\n')).toContain('non fermé');
    // Les îlots ne deviennent pas de l'eau quand l'extérieur manque.
    expect(partial.warnings.join('\n')).toContain('trou sans anneau extérieur');
  });
});

describe('buildOsmData : routes', () => {
  it('garde le Pont Vieux, pont, avec sa largeur tirée de lanes', () => {
    const [pont, ...rest] = road('way/34007318');
    expect(rest).toEqual([]);
    expect(pont).toMatchObject({
      category: 'route',
      shape: 'ligne',
      type: 'tertiary',
      name: 'Pont Vieux',
      bridge: true,
      tunnel: false,
      steps: false,
      layer: 1,
      widthSource: 'lanes',
    });
    expect(pont!.width).toBeCloseTo(3.25);
    expect(pont!.tags.wikidata).toBe('Q3396772');
    // Du sud au nord, environ 335 m.
    const [a, b] = pont!.line;
    expect(b!.y - a!.y).toBeGreaterThan(300);
  });

  it('coupe en deux morceaux une rue qui sort de la zone puis y revient', () => {
    const pieces = road('way/35000001');
    expect(pieces).toHaveLength(2);
    for (const piece of pieces) {
      expect(piece.name).toBe('Rue de la Visitation');
      expectInsideClip(piece.line);
      expect(piece.line.some((p) => p.x === clip.minX)).toBe(true);
    }
  });

  it('repère les escaliers et lit une largeur à virgule', () => {
    expect(road('way/653712359')[0]).toMatchObject({ steps: true, tunnel: true, type: 'steps' });
    expect(road('way/1437022380')[0]).toMatchObject({ width: 3.5, widthSource: 'width' });
  });

  it('ignore ascenseurs et places piétonnes en surface', () => {
    expect(road('way/1000000001')).toEqual([]);
    expect(road('way/1000000002')).toEqual([]);
    expect(data.roads).toHaveLength(5);
  });
});

describe('buildOsmData : eau linéaire et surfaces simples', () => {
  it('coupe le Tarn en ligne à la zone, avec sa largeur type', () => {
    const lines = data.water.filter((w): w is OsmWaterLine => w.shape === 'ligne');
    const tarn = lines.find((w) => w.osmId === 'way/322969627');
    expect(tarn).toMatchObject({ category: 'eau', type: 'river', name: 'Le Tarn', width: 20, widthSource: 'type' });
    expect(tarn!.line[0]!.x).toBe(clip.minX);
    expect(tarn!.line[tarn!.line.length - 1]!.x).toBe(clip.maxX);
    const stream = lines.find((w) => w.osmId === 'way/382641380');
    expect(stream).toMatchObject({ type: 'stream', name: 'Ruisseau de Caussels' });
    expect(stream!.line[0]!.y).toBe(clip.maxY);
  });

  it('garde le bassin comme surface d’eau', () => {
    const pond = data.water.find((w) => w.osmId === 'way/260816265');
    expect(pond).toMatchObject({ shape: 'surface', type: 'pond' });
  });

  it('compte les objets d’eau par forme', () => {
    expect(data.water.filter((w) => w.shape === 'surface')).toHaveLength(2);
    expect(data.water.filter((w) => w.shape === 'ligne')).toHaveLength(2);
  });
});

describe('buildOsmData : végétation', () => {
  it('découpe le parc qui déborde au sud', () => {
    const park = data.vegetation.find((v) => v.osmId === 'way/38880845');
    expect(park).toMatchObject({ category: 'vegetation', shape: 'surface', type: 'park', name: 'Jardin National' });
    if (park?.shape !== 'surface') throw new Error('surface attendue');
    expectInsideClip(park.polygon.outer);
    expect(park.polygon.outer.some((p) => p.y === clip.minY)).toBe(true);
    const whole = lonLatRing([43.9265, 2.1435], [43.9265, 2.1445], [43.9274, 2.1445], [43.9274, 2.1435]);
    expect(polygonArea(park.polygon)).toBeCloseTo(sutherlandHodgmanArea(whole, clip), 3);
    expect(polygonArea(park.polygon)).toBeLessThan(Math.abs(signedArea(whole)));
  });

  it('garde la pelouse et les arbres de la zone, avec leur hauteur', () => {
    expect(data.vegetation.find((v) => v.osmId === 'way/1000000003')).toMatchObject({ type: 'grass' });
    const trees = data.vegetation.filter((v) => v.shape === 'point');
    expect(trees.map((t) => t.osmId).sort()).toEqual(['node/2663757933', 'node/2663757938']);
    expect(trees.find((t) => t.osmId === 'node/2663757938')).toMatchObject({ type: 'tree', height: 12 });
  });

  it('n’a aucune anomalie sur la réponse complète', () => {
    expect(data.warnings).toEqual([]);
    expect(data.clip).toEqual(clip);
  });
});

describe('buildOsmData : réponses mal formées', () => {
  it.each([null, {}, { elements: 'x' }, { elements: [{ type: 'node', id: 1 }] }, { elements: [{ type: 'way', id: 1 }] }])(
    'refuse %j',
    (response) => {
      expect(() => buildOsmData(response, frame)).toThrow(OsmError);
    },
  );

  it('ignore un chemin dont un nœud manque, avec une anomalie', () => {
    const result = buildOsmData(
      { elements: [{ type: 'way', id: 5, nodes: [1, 2], tags: { highway: 'residential' } }] },
      frame,
    );
    expect(result.roads).toEqual([]);
    expect(result.warnings).toHaveLength(1);
  });
});

describe('loadOsmData', () => {
  it('fait une seule requête et renvoie les objets en mètres locaux', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify(RESPONSE_ALBI)));
    const result = await loadOsmData(ZONE_ALBI, { fetch });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result).toEqual(data);
  });
});

describe('attribution', () => {
  it('fournit le texte et le lien de la licence ODbL', () => {
    expect(OSM_ATTRIBUTION).toContain('OpenStreetMap');
    expect(OSM_ATTRIBUTION_URL).toBe('https://www.openstreetmap.org/copyright');
  });
});
