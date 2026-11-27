import { describe, expect, it } from 'vitest';
import {
  buildBuildings,
  buildingIdAtFace,
  buildingModelNameAtFace,
  buildingTriangles,
  type BuildBuildingsStats,
  type BuildingMesh,
} from '../buildings';
import { heightmapFrom } from '../buildings/buildings.fixtures';
import { buildSaintSalvi, SAINT_SALVI, SAINT_SALVI_ALBI, SAINT_SALVI_ID, SAINT_SALVI_NORTH_AISLE_ID } from './albi/saintSalvi';
import { facetPlanarityError, isClosed, signedVolume } from './checks';
import { monumentAtFace } from './index';
import type { Solid } from './lowpoly';
import { monumentModels, placeMonument } from './monumentModels';
import { albiMonumentsBuildings, ALBI_FRAME, byId, overlap } from './monuments.fixtures';

const NAME = "Collégiale Saint-Salvi d'Albi";

function zs(solids: readonly Solid[], parts?: readonly string[]): number[] {
  return solids.filter((s) => !parts || parts.includes(s.part)).flatMap((s) => s.facets.flatMap((f) => f.triangles.map((p) => p.z)));
}

function maxZ(solids: readonly Solid[], ...parts: string[]): number {
  return Math.max(...zs(solids, parts.length > 0 ? parts : undefined));
}

function footprint(solids: readonly Solid[], part: string) {
  return solids.filter((s) => s.part === part).flatMap((s) => s.footprint);
}

/** Altitude maximale (axe `y` de la scène) des triangles d'un bâtiment dans un mesh. */
function maxAltitudeOf(mesh: BuildingMesh, id: string): number {
  const range = buildingTriangles(mesh, id)!;
  const position = mesh.geometry.getAttribute('position');
  let max = -Infinity;
  for (let v = range.start * 3; v < (range.start + range.count) * 3; v++) max = Math.max(max, position.getY(v));
  return max;
}

const TOWER = ['clocher-roman', 'clocher-gothique', 'clocher-brique'];

describe('modèle de la collégiale Saint-Salvi', () => {
  const solids = buildSaintSalvi({ bottom: -1.5 });
  const z = (altitude: number) => altitude - SAINT_SALVI.groundReference;

  it('n’est fait que de volumes fermés, bien orientés, à facettes planes', () => {
    expect(solids.length).toBeGreaterThan(25);
    for (const solid of solids) {
      expect(isClosed(solid.facets), solid.part).toBe(true);
      expect(signedVolume(solid.facets), solid.part).toBeGreaterThan(0);
      for (const facet of solid.facets) expect(facetPlanarityError(facet), solid.part).toBeLessThan(1e-6);
    }
    expect(Math.min(...zs(solids))).toBe(-1.5);
  });

  it('niveaux réels (LiDAR HD) : tour de guet à 210,1 m, clocher à 201 m, nef à 197,3 m, galerie du cloître à 178,8 m', () => {
    expect(maxZ(solids)).toBeCloseTo(z(210.1), 6);
    expect(maxZ(solids, 'tour-de-guet')).toBeCloseTo(z(210.1), 6);
    expect(maxZ(solids, ...TOWER)).toBeCloseTo(z(201), 6);
    expect(maxZ(solids, 'nef')).toBeCloseTo(z(195), 6);
    expect(maxZ(solids, 'toits')).toBeCloseTo(z(197.3), 6);
    expect(maxZ(solids, 'tour-sud')).toBeCloseTo(z(202.5), 6);
    expect(maxZ(solids, 'cloitre')).toBeCloseTo(z(178.8), 6);
    // Le clocher domine la nef d'au moins 3,5 m, la tour de guet de plus de 12 m.
    expect(maxZ(solids, ...TOWER) - maxZ(solids, 'toits')).toBeGreaterThan(3.5);
    expect(maxZ(solids, 'tour-de-guet') - maxZ(solids, 'toits')).toBeGreaterThan(12);
  });

  it('clocher : trois étages superposés en léger retrait (pierre romane, pierre gothique, brique)', () => {
    const stages = TOWER.map((part) => solids.find((s) => s.part === part)!);
    const width = (s: Solid) => Math.max(...s.footprint.map((p) => p.x)) - Math.min(...s.footprint.map((p) => p.x));
    for (let i = 1; i < stages.length; i++) {
      expect(width(stages[i]!)).toBeLessThan(width(stages[i - 1]!));
      expect(Math.min(...zs([stages[i]!]))).toBeCloseTo(Math.max(...zs([stages[i - 1]!])), 9);
    }
    // La tour de guet est posée sur le clocher, dans son emprise.
    const guet = footprint(solids, 'tour-de-guet');
    const top = footprint(solids, 'clocher-brique');
    expect(Math.min(...guet.map((p) => p.x))).toBeGreaterThanOrEqual(Math.min(...top.map((p) => p.x)));
    expect(Math.min(...guet.map((p) => p.y))).toBeGreaterThanOrEqual(Math.min(...top.map((p) => p.y)));
  });

  it('plan : clocher au nord, cloître au sud, chevet à l’est', () => {
    expect(Math.min(...footprint(solids, 'clocher-roman').map((p) => p.y))).toBeGreaterThan(10);
    expect(Math.max(...footprint(solids, 'cloitre').map((p) => p.y))).toBeLessThan(-20);
    expect(Math.max(...footprint(solids, 'chevet').map((p) => p.x))).toBeGreaterThan(27);
    // Galerie du cloître : 9 piles, un mur, un linteau, un toit en appentis.
    expect(solids.filter((s) => s.part === 'cloitre')).toHaveLength(SAINT_SALVI.cloister.piers + 3);
  });
});

