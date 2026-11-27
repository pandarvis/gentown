import { Mesh, MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { buildOsmData } from '../../data/osm';
import { RESPONSE_ALBI, ZONE_ALBI } from '../../data/osm/overpass.fixtures';
import { createLocalFrame } from '../../geo/localFrame';
import { gridRelief, vertices } from './ground.fixtures';
import { PALETTE } from '../palette';
import { buildGround, GROUND_COLORS, GROUND_SOURCE, TREE_TRUNK_COLOR, type GroundMeshCategory } from './index';

const frame = createLocalFrame(ZONE_ALBI);
const albi = buildOsmData(RESPONSE_ALBI, frame);

function meshes(root: ReturnType<typeof buildGround>): Mesh[] {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof Mesh) out.push(o);
  });
  return out;
}

describe('buildGround', () => {
  const relief = gridRelief((x, y) => 170 + 0.02 * x - 0.01 * y, 400, 5);
  const ground = buildGround(albi, relief);

  it('réunit végétation, eau et routes', () => {
    expect(ground.name).toBe('sol');
    expect(ground.children.map((c) => c.name)).toEqual(['vegetation', 'eau', 'routes']);
  });

  it('pose la catégorie, la source et un matériau à facettes planes sur chaque mesh', () => {
    const all = meshes(ground);
    const categories = new Set(all.map((m) => m.userData.category as GroundMeshCategory));
    // Le Pont-Vieux (wikidata Q3396772) est un monument ; le reste garde sa catégorie.
    expect([...categories].sort()).toEqual(['eau', 'monument', 'route', 'vegetation']);

    for (const mesh of all) {
      const category = mesh.userData.category as GroundMeshCategory;
      expect(['route', 'eau', 'vegetation', 'monument']).toContain(category);
      expect(mesh.userData.source).toBe(GROUND_SOURCE);
      expect(mesh.material).toBeInstanceOf(MeshStandardMaterial);
      const material = mesh.material as MeshStandardMaterial;
      expect(material.flatShading).toBe(true);
      const expected =
        mesh.userData.kind === 'troncs'
          ? TREE_TRUNK_COLOR
          : category === 'monument'
            ? PALETTE.monument
            : GROUND_COLORS[category];
      expect(material.color.getHex()).toBe(expected);
    }
  });

  it('construit les objets du centre d’Albi (Tarn, Pont-Vieux, rues)', () => {
    const routes = ground.getObjectByName('routes')!;
    const eau = ground.getObjectByName('eau')!;
    expect(routes.userData.roads).toBeGreaterThan(0);
    expect(routes.userData.roads + routes.userData.bridges + routes.userData.skipped).toBe(albi.roads.length);
    expect(eau.userData.surfaces).toBeGreaterThan(0);
    for (const m of meshes(ground)) expect(vertices(m).every((v) => Number.isFinite(v.altitude))).toBe(true);
  });

  it('fusionne les géométries : peu de meshes, quel que soit le nombre d’objets', () => {
    expect(meshes(ground).length).toBeLessThanOrEqual(8);
  });

  it('pose tout à plat sans relief', () => {
    const flat = buildGround(albi, null, { baseAltitude: 0 });
    for (const m of meshes(flat)) {
      for (const v of vertices(m)) expect(Math.abs(v.altitude)).toBeLessThan(31);
    }
  });

  it('soustrait baseAltitude de toutes les altitudes', () => {
    const shifted = buildGround(albi, relief, { baseAltitude: 170 });
    const a = meshes(ground)[0]!;
    const b = meshes(shifted)[0]!;
    expect(vertices(b)[0]!.altitude).toBeCloseTo(vertices(a)[0]!.altitude - 170, 3);
  });
});
