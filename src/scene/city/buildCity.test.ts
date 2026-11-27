import { Mesh, MeshStandardMaterial, type BufferGeometry, type Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { isSceneCategory, PALETTE, PALETTE_KIND_COLORS, type SceneCategory } from '../palette';
import { albiZoneData } from './city.fixtures';
import { buildCity, buildCityAsync, CITY_NAME, type CityGroup } from './buildCity';
import { flatAltitudeOf } from './plan';
import { triangleCount } from './stats';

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
