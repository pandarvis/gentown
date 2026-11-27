import { describe, expect, it, vi } from 'vitest';
import { bboxToLambert93, createLocalFrame } from '../../geo/localFrame';
import { RESPONSE_ALBI_CENTRE, ZONE_ALBI_CENTRE } from './batiment.fixtures';
import { signedArea } from './geometry';
import { DEFAULT_HEIGHT_M } from './height';
import { buildingsFromFeatures, loadBuildings, type BuildingsResult } from './index';
import type { Building } from './types';

const CATHEDRALE = 'BATIMENT0000000339387174';
const COUR_INTERIEURE = 'BATIMENT0000000339382305';
const SANS_HAUTEUR = 'BATIMENT0000000339375398';
const MULTIPOLYGONE = 'BATIMENT0000000339375503';

type RawFeature = (typeof RESPONSE_ALBI_CENTRE.features)[number];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function rawFeature(id: string): RawFeature {
  return clone(RESPONSE_ALBI_CENTRE.features.find((f) => f.properties.cleabs === id)!);
}

function fakeWfs(body: unknown = RESPONSE_ALBI_CENTRE) {
  return vi.fn<typeof globalThis.fetch>(
    async () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  );
}

async function loadAlbi(): Promise<{ result: BuildingsResult; byId: Map<string, Building> }> {
  const result = await loadBuildings(ZONE_ALBI_CENTRE, { fetch: fakeWfs() });
  return { result, byId: new Map(result.buildings.map((b) => [b.id, b])) };
}