describe('collégiale posée sur son emprise BD TOPO', () => {
  const buildings = albiMonumentsBuildings();
  const real = byId(buildings, SAINT_SALVI_ID);
  const placed = placeMonument(SAINT_SALVI_ALBI, real, buildings);
  const parts = buildSaintSalvi({ bottom: 0 }).map((s) => s.part);

  it('orientée selon l’emprise : nef vers l’est-nord-est', () => {
    const degrees = (placed.placement.angle * 180) / Math.PI;
    expect(degrees).toBeGreaterThan(5);
    expect(degrees).toBeLessThan(20);
  });

  it('emprise de l’église proche des emprises BD TOPO (église et bas-côté nord)', () => {
    const model = placed.outlines.filter((_, i) => parts[i] !== 'cloitre');
    const reference = [real, byId(buildings, SAINT_SALVI_NORTH_AISLE_ID)].map((b) => b.footprint[0]!.outer);
    const { covered, inside } = overlap(model, reference);
    expect(covered).toBeGreaterThan(0.9);
    expect(inside).toBeGreaterThan(0.9);
  });

  it('remplace le bas-côté nord, saisi à part, mais aucun voisin', () => {
    expect(placed.absorbs).toEqual([SAINT_SALVI_NORTH_AISLE_ID]);
  });
});

describe('buildBuildings avec la collégiale', () => {
  it('catégorie monument, face → bâtiment et monument, tour de guet à 210,1 m', () => {
    const buildings = albiMonumentsBuildings();
    const group = buildBuildings(buildings, heightmapFrom({ minX: -600, minY: -600, maxX: 600, maxY: 600 }, 10, () => 174), {
      models: monumentModels({ frame: ALBI_FRAME }),
    });
    const mesh = group.getObjectByName('buildings-monument') as BuildingMesh;
    expect(mesh.userData.modelNames?.[SAINT_SALVI_ID]).toBe(NAME);
    const range = buildingTriangles(mesh, SAINT_SALVI_ID)!;
    expect(range.count).toBeGreaterThan(300);
    for (const face of [range.start, range.start + Math.floor(range.count / 2), range.start + range.count - 1]) {
      expect(buildingIdAtFace(mesh, face)).toBe(SAINT_SALVI_ID);
      expect(buildingModelNameAtFace(mesh, face)).toBe(NAME);
      expect(monumentAtFace(mesh, face)).toEqual({ id: SAINT_SALVI_ID, name: NAME });
    }
    // Sol IGN 174,3 m (cohérent avec le relief à 174 m) : sommet à 210,1 m.
    expect(maxAltitudeOf(mesh, SAINT_SALVI_ID)).toBeCloseTo(210.1, 3);
    const ids = group.children.flatMap((m) => (m as BuildingMesh).userData.buildingIds);
    expect(ids).not.toContain(SAINT_SALVI_NORTH_AISLE_ID);
    expect((group.userData as { stats: BuildBuildingsStats }).stats).toMatchObject({ models: 3, absorbed: 3 });
  });
});
