import { describe, expect, it } from 'vitest';
import type { BufferGeometry, Mesh, MeshStandardMaterial } from 'three';
import {
  buildBuildings,
  buildingIdAtFace,
  buildingModelNameAtFace,
  buildingTriangles,
  type BuildBuildingsStats,
  type BuildingMesh,
} from '../buildings';
import { heightmapFrom } from '../buildings/buildings.fixtures';
import { PALETTE } from '../palette';
import { BERBIE, BERBIE_ALBI, BERBIE_DONJON_ID, BERBIE_ID, BERBIE_TOUR_RIVIERE_ID, buildBerbie } from './albi/berbie';
import { SAINTE_CECILE_ID } from './albi/sainteCecile';
import { facetPlanarityError, isClosed, signedVolume } from './checks';
import { monumentAtFace } from './index';
import type { Solid } from './lowpoly';
import { monumentModels, placeMonument } from './monumentModels';
import { albiMonumentsBuildings, ALBI_FRAME, byId, overlap } from './monuments.fixtures';

const NAME = 'Palais de la Berbie';

function zs(solids: readonly Solid[], parts?: readonly string[]): number[] {
  return solids.filter((s) => !parts || parts.includes(s.part)).flatMap((s) => s.facets.flatMap((f) => f.triangles.map((p) => p.z)));
}

function maxZ(solids: readonly Solid[], ...parts: string[]): number {
  return Math.max(...zs(solids, parts.length > 0 ? parts : undefined));
}

/** Altitude maximale (axe `y` de la scène) des triangles d'un bâtiment dans un mesh. */
function maxAltitudeOf(mesh: BuildingMesh, id: string): number {
  const range = buildingTriangles(mesh, id)!;
  const position = mesh.geometry.getAttribute('position');
  let max = -Infinity;
  for (let v = range.start * 3; v < (range.start + range.count) * 3; v++) max = Math.max(max, position.getY(v));
  return max;
}

function statsOf(group: ReturnType<typeof buildBuildings>): BuildBuildingsStats {
  return (group.userData as { stats: BuildBuildingsStats }).stats;
}

const AREA = { minX: -600, minY: -600, maxX: 600, maxY: 600 };

/** Parties bâties (hors remparts, terrasses et belvédère), à comparer aux emprises BD TOPO. */
const BUILDING_PARTS = ['aile-nord', 'donjon', 'aile-est', 'aile-sud', 'courtine', 'aile-nord-est'];

