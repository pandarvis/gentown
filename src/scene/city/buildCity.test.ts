import { Mesh, MeshStandardMaterial, type BufferGeometry, type Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { isSceneCategory, PALETTE, PALETTE_KIND_COLORS, type SceneCategory } from '../palette';
import { albiZoneData } from './city.fixtures';
import { buildCity, buildCityAsync, CITY_NAME, type CityGroup } from './buildCity';
import { flatAltitudeOf } from './plan';
import { triangleCount } from './stats';
import { pointInRing } from '../../data/osm/geometry';
import type { OsmWaterArea } from '../../data/osm/types';
import type { WaterLevel } from '../ground';
import { DEFAULT_GROUND_OFFSETS } from '../ground/options';
import { TERRAIN_WATER_DEPTH_M } from '../terrain';

const noPause = (): Promise<void> => Promise.resolve();

function meshes(root: Object3D): Mesh<BufferGeometry, MeshStandardMaterial>[] {
  const result: Mesh<BufferGeometry, MeshStandardMaterial>[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) result.push(o as Mesh<BufferGeometry, MeshStandardMaterial>);
  });
  return result;
}

function categories(root: Object3D): Set<SceneCategory> {
  return new Set(meshes(root).map((m) => m.userData.category as SceneCategory));
}

describe('buildCity', () => {
  it('assemble terrain, bâtiments et sol OSM du centre d’Albi dans un groupe « ville »', () => {
    const city = buildCity(albiZoneData());

    expect(city.name).toBe(CITY_NAME);
    expect(city.children.map((c) => c.name)).toEqual(['terrain', 'buildings', 'sol']);
    const found = categories(city);
    for (const category of ['relief', 'route', 'monument'] as const) expect(found.has(category)).toBe(true);
    expect(city.userData.failures).toEqual([]);
    expect(city.userData.plan.terrain).toBe('relief');
  });

  it('respecte la convention commune et applique la palette à chaque mesh', () => {
    const city = buildCity(albiZoneData());
    for (const mesh of meshes(city)) {
      expect(isSceneCategory(mesh.userData.category)).toBe(true);
      expect(typeof mesh.userData.source).toBe('string');
      expect(mesh.material).toBeInstanceOf(MeshStandardMaterial);
      expect(mesh.material.flatShading).toBe(true);
      const expected =
        mesh.userData.kind === 'troncs' ? PALETTE_KIND_COLORS.troncs : PALETTE[mesh.userData.category as SceneCategory];
      expect(mesh.material.color.getHex()).toBe(expected);
    }
  });

  it('applique une palette personnalisée', () => {
    const city = buildCity(albiZoneData(), { palette: { relief: 0x123456 } });
    const terrain = city.getObjectByName('terrain') as Mesh<never, MeshStandardMaterial>;
    expect(terrain.material.color.getHex()).toBe(0x123456);
  });

  it('compte les triangles, règle les ombres et donne l’emprise de la scène', () => {
    const city = buildCity(albiZoneData());
    const { stats, extent } = city.userData;
    const all = meshes(city);
    expect(stats.meshes).toBe(all.length);
    expect(stats.triangles).toBe(all.reduce((sum, m) => sum + triangleCount(m.geometry), 0));
    expect(Object.values(stats.byCategory).reduce((a, b) => a + b, 0)).toBe(stats.triangles);
    expect(stats.byCategory.relief).toBeGreaterThan(0);

    for (const mesh of all) {
      expect(mesh.receiveShadow).toBe(true);
      const isBuilding = ['maison', 'immeuble', 'monument'].includes(mesh.userData.category as string);
      if (isBuilding) expect(mesh.castShadow).toBe(true);
      if (mesh.userData.category === 'relief') expect(mesh.castShadow).toBe(false);
    }

    expect(extent).not.toBeNull();
    // Relief de 130 à 170 m ; bâtiments au-dessus.
    expect(extent!.min.y).toBeGreaterThan(120);
    expect(extent!.max.y).toBeGreaterThan(170);
    expect(extent!.max.x - extent!.min.x).toBeGreaterThan(700);
  });

  it('relief absent : sol plat à l’altitude par défaut, bâtiments posés dessus, sans planter', () => {
    const data = albiZoneData(['relief']);
    const city = buildCity(data);
    const flat = flatAltitudeOf(data.buildings!.buildings);

    expect(city.userData.plan.terrain).toBe('plat');
    const terrain = city.getObjectByName('terrain') as Mesh;
    terrain.geometry.computeBoundingBox();
    expect(terrain.geometry.boundingBox!.min.y).toBeCloseTo(flat, 3);
    expect(terrain.geometry.boundingBox!.max.y).toBeCloseTo(flat, 3);
    // Base des murs 1 m sous le sol plat : aucun bâtiment ne flotte.
    const buildings = city.getObjectByName('buildings')!;
    for (const mesh of meshes(buildings)) {
      mesh.geometry.computeBoundingBox();
      expect(mesh.geometry.boundingBox!.min.y).toBeCloseTo(flat - 1, 3);
    }
    expect(city.userData.plan.notes[0]).toMatch(/^Relief absent : sol plat à \d+ m\.$/);
  });

  it('bâtiments ou OSM absents : la couche manque, le reste s’affiche', () => {
    expect(buildCity(albiZoneData(['batiments'])).children.map((c) => c.name)).toEqual(['terrain', 'sol']);
    expect(buildCity(albiZoneData(['osm'])).children.map((c) => c.name)).toEqual(['terrain', 'buildings']);
    const bare = buildCity(albiZoneData(['batiments', 'osm', 'relief']));
    expect(bare.children.map((c) => c.name)).toEqual(['terrain']);
    expect(bare.userData.extent!.min.y).toBe(0);
  });

  it('une couche qui échoue manque, sans empêcher les autres', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const city = buildCity(albiZoneData(), { terrain: { step: -1 } });
    expect(city.children.map((c) => c.name)).toEqual(['buildings', 'sol']);
    expect(city.userData.failures).toHaveLength(1);
    expect(city.userData.failures[0]).toMatchObject({ layer: 'terrain' });
    expect(city.userData.failures[0]!.message).toMatch(/Pas du maillage/);
    error.mockRestore();
  });
});

