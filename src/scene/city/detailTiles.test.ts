import type { BufferGeometry, Material, Mesh, Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { buildBuildings, isBuildingMesh, type BuildingMesh, type BuildingsGroupUserData } from '../buildings';
import { flatHeightmap, syntheticCity } from '../buildings/buildings.fixtures';
import { buildingCenter, tileDistance, type ProximitySettings } from '../buildings/proximity';
import { drawnTriangleRanges } from '../buildings/visibility';
import { buildCity, buildCityAsync } from './buildCity';
import { albiZoneData } from './city.fixtures';
import { createCityBuildings, DETAIL_TILES_NAME, type CityDetails } from './detailTiles';

const SETTINGS: ProximitySettings = { tileSizeM: 250, radiusM: 300, hysteresisM: 100 };
const ZONE = { minX: -750, minY: -750, maxX: 750, maxY: 750 };
const BUILDINGS = syntheticCity(900, 1500, 3);
const HEIGHTMAP = flatHeightmap(150);

function create(focus: { x: number; y: number } | null, extra: Partial<Parameters<typeof createCityBuildings>[0]> = {}): CityDetails {
  return createCityBuildings({
    buildings: BUILDINGS,
    heightmap: HEIGHTMAP,
    options: { detail: 'detaille', zoneBounds: ZONE },
    proximity: SETTINGS,
    focus,
    ...extra,
  });
}

function isInTile(mesh: Object3D): boolean {
  for (let o: Object3D | null = mesh; o; o = o.parent) if (o.name.startsWith('buildings-tile-')) return true;
  return false;
}

/** Pour chaque bâtiment : nombre de fois où il est dessiné, et s'il l'est dans une tuile détaillée. */
function drawn(group: Object3D): Map<string, { count: number; detailed: boolean; triangles: number }> {
  const out = new Map<string, { count: number; detailed: boolean; triangles: number }>();
  group.traverse((object) => {
    if (!isBuildingMesh(object)) return;
    const mesh = object as BuildingMesh;
    const ranges = drawnTriangleRanges(mesh as unknown as Mesh<BufferGeometry, Material | Material[]>);
    const { buildingIds, triangleStarts } = mesh.userData;
    buildingIds.forEach((id, i) => {
      const start = triangleStarts[i]!;
      const count = triangleStarts[i + 1]! - start;
      if (count === 0) return;
      const shown = !ranges || ranges.some((r) => start >= r.start && start < r.start + r.count);
      if (!shown) return;
      const entry = out.get(id) ?? { count: 0, detailed: false, triangles: 0 };
      entry.count++;
      entry.triangles += count;
      entry.detailed ||= isInTile(mesh);
      out.set(id, entry);
    });
  });
  return out;
}

function baseMeshes(details: CityDetails): BuildingMesh[] {
  return details.group.children.filter((c): c is BuildingMesh => isBuildingMesh(c));
}

describe('détail par proximité : bâtiments de la ville', { timeout: 120_000 }, () => {
  it('toits détaillés partout ; façades et petits volumes seulement près du point visé ; chaque bâtiment dessiné une fois', () => {
    const focus = { x: -400, y: -350 };
    const details = create(focus);
    expect(details.proximity).toEqual(SETTINGS);
    const stats = (details.group.userData as BuildingsGroupUserData).stats;
    expect(stats.detail).toBe('detaille');
    expect(stats.roofs!.byKind['deux-pans'] + stats.roofs!.byKind.croupe).toBeGreaterThan(100);
    expect(stats.facades!.buildings).toBe(0); // version légère : murs extrudés

    const map = drawn(details.group);
    const built = baseMeshes(details).flatMap((m) => m.userData.buildingIds);
    expect(new Set(built).size).toBe(stats.built);
    for (const id of built) expect(map.get(id)?.count, id).toBe(1);

    const tiles = details.detailedTiles();
    expect(tiles.size).toBeGreaterThan(2);
    expect(tiles.size).toBeLessThan(details.stats().tiles);
    for (const key of tiles) expect(tileDistance(key, focus, SETTINGS.tileSizeM)).toBeLessThanOrEqual(SETTINGS.radiusM);
    let near = 0;
    for (const b of BUILDINGS) {
      const entry = map.get(b.id);
      if (!entry) continue;
      const c = buildingCenter(b);
      const d = Math.hypot(c.x - focus.x, c.y - focus.y);
      if (d <= SETTINGS.radiusM && !details.isModel(b.id)) {
        near++;
        expect(entry.detailed, b.id).toBe(true);
        expect(details.isComplete(b.id)).toBe(true);
      }
      if (d > SETTINGS.radiusM + SETTINGS.tileSizeM * Math.SQRT2) expect(entry.detailed, b.id).toBe(false);
    }
    expect(near).toBeGreaterThan(20);
    const s = details.stats();
    expect(s.detailedTiles).toBe(tiles.size);
    expect(s.facades.buildings).toBeGreaterThan(20);
    expect(s.facades.windows).toBeGreaterThan(100);
    expect(s.extras.buildings).toBeGreaterThan(0);
    // Les tuiles portent les sous-parties (fenêtres en creux, petits volumes).
    const tileGroup = details.group.getObjectByName(DETAIL_TILES_NAME)!;
    let parts = 0;
    tileGroup.traverse((o) => {
      if (isBuildingMesh(o)) parts += o.userData.facetParts?.filter((p) => p > 0).length ?? 0;
    });
    expect(parts).toBeGreaterThan(100);
  });

  it('un bâtiment d’une tuile détaillée est exactement celui d’une construction complète d’un bloc', () => {
    const details = create({ x: 100, y: 100 });
    const full = buildBuildings(BUILDINGS, HEIGHTMAP, { detail: 'detaille', zoneBounds: ZONE });
    const fullMap = drawn(full);
    const map = drawn(details.group);
    let compared = 0;
    for (const [id, entry] of map) {
      if (!entry.detailed) continue;
      expect(entry.triangles, id).toBe(fullMap.get(id)!.triangles);
      compared++;
    }
    expect(compared).toBeGreaterThan(20);
    // Hors des tuiles : version légère, moins de triangles (pas de façades).
    let lighter = 0;
    for (const [id, entry] of map) if (!entry.detailed && entry.triangles < fullMap.get(id)!.triangles) lighter++;
    expect(lighter).toBeGreaterThan(100);
  });

  it('se déplacer : tuiles construites autour du nouveau point, anciennes retirées, version légère jamais reconstruite', () => {
    const details = create({ x: -500, y: -500 });
    const meshes = baseMeshes(details);
    const geometries = meshes.map((m) => m.geometry);
    const before = details.detailedTiles();

    details.updateSync({ x: 450, y: 500 });
    expect(baseMeshes(details)).toEqual(meshes);
    expect(baseMeshes(details).map((m) => m.geometry)).toEqual(geometries);
    const after = details.detailedTiles();
    for (const key of before) expect(after.has(key)).toBe(false);
    expect(details.stats().removed).toBe(before.size);
    expect(details.stats().built).toBe(before.size + after.size);
    // Les tuiles retirées ont quitté la scène.
    expect(details.group.getObjectByName(DETAIL_TILES_NAME)!.children).toHaveLength(after.size);
    for (const [id, entry] of drawn(details.group)) expect(entry.count, id).toBe(1);
  });

  it('stable quand on bouge un peu : rien n’est construit ni retiré', () => {
    const details = create({ x: 0, y: 0 });
    const built = details.stats().built;
    for (const [dx, dy] of [
      [30, 0],
      [-40, 20],
      [10, -45],
      [0, 0],
    ] as const) {
      details.updateSync({ x: dx, y: dy });
      expect(details.stats()).toMatchObject({ built, removed: 0 });
    }
  });

  it('mise à jour découpée : tranches bornées, même résultat que d’un coup ; la dernière demande l’emporte', async () => {
    let clock = 0;
    const now = (): number => (clock += 1); // chaque lecture de l'horloge « dure » 1 ms
    const details = create({ x: -500, y: -500 }, { deferTiles: true, now });
    expect(details.detailedTiles().size).toBe(0);
    let pauses = 0;
    const pause = async (): Promise<void> => {
      pauses++;
    };
    const first = details.update({ x: -500, y: -500 }, { pause, budgetMs: 20 });
    expect(details.busy()).toBe(true);
    // Une nouvelle demande pendant la mise à jour : la même promesse, le nouveau point.
    const second = details.update({ x: 500, y: 450 }, { pause, budgetMs: 20 });
    expect(second).toBe(first);
    await second;
    expect(details.busy()).toBe(false);
    expect(pauses).toBeGreaterThan(details.detailedTiles().size);

    const reference = create({ x: 500, y: 450 });
    expect([...details.detailedTiles()].sort()).toEqual([...reference.detailedTiles()].sort());
    for (const [id, entry] of drawn(details.group)) expect(entry.count, id).toBe(1);
  });

  it('dispose : une mise à jour en cours s’arrête', async () => {
    const details = create({ x: 0, y: 0 }, { deferTiles: true });
    let pauses = 0;
    const done = details.update({ x: 0, y: 0 }, {
      budgetMs: 0,
      pause: async () => {
        if (++pauses === 3) details.dispose();
      },
    });
    await done;
    expect(details.detailedTiles().size).toBeLessThanOrEqual(1);
    details.updateSync({ x: 500, y: 500 });
    expect(details.detailedTiles().size).toBeLessThanOrEqual(1);
  });

  it('mode Simple, ou proximité coupée : un seul bloc, aucune tuile', () => {
    const simple = createCityBuildings({ buildings: BUILDINGS, heightmap: HEIGHTMAP, options: { zoneBounds: ZONE }, proximity: SETTINGS, focus: { x: 0, y: 0 } });
    expect(simple.level).toBe('simple');
    expect(simple.proximity).toBeNull();
    expect(simple.group.getObjectByName(DETAIL_TILES_NAME)).toBeUndefined();
    expect(simple.isComplete(BUILDINGS[0]!.id)).toBe(true);
    const all = createCityBuildings({ buildings: BUILDINGS, heightmap: HEIGHTMAP, options: { detail: 'detaille', zoneBounds: ZONE }, proximity: null, focus: null });
    expect(all.proximity).toBeNull();
    expect((all.group.userData as BuildingsGroupUserData).stats.facades!.beyondDistance).toBe(0);
    expect(all.isComplete(BUILDINGS[0]!.id)).toBe(true);
  });
});

describe('détail par proximité : dans buildCity', { timeout: 120_000 }, () => {
  const detailsOf = (city: ReturnType<typeof buildCity>): CityDetails => city.userData.details!;

  it('Détaillé : tuiles autour du centre de la zone ; buildCityAsync construit les mêmes, en tranches', async () => {
    const data = albiZoneData();
    const city = buildCity(data, { detail: 'detaille' });
    const details = detailsOf(city);
    expect(details.level).toBe('detaille');
    expect(details.proximity).not.toBeNull();
    expect(details.focus()).toEqual({ x: 0, y: 0 });
    expect(details.detailedTiles().size).toBeGreaterThan(0);

    let pauses = 0;
    const asyncCity = await buildCityAsync(data, { detail: 'detaille' }, { pause: async () => void pauses++ });
    expect([...detailsOf(asyncCity).detailedTiles()].sort()).toEqual([...details.detailedTiles()].sort());
    expect(asyncCity.userData.stats.triangles).toBe(city.userData.stats.triangles);
    expect(pauses).toBeGreaterThan(3);
  });

  it('`facadeFocus: null` ou `proximity: false` : tous les bâtiments détaillés d’un bloc ; Simple : pas de proximité', () => {
    const data = albiZoneData();
    expect(detailsOf(buildCity(data, { detail: 'detaille', facadeFocus: null })).proximity).toBeNull();
    expect(detailsOf(buildCity(data, { detail: 'detaille', proximity: false })).proximity).toBeNull();
    const simple = detailsOf(buildCity(data));
    expect(simple.level).toBe('simple');
    expect(simple.proximity).toBeNull();
    // Sans bâtiments : pas de détails.
    expect(buildCity(albiZoneData(['batiments'])).userData.details).toBeNull();
  });

  it('les triangles comptés sont ceux dessinés (bâtiments masqués exclus)', () => {
    const data = albiZoneData();
    const full = buildCity(data, { detail: 'detaille', facadeFocus: null });
    const prox = buildCity(data, { detail: 'detaille', proximity: { radiusM: 100, tileSizeM: 100 } });
    // Triangles dessinés des maisons : morceaux de la version légère et tuiles détaillées.
    let maison = 0;
    prox.traverse((o) => {
      if (isBuildingMesh(o) && o.userData.category === 'maison') {
        const ranges = drawnTriangleRanges(o as unknown as Mesh<BufferGeometry, Material | Material[]>);
        maison += ranges ? ranges.reduce((n, r) => n + r.count, 0) : o.userData.triangleStarts.at(-1)!;
      }
    });
    expect(prox.userData.stats.byCategory.maison).toBe(maison);
    const geometryTriangles = baseMeshes(prox.userData.details!).reduce((n, m) => n + m.geometry.getAttribute('position').count / 3, 0);
    expect(geometryTriangles).toBeGreaterThan(0);
    expect(full.userData.stats.triangles).toBeGreaterThan(prox.userData.stats.triangles);
  });
});