describe('loadBuildings (réponses WFS enregistrées, centre d’Albi)', () => {
  it('interroge le service sur l’emprise Lambert-93 de la zone', async () => {
    const fetch = fakeWfs();
    await loadBuildings(ZONE_ALBI_CENTRE, { fetch });
    const bbox = new URL(String(fetch.mock.calls[0]![0])).searchParams.get('BBOX')!.split(',');
    const expected = bboxToLambert93(ZONE_ALBI_CENTRE);
    expect(bbox[4]).toBe('EPSG:2154');
    expect(bbox.slice(0, 4).map(Number)).toEqual(
      [expected.minX, expected.minY, expected.maxX, expected.maxY].map((v) => Math.round(v * 100) / 100),
    );
  });

  it('garde les 10 bâtiments de la zone, dans le repère local de la zone', async () => {
    const { result } = await loadAlbi();
    expect(result.stats).toEqual({
      received: 10,
      kept: 10,
      outsideZone: 0,
      planned: 0,
      invalid: 0,
      heightEstimated: 1,
    });
    expect(result.frame.origin).toEqual(createLocalFrame(ZONE_ALBI_CENTRE).origin);
    for (const building of result.buildings) {
      expect(Math.abs(building.bounds.minX)).toBeLessThan(500);
      expect(Math.abs(building.bounds.maxY)).toBeLessThan(600);
    }
  });

  it('lit la cathédrale Sainte-Cécile : monument de 38,3 m, 114 m × 36 m au sol', async () => {
    const { byId } = await loadAlbi();
    const cathedrale = byId.get(CATHEDRALE)!;
    expect(cathedrale).toMatchObject({
      nature: 'Eglise',
      usage1: 'Religieux',
      usage2: null,
      category: 'monument',
      height: 38.3,
      heightEstimated: false,
      heightSource: 'bdtopo',
      floors: null,
      lightweight: false,
      altitudes: { groundMin: 170.6, groundMax: null, roofMin: 208.9, roofMax: null },
    });
    expect(cathedrale.footprint).toHaveLength(1);
    expect(cathedrale.footprint[0]!.outer).toHaveLength(53); // 54 sommets, fermeture retirée
    expect(cathedrale.bounds.maxX - cathedrale.bounds.minX).toBeCloseTo(113.8, 0);
    expect(cathedrale.bounds.maxY - cathedrale.bounds.minY).toBeCloseTo(35.5, 0);
    expect(cathedrale.area).toBeCloseTo(3408, -1);
  });

  it('garde la cour intérieure d’un bâtiment comme trou, orienté en sens horaire', async () => {
    const { byId } = await loadAlbi();
    const building = byId.get(COUR_INTERIEURE)!;
    expect(building.footprint).toHaveLength(1);
    const [polygon] = building.footprint;
    expect(polygon!.holes).toHaveLength(1);
    expect(signedArea(polygon!.outer)).toBeGreaterThan(0);
    expect(signedArea(polygon!.holes[0]!)).toBeLessThan(0);
    expect(building.area).toBeCloseTo(Math.abs(signedArea(polygon!.outer)) - Math.abs(signedArea(polygon!.holes[0]!)), 6);
  });

  it('aplatit un multipolygone en un seul bâtiment à deux polygones', async () => {
    const { byId } = await loadAlbi();
    const building = byId.get(MULTIPOLYGONE)!;
    expect(building.footprint).toHaveLength(2);
    expect(building.footprint.every((p) => p.holes.length === 0 && signedArea(p.outer) > 0)).toBe(true);
    expect(building).toMatchObject({ category: 'maison', height: 5.1, floors: 2 });
  });

  it('estime la hauteur manquante et le signale', async () => {
    const { byId } = await loadAlbi();
    expect(byId.get(SANS_HAUTEUR)).toMatchObject({
      height: DEFAULT_HEIGHT_M,
      heightEstimated: true,
      heightSource: 'defaut',
      floors: null,
      altitudes: { groundMin: 157.3, groundMax: null, roofMin: null, roofMax: null },
    });
  });

  it('range chaque bâtiment dans une catégorie préliminaire', async () => {
    const { result } = await loadAlbi();
    expect(Object.fromEntries(result.buildings.map((b) => [b.id, b.category]))).toEqual({
      BATIMENT0000000339387174: 'monument', // Eglise : cathédrale Sainte-Cécile
      BATIMENT0000000051926497: 'monument', // Tour, donjon
      BATIMENT0000000339382305: 'immeuble', // résidentiel, 3 étages
      BATIMENT0000000339375398: 'maison', // indifférencié, hauteur et étages inconnus
      BATIMENT0000000339393816: 'maison', // résidentiel, 2 étages
      BATIMENT0000000339385284: 'immeuble', // résidentiel, 5 étages
      BATIMENT0000000339394101: 'immeuble', // commerce et logements, 3 étages
      BATIMENT0000000339381863: 'autre', // annexe, construction légère
      BATIMENT0000000339386921: 'immeuble', // indifférencié, 16,5 m
      BATIMENT0000000339375503: 'maison', // résidentiel, 2 étages (multipolygone)
    });
  });

  it('accepte un repère partagé avec les autres données', async () => {
    const frame = createLocalFrame(ZONE_ALBI_CENTRE);
    const result = await loadBuildings(ZONE_ALBI_CENTRE, { fetch: fakeWfs(), frame });
    expect(result.frame).toBe(frame);
  });

  it('refuse une zone invalide sans interroger le service', async () => {
    const fetch = fakeWfs();
    await expect(loadBuildings({ west: 2.2, south: 43.9, east: 2.1, north: 44 }, { fetch })).rejects.toThrow(RangeError);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('buildingsFromFeatures', () => {
  const frame = createLocalFrame(ZONE_ALBI_CENTRE);

  /** Décale un bâtiment de `dx` mètres vers l'est (Lambert-93). */
  function shifted(id: string, dx: number): RawFeature {
    const feature = rawFeature(id);
    for (const polygon of feature.geometry.coordinates) {
      for (const ring of polygon) {
        for (const position of ring) position[0] = position[0]! + dx;
      }
    }
    return feature;
  }

  it('écarte les bâtiments hors de la zone, garde ceux à cheval sans les découper', () => {
    const cathedrale = rawFeature(CATHEDRALE);
    const halfWidth = frame.fromLonLat({ lon: ZONE_ALBI_CENTRE.east, lat: frame.origin.lat }).x;
    // La cathédrale (x de -1 à 113 m) décalée pour chevaucher le bord est, puis pour en sortir.
    const straddling = shifted(CATHEDRALE, halfWidth - 50);
    straddling.properties.cleabs = 'A_CHEVAL';
    const outside = shifted(CATHEDRALE, halfWidth + 20);
    outside.properties.cleabs = 'DEHORS';

    const { buildings, stats } = buildingsFromFeatures([cathedrale, straddling, outside], frame);

    expect(buildings.map((b) => b.id)).toEqual([CATHEDRALE, 'A_CHEVAL']);
    expect(stats).toMatchObject({ received: 3, kept: 2, outsideZone: 1 });
    const kept = buildings[1]!;
    expect(kept.footprint[0]!.outer).toHaveLength(53);
    expect(kept.bounds.maxX).toBeGreaterThan(halfWidth + 50);
    expect(kept.area).toBeCloseTo(buildings[0]!.area, 3);
  });

  it('écarte les bâtiments en projet et les objets illisibles, sans échouer', () => {
    const projet = rawFeature(CATHEDRALE);
    projet.properties.etat_de_l_objet = 'En projet';
    const sansGeometrie = { ...rawFeature(SANS_HAUTEUR), geometry: null };
    const sansIdentifiant = { type: 'Feature', geometry: rawFeature(SANS_HAUTEUR).geometry, properties: {} };

    const { buildings, stats } = buildingsFromFeatures(
      [projet, sansGeometrie, sansIdentifiant, 'pas un objet', rawFeature(SANS_HAUTEUR)],
      frame,
    );

    expect(buildings.map((b) => b.id)).toEqual([SANS_HAUTEUR]);
    expect(stats).toEqual({ received: 5, kept: 1, outsideZone: 0, planned: 1, invalid: 3, heightEstimated: 1 });
  });

  it('prend l’identifiant de l’objet WFS si `cleabs` manque, et estime la hauteur par les étages', () => {
    const feature = rawFeature(SANS_HAUTEUR);
    const properties: Record<string, unknown> = { ...feature.properties, nombre_d_etages: 4 };
    delete properties.cleabs;
    const { buildings } = buildingsFromFeatures([{ ...feature, properties }], frame);
    expect(buildings[0]).toMatchObject({
      id: 'batiment.7011797',
      height: 12,
      heightEstimated: true,
      heightSource: 'etages',
      floors: 4,
      category: 'immeuble',
    });
  });
});