describe('buildCityAsync', () => {
  it('construit couche par couche en rendant la main entre deux couches', async () => {
    const events: string[] = [];
    const city = await buildCityAsync(albiZoneData(), {}, {
      onStep: (step, index, count) => events.push(`étape ${index + 1}/${count} : ${step.label}`),
      pause: async () => {
        events.push('pause');
      },
    });
    expect(events).toEqual([
      'étape 1/3 : relief',
      'pause',
      'étape 2/3 : bâtiments',
      'pause',
      'étape 3/3 : routes, eau et végétation',
      'pause',
    ]);
    expect(city.children.map((c) => c.name)).toEqual(['terrain', 'buildings', 'sol']);
  });

  it('donne la même ville que buildCity', async () => {
    const data = albiZoneData();
    const a = buildCity(data);
    const b: CityGroup = await buildCityAsync(data, {}, { pause: noPause });
    expect(b.userData.stats).toEqual(a.userData.stats);
    expect(b.userData.extent).toEqual(a.userData.extent);
  });

  it('annulée : rompt la promesse (AbortError) et libère ce qui était construit', async () => {
    const controller = new AbortController();
    const disposed = vi.fn();
    let steps = 0;
    const promise = buildCityAsync(albiZoneData(), {}, {
      signal: controller.signal,
      onStep: () => {
        steps++;
      },
      pause: async () => {
        if (steps === 2) controller.abort();
      },
    });
    // Le terrain est construit à l'étape 1 : on espionne la libération de sa géométrie.
    const original = MeshStandardMaterial.prototype.dispose;
    const spy = vi.spyOn(MeshStandardMaterial.prototype, 'dispose').mockImplementation(function (this: MeshStandardMaterial) {
      disposed();
      original.call(this);
    });
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(steps).toBe(2);
    expect(disposed).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('buildCity : terrain et eau', () => {
  /** Sommets du terrain dans chaque surface d'eau, et plan d'eau dessiné de la surface. */
  function terrainUnderWater(city: CityGroup) {
    const terrain = city.getObjectByName('terrain') as Mesh<BufferGeometry>;
    const eau = city.getObjectByName('eau')!;
    const levels = eau.userData.waterLevels as WaterLevel[];
    const areas = albiZoneData().osm!.water.filter((w): w is OsmWaterArea => w.shape === 'surface');
    const position = terrain.geometry.getAttribute('position');
    return levels.map((level) => {
      const area = areas.find((a) => a.osmId === level.osmId)!;
      const heights: number[] = [];
      for (let i = 0; i < position.count; i++) {
        const p = { x: position.getX(i), y: -position.getZ(i) };
        const inside = pointInRing(p, area.polygon.outer) && !area.polygon.holes.some((h) => pointInRing(p, h));
        if (inside) heights.push(position.getY(i));
      }
      return { level: level.level, heights };
    });
  }

  it('creuse le terrain sous chaque surface d’eau, sous le plan d’eau dessiné (Tarn en pente sur le relief)', () => {
    // Sans creusement, le relief en pente du centre d'Albi perce le Tarn : le test a du sens.
    const pierced = terrainUnderWater(buildCity(albiZoneData(), { terrain: { water: [] } }));
    expect(pierced.some(({ level, heights }) => heights.some((h) => h > level))).toBe(true);

    const surfaces = terrainUnderWater(buildCity(albiZoneData()));
    expect(surfaces.length).toBeGreaterThan(0);
    expect(surfaces.reduce((n, s) => n + s.heights.length, 0)).toBeGreaterThan(50);
    for (const { level, heights } of surfaces) {
      for (const h of heights) {
        expect(h).toBeLessThanOrEqual(level - DEFAULT_GROUND_OFFSETS.eau - TERRAIN_WATER_DEPTH_M + 1e-3);
      }
    }
  });

  it('pose chaque surface d’eau à plat', () => {
    const surfaces = buildCity(albiZoneData()).getObjectByName('eau-surfaces') as Mesh<BufferGeometry>;
    const position = surfaces.geometry.getAttribute('position');
    const levels = new Set<number>();
    for (let i = 0; i < position.count; i++) levels.add(Math.round(position.getY(i) * 1000));
    // Une altitude par surface, pas plus.
    expect(levels.size).toBeLessThanOrEqual(surfaces.userData.featureCount as number);
  });

  it('ne creuse pas le sol plat (relief absent)', () => {
    const city = buildCity(albiZoneData(['relief']));
    const terrain = city.getObjectByName('terrain') as Mesh<BufferGeometry>;
    terrain.geometry.computeBoundingBox();
    expect(terrain.geometry.boundingBox!.min.y).toBeCloseTo(terrain.geometry.boundingBox!.max.y, 6);
  });
});

describe('buildCity : niveau de détail des bâtiments', () => {
  it('Simple par défaut (toits plats, comme avant) ; Détaillé : toits à pans, mêmes autres couches', () => {
    const data = albiZoneData();
    const before = buildCity(data);
    const simple = buildCity(data, { detail: 'simple' });
    const detailed = buildCity(data, { detail: 'detaille' });
    const buildingsOf = (city: CityGroup) => city.getObjectByName('buildings')!;
    expect(buildingsOf(before).userData.stats.detail).toBe('simple');
    expect(buildingsOf(simple).userData.stats.triangles).toBe(buildingsOf(before).userData.stats.triangles);
    expect(buildingsOf(detailed).userData.stats.detail).toBe('detaille');
    expect(buildingsOf(detailed).userData.stats.roofs.byKind['deux-pans'] + buildingsOf(detailed).userData.stats.roofs.byKind.croupe).toBeGreaterThan(0);
    expect(buildingsOf(detailed).userData.stats.triangles).toBeGreaterThan(buildingsOf(simple).userData.stats.triangles);
    // Les autres couches ne dépendent pas du niveau de détail.
    for (const name of ['terrain', 'sol']) {
      const count = (city: CityGroup): number => meshes(city.getObjectByName(name)!).reduce((sum, m) => sum + triangleCount(m.geometry), 0);
      expect(count(detailed)).toBe(count(simple));
    }
    // `buildings.detail` l'emporte.
    expect(buildingsOf(buildCity(data, { detail: 'detaille', buildings: { detail: 'simple' } })).userData.stats.detail).toBe('simple');
  });
});
