import { Group, type BufferGeometry, type Material, type Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { isBuildingMesh, type BuildingDetail } from '../buildings';
import { flatHeightmap, syntheticCity } from '../buildings/buildings.fixtures';
import type { ProximitySettings } from '../buildings/proximity';
import { drawnTriangleRanges } from '../buildings/visibility';
import { collectFacets, collectFacetsAsync, collectFacetsWithStats, type ExportFacet } from '../export/collectFacets';
import { testFrame } from '../export/export.fixtures';
import type { ExportFrame } from '../exportFrame';
import type { CityGroup } from './buildCity';
import { createCityBuildings, type CityDetails } from './detailTiles';
import { buildExportCity, buildExportCityAsync, buildingsInFrame, EXPORT_CITY_NAME } from './exportCity';
import { sceneExtent } from './stats';

const SETTINGS: ProximitySettings = { tileSizeM: 250, radiusM: 300, hysteresisM: 100 };
const ZONE = { minX: -750, minY: -750, maxX: 750, maxY: 750 };
const BUILDINGS = syntheticCity(900, 1500, 3);
const HEIGHTMAP = flatHeightmap(150);

/** Ville minimale autour des bâtiments (comme `buildCity` : `userData.details` et `extent`). */
function city(detail: BuildingDetail, proximity: ProximitySettings | null, focus = { x: -500, y: -500 }): CityGroup {
  const details = createCityBuildings({ buildings: BUILDINGS, heightmap: HEIGHTMAP, options: { detail, zoneBounds: ZONE }, proximity, focus });
  const group = new Group() as CityGroup;
  group.name = 'ville';
  group.add(details.group);
  group.updateMatrixWorld(true);
  group.userData = { extent: sceneExtent(group), details } as unknown as CityGroup['userData'];
  return group;
}

/** Cadre A4 paysage, vue plongeante sur le point local `(x, y)` (scène : x, -y). */
function frameAt(x: number, y: number, detail?: BuildingDetail): ExportFrame {
  const frame = testFrame({
    position: { x: x + 60, y: 260, z: -y + 90 },
    target: { x, y: 150, z: -y },
    fovDeg: 35,
    near: 1,
    far: 2000,
    widthMm: 297,
    heightMm: 210,
  });
  return detail ? { ...frame, detail } : frame;
}

/** Facettes par bâtiment et sous-partie (multiensemble trié, pour comparer deux collectes). */
function signature(facets: readonly ExportFacet[]): string[] {
  return facets.map((f) => `${f.buildingId}|${f.part ?? '-'}|${f.category}|${f.areaMm2.toFixed(3)}|${f.outer.length}|${f.holes.length}`).sort();
}

/** Morceaux dessinés de chaque mesh de bâtiments (pour vérifier que la ville n'est pas touchée). */
function drawState(group: Group): string {
  const out: string[] = [];
  group.traverse((o) => {
    if (isBuildingMesh(o)) out.push(`${o.name}:${JSON.stringify(drawnTriangleRanges(o as unknown as Mesh<BufferGeometry, Material | Material[]>))}`);
  });
  return out.join('\n');
}

const details = (c: CityGroup): CityDetails => c.userData.details!;

describe('export du cadre : bâtiments au niveau complet', { timeout: 120_000 }, () => {
  const displayed = city('detaille', SETTINGS);
  const full = city('detaille', null);
  // Le coin opposé au point visé : aucune tuile détaillée là-bas.
  const far = frameAt(450, 450, 'detaille');

  it('loin du point visé : la ville affichée y est légère, l’export est en Détaillé complet, comme une ville détaillée partout', () => {
    const before = drawState(displayed);
    const tilesBefore = [...details(displayed).detailedTiles()].sort();

    const asShown = collectFacets(displayed, far, { completeBuildings: false });
    expect(asShown.filter((f) => f.part).length).toBe(0);

    const { facets, stats } = collectFacetsWithStats(displayed, far);
    expect(stats.exportCity).toMatchObject({ detail: 'detaille', reused: 0 });
    expect(stats.exportCity!.built).toBeGreaterThan(5);
    expect(stats.exportCity!.inFrame).toBe(stats.exportCity!.built);
    expect(facets.filter((f) => f.part === 'ouverture').length).toBeGreaterThan(50);
    expect(facets.length).toBeGreaterThan(asShown.length);

    // Exactement les facettes d'une ville détaillée partout (aucune en double, aucune en moins).
    const reference = collectFacets(full, far);
    expect(signature(facets)).toEqual(signature(reference));

    // La ville affichée n'a pas bougé.
    expect(drawState(displayed)).toBe(before);
    expect([...details(displayed).detailedTiles()].sort()).toEqual(tilesBefore);
    expect(displayed.children).toHaveLength(1);
  });

  it('version d’export : groupe à part, bâtiments du cadre construits, les autres miroirs ; libérable', () => {
    const exported = buildExportCity(displayed, far);
    expect(exported.group).not.toBe(displayed);
    expect(exported.group.name).toBe(EXPORT_CITY_NAME);
    const built = exported.group.getObjectByName('buildings-export')!;
    expect(built.children.length).toBeGreaterThan(0);
    // Les miroirs partagent la mémoire de la ville (même géométrie ou mêmes attributs).
    const original = displayed.getObjectByName('buildings')!.children.find((c) => isBuildingMesh(c)) as Mesh;
    const mirror = exported.group.children.find((c) => c.name === original.name) as Mesh;
    expect(mirror.geometry.getAttribute('position')).toBe(original.geometry.getAttribute('position'));
    exported.dispose();
    expect(exported.group.children).toHaveLength(0);
    expect(displayed.getObjectByName('buildings')).toBeDefined();
  });

  it('près du point visé : tout est déjà détaillé, rien à construire', () => {
    const near = frameAt(-500, -500, 'detaille');
    const exported = buildExportCity(displayed, near);
    expect(exported.group).toBe(displayed);
    expect(exported.stats.built).toBe(0);
    expect(exported.stats.reused).toBeGreaterThan(0);
    expect(signature(collectFacets(displayed, near))).toEqual(signature(collectFacets(full, near)));
  });

  it('les bâtiments retenus comprennent tous ceux qui ont une facette dans le cadre', () => {
    const inFrame = new Set(buildingsInFrame(details(full), far, full.userData.extent).map((b) => b.id));
    for (const f of collectFacets(full, far)) expect(inFrame.has(f.buildingId!), f.buildingId).toBe(true);
  });

  it('niveau du cadre : Simple exporte en Simple ; sans niveau, celui de la ville ; ville Simple et cadre Détaillé : détaillé', () => {
    const simpleFrame = frameAt(450, 450, 'simple');
    const simple = collectFacetsWithStats(displayed, simpleFrame);
    expect(simple.stats.exportCity!.detail).toBe('simple');
    expect(simple.facets.filter((f) => f.part).length).toBe(0);
    expect(signature(simple.facets)).toEqual(signature(collectFacets(city('simple', null), simpleFrame)));

    const { detail: _ignored, ...withoutDetail } = far;
    expect(collectFacetsWithStats(displayed, withoutDetail).stats.exportCity!.detail).toBe('detaille');

    const simpleCity = city('simple', SETTINGS);
    expect(details(simpleCity).proximity).toBeNull();
    const detailed = collectFacetsWithStats(simpleCity, far);
    expect(detailed.stats.exportCity!.detail).toBe('detaille');
    expect(signature(detailed.facets)).toEqual(signature(collectFacets(full, far)));
  });

  it('par lots : même version d’export, annulable', async () => {
    let pauses = 0;
    const exported = await buildExportCityAsync(displayed, far, { budgetMs: 0, pause: async () => void pauses++ });
    expect(pauses).toBeGreaterThan(5);
    expect(signature(collectFacets(exported.group, far, { completeBuildings: false }))).toEqual(signature(collectFacets(displayed, far)));
    exported.dispose();

    const result = await collectFacetsAsync(displayed, far, { pause: async () => {} });
    expect(signature(result.facets)).toEqual(signature(collectFacets(full, far)));
    const controller = new AbortController();
    const aborted = collectFacetsAsync(displayed, far, {
      signal: controller.signal,
      pause: async () => controller.abort(),
    });
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('un objet qui n’est pas une ville de buildCity est exporté tel quel', () => {
    const group = new Group();
    const exported = buildExportCity(group, far);
    expect(exported.group).toBe(group);
    expect(exported.stats).toMatchObject({ built: 0, inFrame: 0 });
  });
});