describe('modèle du palais de la Berbie', () => {
  const solids = buildBerbie({ bottom: -2 });

  it('n’est fait que de volumes fermés, bien orientés, à facettes planes', () => {
    expect(solids.length).toBeGreaterThan(30);
    for (const solid of solids) {
      expect(isClosed(solid.facets), solid.part).toBe(true);
      expect(signedVolume(solid.facets), solid.part).toBeGreaterThan(0);
      for (const facet of solid.facets) expect(facetPlanarityError(facet), solid.part).toBeLessThan(1e-6);
    }
  });

  it('niveaux réels (LiDAR HD) : donjon à 202,9 m, aile nord à 188,5 m, tour de la Rivière à 172,6 m, promenoir à 161,1 m', () => {
    // Sans sol connu, la référence est le sol IGN du palais (156,5 m).
    const z = (altitude: number) => altitude - BERBIE.groundReference;
    expect(maxZ(solids)).toBeCloseTo(z(202.9), 6);
    expect(maxZ(solids, 'donjon')).toBeCloseTo(z(202.9), 6);
    expect(maxZ(solids, 'aile-nord')).toBeCloseTo(z(183.4), 6);
    expect(maxZ(solids, 'toits')).toBeCloseTo(z(193.7), 6); // pavillon de l'aile est
    expect(maxZ(solids, 'tours')).toBeCloseTo(z(172.6), 6);
    expect(maxZ(solids, 'remparts')).toBeCloseTo(z(161.1), 6);
    expect(maxZ(solids, 'courtine')).toBeCloseTo(z(176), 6);
    // Le donjon domine tout le palais d'au moins 9 m.
    const others = solids.filter((s) => s.part !== 'donjon');
    expect(maxZ(solids, 'donjon') - maxZ(others)).toBeGreaterThan(9);
    // Les volumes posés au sol descendent jusqu'à la base.
    expect(Math.min(...zs(solids))).toBe(-2);
  });

  it('à flanc de pente, les altitudes restent justes quel que soit le sol du modèle', () => {
    // Sol du modèle sur la berge du Tarn (141 m) : le donjon garde son sommet à 202,9 m.
    const low = buildBerbie({ bottom: -1, ground: 141 });
    expect(141 + maxZ(low, 'donjon')).toBeCloseTo(202.9, 6);
    expect(141 + maxZ(low, 'remparts')).toBeCloseTo(161.1, 6);
    // Sol aberrant (0 m, sans relief) : repli sur le sol IGN, mêmes proportions.
    expect(maxZ(buildBerbie({ bottom: -1, ground: 0 }), 'donjon')).toBeCloseTo(202.9 - 156.5, 6);
    // Relief plus haut que le jardin : les murs bas restent des volumes valides.
    const high = buildBerbie({ bottom: -1, ground: 170 });
    for (const solid of high) expect(isClosed(solid.facets), solid.part).toBe(true);
    expect(170 + maxZ(high, 'donjon')).toBeCloseTo(202.9, 6);
  });

  it('plan : donjon au sud-ouest de l’aile nord, remparts et tour de la Rivière côté Tarn, courtine vers la cathédrale', () => {
    const footprint = (part: string) => solids.filter((s) => s.part === part).flatMap((s) => s.footprint);
    const donjon = footprint('donjon');
    const aileNord = footprint('aile-nord');
    // x vers le nord (le Tarn), y vers l'ouest.
    const mean = (points: readonly { x: number }[]) => points.reduce((sum, p) => sum + p.x, 0) / points.length;
    expect(mean(donjon)).toBeLessThan(Math.min(...aileNord.map((p) => p.x)));
    expect(Math.min(...donjon.map((p) => p.y))).toBeGreaterThan(5); // à l'ouest de la cour
    expect(mean(footprint('remparts'))).toBeGreaterThan(Math.max(...aileNord.map((p) => p.x)) + 15);
    expect(Math.max(...footprint('tours').map((p) => p.y))).toBeGreaterThan(80); // tour de la Rivière, angle nord-ouest
    expect(Math.max(...footprint('courtine').map((p) => p.x))).toBeLessThan(-25);
    expect(solids.filter((s) => s.part === 'remparts')).toHaveLength(6); // 3 pans, chacun avec son parapet
  });
});

describe('palais posé sur son emprise BD TOPO', () => {
  const buildings = albiMonumentsBuildings();
  const real = byId(buildings, BERBIE_ID);
  const placed = placeMonument(BERBIE_ALBI, real, buildings);
  const parts = buildBerbie({ bottom: 0 }).map((s) => s.part);

  it('orienté selon l’emprise : axe vers le nord (le Tarn)', () => {
    const degrees = (placed.placement.angle * 180) / Math.PI;
    expect(degrees).toBeGreaterThan(75); // cap ≈ 10° : un peu à l'est du nord
    expect(degrees).toBeLessThan(90);
  });

  it('emprise des parties bâties proche des emprises BD TOPO du palais et du donjon', () => {
    const model = placed.outlines.filter((_, i) => BUILDING_PARTS.includes(parts[i]!));
    const reference = [real, byId(buildings, BERBIE_DONJON_ID)].map((b) => b.footprint[0]!.outer);
    const { covered, inside } = overlap(model, reference);
    expect(covered).toBeGreaterThan(0.85); // la BD TOPO est couverte par le modèle
    expect(inside).toBeGreaterThan(0.85); // le modèle ne déborde guère
  });

  it('remplace le donjon et la tour de la Rivière, saisis à part, mais aucun voisin', () => {
    expect([...(placed.absorbs ?? [])].sort()).toEqual([BERBIE_TOUR_RIVIERE_ID, BERBIE_DONJON_ID].sort());
    // La cathédrale (plus grande) et ses chapelles accolées au nord restent à elle.
    expect(placed.absorbs).not.toContain(SAINTE_CECILE_ID);
  });
});

