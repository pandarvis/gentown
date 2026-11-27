import { describe, expect, it } from 'vitest';
import type { BufferGeometry, Mesh, MeshStandardMaterial } from 'three';
import { pointInRing } from '../../data/buildings/geometry';
import type { Building } from '../../data/buildings';
import {
  buildBuildings,
  buildingIdAtFace,
  buildingModelNameAtFace,
  buildingTriangles,
  type BuildBuildingsStats,
  type BuildingMesh,
} from '../buildings';
import { heightmapFrom } from '../buildings/buildings.fixtures';
import { albiZoneData } from '../city/city.fixtures';
import { buildCity } from '../city';
import { PALETTE } from '../palette';
import { buildSainteCecile, SAINTE_CECILE, SAINTE_CECILE_ALBI, SAINTE_CECILE_BALDAQUIN_ID, SAINTE_CECILE_ID } from './albi/sainteCecile';
import { facetPlanarityError, isClosed, signedVolume } from './checks';
import { monumentAtFace } from './index';
import { monumentModels, placeMonument } from './monumentModels';
import { albiBuildings, ALBI_FRAME, baldaquin, cathedrale } from './monuments.fixtures';

const NAME = "Cathédrale Sainte-Cécile d'Albi";

function maxZ(solids: ReturnType<typeof buildSainteCecile>, part?: string): number {
  return Math.max(
    ...solids.filter((s) => !part || s.part === part).flatMap((s) => s.facets.flatMap((f) => f.triangles.map((p) => p.z))),
  );
}

/** Relief plat à 170 m sous tout le centre d'Albi. */
const FLAT_170 = heightmapFrom({ minX: -600, minY: -600, maxX: 600, maxY: 600 }, 10, () => 170);

function monumentMesh(group: ReturnType<typeof buildBuildings>): BuildingMesh {
  return group.getObjectByName('buildings-monument') as BuildingMesh;
}

function statsOf(group: ReturnType<typeof buildBuildings>): BuildBuildingsStats {
  return (group.userData as { stats: BuildBuildingsStats }).stats;
}

/** Altitude maximale (axe `y` de la scène) des triangles d'un bâtiment dans un mesh. */
function maxAltitudeOf(mesh: BuildingMesh, id: string): number {
  const range = buildingTriangles(mesh, id)!;
  const position = mesh.geometry.getAttribute('position');
  let max = -Infinity;
  for (let v = range.start * 3; v < (range.start + range.count) * 3; v++) max = Math.max(max, position.getY(v));
  return max;
}

describe('modèle de la cathédrale Sainte-Cécile', () => {
  const solids = buildSainteCecile({ bottom: -2 });

  it('n’est fait que de volumes fermés, bien orientés, à facettes planes', () => {
    expect(solids.length).toBeGreaterThan(40);
    for (const solid of solids) {
      expect(isClosed(solid.facets), solid.part).toBe(true);
      expect(signedVolume(solid.facets), solid.part).toBeGreaterThan(0);
      for (const facet of solid.facets) expect(facetPlanarityError(facet)).toBeLessThan(1e-6);
    }
  });

  it('clocher-donjon de 78 m, nef de 40 m, toit plus bas que le clocher', () => {
    expect(maxZ(solids)).toBe(78);
    expect(maxZ(solids, 'clocher')).toBe(SAINTE_CECILE.towerHeight);
    expect(maxZ(solids, 'nef')).toBe(40);
    expect(maxZ(solids, 'toit')).toBeLessThan(46);
    // Étages en retrait : chaque octogone est plus étroit que celui du dessous.
    const radii = SAINTE_CECILE.tower.octagons.map((o) => o.radius);
    expect([...radii].sort((a, b) => b - a)).toEqual(radii);
    // Les volumes posés au sol descendent jusqu'à la base.
    expect(Math.min(...solids.flatMap((s) => s.facets.flatMap((f) => f.triangles.map((p) => p.z))))).toBe(-2);
  });

  it('113,5 m × 35 m hors œuvre (hors baldaquin), clocher à l’ouest, chevet arrondi à l’est', () => {
    const body = solids.filter((s) => s.part !== 'baldaquin').flatMap((s) => s.footprint);
    const xs = body.map((p) => p.x);
    const ys = body.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(113.5, 0);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(35.5, 0);
    const tower = solids.filter((s) => s.part === 'clocher').flatMap((s) => s.footprint);
    expect(Math.max(...tower.map((p) => p.x))).toBeLessThan(-35);
    const nave = solids.find((s) => s.part === 'nef')!;
    expect(nave.footprint.filter((p) => p.x > 39).length).toBeGreaterThanOrEqual(8); // demi-cercle à huit pans
    expect(solids.filter((s) => s.part === 'contreforts')).toHaveLength(2 * SAINTE_CECILE.buttressesPerSide + 7);
    // Baldaquin au sud (y < 0), contre le flanc.
    const porch = solids.filter((s) => s.part === 'baldaquin').flatMap((s) => s.footprint);
    expect(Math.max(...porch.map((p) => p.y))).toBeLessThan(-15);
  });
});