describe('buildBuildings avec le palais de la Berbie', () => {
  it('catégorie monument, couleur, face → bâtiment et monument ; donjon à 202,9 m sur tout relief', () => {
    const buildings = albiMonumentsBuildings();
    for (const relief of [141, 170, 171]) {
      const heightmap = heightmapFrom(AREA, 10, () => relief);
      const group = buildBuildings(buildings, heightmap, { models: monumentModels({ frame: ALBI_FRAME }) });
      const mesh = group.getObjectByName('buildings-monument') as BuildingMesh;
      expect(mesh.userData).toMatchObject({ category: 'monument', source: 'batiments' });
      expect(mesh.userData.modelNames?.[BERBIE_ID]).toBe(NAME);
      const material = (mesh as Mesh<BufferGeometry, MeshStandardMaterial>).material;
      expect(material.flatShading).toBe(true);
      expect(material.color.getHex()).toBe(PALETTE.monument);

      const range = buildingTriangles(mesh, BERBIE_ID)!;
      expect(range.count).toBeGreaterThan(300);
      for (const face of [range.start, range.start + Math.floor(range.count / 2), range.start + range.count - 1]) {
        expect(buildingIdAtFace(mesh, face)).toBe(BERBIE_ID);
        expect(buildingModelNameAtFace(mesh, face)).toBe(NAME);
        expect(monumentAtFace(mesh, face)).toEqual({ id: BERBIE_ID, name: NAME });
      }
      expect(maxAltitudeOf(mesh, BERBIE_ID)).toBeCloseTo(202.9, 3);
      // La cathédrale voisine reste intacte : clocher à 78 m au-dessus de son sol (IGN 170,6 m s'il
      // est cohérent avec le relief, sinon le relief).
      const cathedralGround = Math.abs(170.6 - relief) <= 3 ? 170.6 : relief;
      expect(maxAltitudeOf(mesh, SAINTE_CECILE_ID)).toBeCloseTo(cathedralGround + 78, 3);
      // Donjon et tour de la Rivière ne sont pas construits en double.
      const ids = group.children.flatMap((m) => (m as BuildingMesh).userData.buildingIds);
      expect(ids).not.toContain(BERBIE_DONJON_ID);
      expect(ids).not.toContain(BERBIE_TOUR_RIVIERE_ID);
      expect(statsOf(group)).toMatchObject({ models: 3, modelsAtEdge: 0 });
    }
  });

  it('coupé par le bord de la zone, le palais garde l’extrusion découpée et ses parties saisies à part', () => {
    const buildings = albiMonumentsBuildings();
    const real = byId(buildings, BERBIE_ID);
    const cut = { minX: -600, minY: -600, maxX: 600, maxY: (real.bounds.minY + real.bounds.maxY) / 2 };
    const group = buildBuildings(buildings, heightmapFrom(AREA, 10, () => 160), {
      zoneBounds: cut,
      models: monumentModels({ frame: ALBI_FRAME, registry: [BERBIE_ALBI] }),
    });
    const mesh = group.getObjectByName('buildings-monument') as BuildingMesh;
    expect(mesh.userData.modelNames).toEqual({});
    expect(statsOf(group)).toMatchObject({ models: 0, modelsAtEdge: 1, absorbed: 0 });
    const ids = group.children.flatMap((m) => (m as BuildingMesh).userData.buildingIds);
    expect(ids).toContain(BERBIE_DONJON_ID);
  });
});