describe('cathédrale posée sur son emprise BD TOPO', () => {
  const buildings = albiBuildings();
  const real = cathedrale(buildings);
  const placed = placeMonument(SAINTE_CECILE_ALBI, real, buildings);

  it('orientée selon l’emprise : axe vers l’est, origine au centre de l’emprise', () => {
    // Grands murs nord et sud : environ −0,17° (pente des côtés BD TOPO).
    expect(Math.abs(placed.placement.angle)).toBeLessThan(0.006);
    const { minX, maxX, minY, maxY } = real.bounds;
    expect(placed.placement.origin.x).toBeCloseTo((minX + maxX) / 2, 0);
    expect(placed.placement.origin.y).toBeCloseTo((minY + maxY) / 2, 0);
  });

  it('emprise du modèle proche de l’emprise BD TOPO', () => {
    const outer = real.footprint[0]!.outer;
    const insideModel = (p: { x: number; y: number }): boolean => placed.outlines.some((ring) => pointInRing(p, ring));
    const { minX, maxX, minY, maxY } = real.bounds;
    let bdtopo = 0;
    let covered = 0;
    let model = 0;
    let modelInBdtopo = 0;
    for (let x = minX - 15; x <= maxX + 15; x += 0.5) {
      for (let y = minY - 15; y <= maxY + 15; y += 0.5) {
        const p = { x, y };
        const inB = pointInRing(p, outer);
        const inM = insideModel(p);
        if (inB) bdtopo++;
        if (inB && inM) covered++;
        // Le baldaquin, saisi à part dans la BD TOPO, est exclu de la comparaison.
        if (inM && y > minY) model++;
        if (inM && inB && y > minY) modelInBdtopo++;
      }
    }
    expect(covered / bdtopo).toBeGreaterThan(0.95); // la BD TOPO est couverte par le modèle
    expect(modelInBdtopo / model).toBeGreaterThan(0.9); // le modèle ne déborde guère
    const hull = placed.footprint[0]!.outer;
    expect(Math.min(...hull.map((p) => p.x))).toBeCloseTo(minX, -0.5);
    expect(Math.max(...hull.map((p) => p.x))).toBeCloseTo(maxX, -0.5);
    expect(Math.max(...hull.map((p) => p.y))).toBeCloseTo(maxY, -0.5);
  });
});

describe('buildBuildings avec les monuments', () => {
  it('remplace la cathédrale par son modèle : catégorie, couleur, face → bâtiment et monument', () => {
    const buildings = albiBuildings();
    const group = buildBuildings(buildings, FLAT_170, { models: monumentModels({ frame: ALBI_FRAME }) });
    const mesh = monumentMesh(group);
    expect(mesh.userData).toMatchObject({ category: 'monument', source: 'batiments' });
    expect(mesh.userData.modelNames).toEqual({ [SAINTE_CECILE_ID]: NAME });
    const material = (mesh as Mesh<BufferGeometry, MeshStandardMaterial>).material;
    expect(material.flatShading).toBe(true);
    expect(material.color.getHex()).toBe(PALETTE.monument);

    const range = buildingTriangles(mesh, SAINTE_CECILE_ID)!;
    expect(range.count).toBeGreaterThan(500);
    for (const face of [range.start, range.start + Math.floor(range.count / 2), range.start + range.count - 1]) {
      expect(buildingIdAtFace(mesh, face)).toBe(SAINTE_CECILE_ID);
      expect(buildingModelNameAtFace(mesh, face)).toBe(NAME);
      expect(monumentAtFace(mesh, face)).toEqual({ id: SAINTE_CECILE_ID, name: NAME });
    }
    // L'autre monument (« Tour, donjon ») reste extrudé, sans nom de modèle.
    const tower = buildings.find((b) => b.nature === 'Tour, donjon')!;
    expect(monumentAtFace(mesh, buildingTriangles(mesh, tower.id)!.start)).toBeNull();

    // Sol IGN (170,6 m, à 0,6 m du relief) : sommet du clocher à 170,6 + 78 m.
    expect(maxAltitudeOf(mesh, SAINTE_CECILE_ID)).toBeCloseTo(170.6 + 78, 3);
    // Mêmes bâtiments construits que sans modèle (un seul est trop petit, sous 4 m²).
    const plain = statsOf(buildBuildings(buildings, FLAT_170));
    expect(statsOf(group)).toMatchObject({ models: 1, modelsAtEdge: 0, absorbed: 0, built: plain.built });
    expect(plain.built).toBe(buildings.length - 1);
  });

  it('les facettes construites forment des volumes fermés, posés sous le relief', () => {
    const real = cathedrale();
    const placed = placeMonument(SAINTE_CECILE_ALBI, real);
    const facets = placed.build({ building: real, ground: 170.6, base: 168 });
    expect(isClosed(facets)).toBe(true);
    expect(Math.min(...facets.flatMap((f) => f.triangles.map((p) => p.z)))).toBeCloseTo(168, 9);
  });

  it('le baldaquin saisi à part n’est pas construit en double', () => {
    const buildings = albiBuildings();
    const porch = baldaquin(cathedrale(buildings));
    const group = buildBuildings([...buildings, porch], FLAT_170, { models: monumentModels({ frame: ALBI_FRAME }) });
    expect(statsOf(group)).toMatchObject({ models: 1, absorbed: 1, built: buildings.length - 1 });
    const ids = group.children.flatMap((m) => (m as BuildingMesh).userData.buildingIds);
    expect(ids).not.toContain(SAINTE_CECILE_BALDAQUIN_ID);
  });

  it('sans modèles, la cathédrale reste le bloc extrudé de 38,3 m', () => {
    const group = buildBuildings(albiBuildings(), FLAT_170);
    const mesh = monumentMesh(group);
    expect(mesh.userData.modelNames).toEqual({});
    expect(maxAltitudeOf(mesh, SAINTE_CECILE_ID)).toBeCloseTo(170.6 + 38.3, 3);
    expect(statsOf(group)).toMatchObject({ models: 0, modelsAtEdge: 0, absorbed: 0 });
  });

  it('coupée par le bord de la zone, la cathédrale garde le traitement actuel (extrusion découpée)', () => {
    const buildings = albiBuildings();
    const real: Building = cathedrale(buildings);
    const porch = baldaquin(real);
    const cut = { minX: -600, minY: -600, maxX: (real.bounds.minX + real.bounds.maxX) / 2, maxY: 600 };
    const group = buildBuildings([...buildings, porch], FLAT_170, {
      zoneBounds: cut,
      models: monumentModels({ frame: ALBI_FRAME }),
    });
    const mesh = monumentMesh(group);
    expect(mesh.userData.modelNames).toEqual({});
    expect(maxAltitudeOf(mesh, SAINTE_CECILE_ID)).toBeCloseTo(170.6 + 38.3, 3);
    expect(statsOf(group)).toMatchObject({ models: 0, modelsAtEdge: 1, absorbed: 0 });
    // Le baldaquin, non absorbé, est construit (extrudé).
    const ids = group.children.flatMap((m) => (m as BuildingMesh).userData.buildingIds);
    expect(ids).toContain(SAINTE_CECILE_BALDAQUIN_ID);
  });
});

describe('buildCity avec les monuments', () => {
  it('la cathédrale est remplacée par défaut ; `monuments: false` la laisse extrudée', () => {
    const withModels = buildCity(albiZoneData());
    const mesh = withModels.getObjectByName('buildings-monument') as BuildingMesh;
    expect(mesh.userData.modelNames).toEqual({ [SAINTE_CECILE_ID]: NAME });
    expect(mesh.userData.category).toBe('monument');
    expect(mesh.material.color.getHex()).toBe(PALETTE.monument);

    const without = buildCity(albiZoneData(), { monuments: false });
    const plain = without.getObjectByName('buildings-monument') as BuildingMesh;
    expect(plain.userData.modelNames).toEqual({});
    expect(maxAltitudeOf(mesh, SAINTE_CECILE_ID) - maxAltitudeOf(plain, SAINTE_CECILE_ID)).toBeCloseTo(78 - 38.3, 0);
  });
});
