import { Box3, Mesh, MeshStandardMaterial, Raycaster, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { buildingsFromFeatures } from '../../data/buildings';
import { RESPONSE_ALBI_CENTRE, ZONE_ALBI_CENTRE } from '../../data/buildings/batiment.fixtures';
import { createLocalFrame, localBounds } from '../../geo/localFrame';
import { localToScene, sceneToLocal } from '../../geo/sceneAxes';
import {
  BUILDING_INDEX_ATTRIBUTE,
  buildBuildings,
  createBuildingsBuilder,
  FACET_INDEX_ATTRIBUTE,
  type BuildingMesh,
  type BuildingsGroupUserData,
} from './buildBuildings';
import { flatHeightmap, heightmapFrom, makeBuilding, rect, syntheticCity } from './buildings.fixtures';
import { buildingIdAtFace, buildingTriangles, isBuildingMesh } from './faces';
import { BUILDING_COLORS, type BuildingSceneCategory, type RoofBuilder } from './types';

function meshes(group: ReturnType<typeof buildBuildings>): BuildingMesh[] {
  return group.children as BuildingMesh[];
}

function onlyMesh(group: ReturnType<typeof buildBuildings>): BuildingMesh {
  expect(group.children).toHaveLength(1);
  return meshes(group)[0]!;
}

function meshOf(group: ReturnType<typeof buildBuildings>, category: BuildingSceneCategory): BuildingMesh {
  const mesh = meshes(group).find((m) => m.userData.category === category);
  expect(mesh, `mesh ${category}`).toBeDefined();
  return mesh!;
}

function triangleCount(mesh: Mesh<BufferGeometry>): number {
  return mesh.geometry.getAttribute('position').count / 3;
}

function boxOf(mesh: Mesh): Box3 {
  return new Box3().setFromBufferAttribute(mesh.geometry.getAttribute('position') as never);
}

/** Sommets et normale (non normalisée) du triangle `t`. */
function triangle(mesh: Mesh<BufferGeometry>, t: number): { points: Vector3[]; normal: Vector3; center: Vector3 } {
  const position = mesh.geometry.getAttribute('position');
  const points = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, t * 3 + k));
  const normal = new Vector3().subVectors(points[1]!, points[0]!).cross(new Vector3().subVectors(points[2]!, points[0]!));
  const center = points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(3);
  return { points, normal, center };
}

function allTriangles(mesh: Mesh<BufferGeometry>) {
  return Array.from({ length: triangleCount(mesh) }, (_, t) => triangle(mesh, t));
}

describe('buildBuildings : extrusion', () => {
  const square = makeBuilding([{ outer: rect(0, 0, 10, 10), holes: [] }], { height: 12 });

  it("extrude un carré : 4 murs de 2 triangles et un toit de 2 triangles, à la bonne hauteur", () => {
    const mesh = onlyMesh(buildBuildings([square], flatHeightmap(100)));

    expect(triangleCount(mesh)).toBe(10);
    expect(mesh.userData.facetCount).toBe(5); // 4 murs + 1 toit
    const box = boxOf(mesh);
    expect(box.min.y).toBeCloseTo(99); // base 1 m sous le sol (DEFAULT_BASE_DEPTH_M)
    expect(box.max.y).toBeCloseTo(112); // sol + hauteur IGN
    // Axes de la scène : x est, z sud (= −nord).
    expect(box.min.x).toBeCloseTo(0);
    expect(box.max.x).toBeCloseTo(10);
    expect(box.min.z).toBeCloseTo(-10);
    expect(box.max.z).toBeCloseTo(0);
  });

  it("oriente toutes les faces vers l'extérieur (toit vers le haut, murs vers le dehors)", () => {
    const mesh = onlyMesh(buildBuildings([square], flatHeightmap(100)));
    const center = new Vector3(5, 0, -5);
    const roof = allTriangles(mesh).filter((t) => Math.abs(t.normal.y) > 1e-6);
    const walls = allTriangles(mesh).filter((t) => Math.abs(t.normal.y) <= 1e-6);

    expect(roof).toHaveLength(2);
    for (const t of roof) expect(t.normal.y).toBeGreaterThan(0);
    expect(walls).toHaveLength(8);
    for (const t of walls) {
      const outward = new Vector3(t.center.x - center.x, 0, t.center.z - center.z);
      expect(t.normal.dot(outward)).toBeGreaterThan(0);
    }
  });

  it('pose le toit plat à l’altitude de la gouttière, sur une facette par partie', () => {
    const mesh = onlyMesh(buildBuildings([square], flatHeightmap(100)));
    const facet = mesh.geometry.getAttribute(FACET_INDEX_ATTRIBUTE);
    const roofFacets = new Set<number>();
    allTriangles(mesh).forEach((t, i) => {
      if (t.normal.y > 0) {
        for (const p of t.points) expect(p.y).toBeCloseTo(112);
        roofFacets.add(facet.getX(i * 3));
      }
    });
    expect(roofFacets.size).toBe(1);
  });

  it('extrude un bâtiment avec une cour intérieure (murs de la cour tournés vers la cour)', () => {
    const building = makeBuilding([{ outer: rect(0, 0, 20, 20), holes: [rect(7, 7, 13, 13, true)] }], { height: 9 });
    const mesh = onlyMesh(buildBuildings([building], flatHeightmap(50)));
    const triangles = allTriangles(mesh);
    const roof = triangles.filter((t) => t.normal.y > 1e-6);
    const walls = triangles.filter((t) => Math.abs(t.normal.y) <= 1e-6);

    expect(walls).toHaveLength(16); // 4 côtés dehors + 4 côtés dans la cour
    expect(triangles.some((t) => t.normal.y < -1e-6)).toBe(false);
    // Surface du toit : 400 − 36 m², aucune facette au-dessus de la cour.
    const roofArea = roof.reduce((sum, t) => sum + t.normal.length() / 2, 0);
    expect(roofArea).toBeCloseTo(364);
    for (const t of roof) {
      const inCourtyard = t.center.x > 7 && t.center.x < 13 && -t.center.z > 7 && -t.center.z < 13;
      expect(inCourtyard).toBe(false);
    }
    // Murs de la cour : normale vers le centre de la cour (l'extérieur du bâtiment).
    const courtyard = new Vector3(10, 0, -10);
    const courtyardWalls = walls.filter((t) => Math.abs(t.center.x - 10) <= 3.01 && Math.abs(-t.center.z - 10) <= 3.01);
    expect(courtyardWalls).toHaveLength(8);
    for (const t of courtyardWalls) {
      const towardCourtyard = new Vector3(courtyard.x - t.center.x, 0, courtyard.z - t.center.z);
      expect(t.normal.dot(towardCourtyard)).toBeGreaterThan(0);
    }
  });

  it('passe toutes les positions par localToScene, moins altitudeOffset', () => {
    const mesh = onlyMesh(buildBuildings([square], flatHeightmap(100), { altitudeOffset: 90 }));
    const expected = localToScene({ x: 10, y: 10 }, 112 - 90);
    const position = mesh.geometry.getAttribute('position');
    const found = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i)).some(
      (p) => p.distanceTo(new Vector3(expected.x, expected.y, expected.z)) < 1e-6,
    );
    expect(found).toBe(true);
    expect(boxOf(mesh).min.y).toBeCloseTo(9);
  });
});

describe('buildBuildings : pose sur le relief', () => {
  // Pente vers l'est : 20 %, de 100 m en x = 0 à 104 m en x = 20.
  const slope = heightmapFrom({ minX: -50, minY: -50, maxX: 50, maxY: 50 }, 5, (x) => 100 + 0.2 * x);
  const onSlope = (overrides = {}) =>
    makeBuilding([{ outer: rect(0, 0, 20, 10), holes: [] }], { height: 8, ...overrides });

  it('enfonce la base sous le point le plus bas du terrain sous l’emprise', () => {
    const group = buildBuildings([onSlope()], slope);
    const box = boxOf(onlyMesh(group));

    expect(box.min.y).toBeCloseTo(99); // 100 (point bas) − 1 m
    expect(box.max.y).toBeCloseTo(108); // hauteur comptée depuis le point bas
    // Aucun sommet de la base au-dessus du terrain à son aplomb.
    const position = onlyMesh(group).geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      if (y < 105) expect(y).toBeLessThan(slope.heightAt(position.getX(i), -position.getZ(i)));
    }
    expect((group.userData as BuildingsGroupUserData).stats.groundSources.relief).toBe(1);
  });

  it('trouve un creux au milieu de l’emprise, pas seulement aux sommets', () => {
    // Vallon nord-sud : point bas (90 m) en x = 10, au milieu du bâtiment.
    const valley = heightmapFrom({ minX: -50, minY: -50, maxX: 50, maxY: 50 }, 5, (x) => 90 + Math.abs(x - 10));
    const box = boxOf(onlyMesh(buildBuildings([onSlope()], valley)));
    expect(box.min.y).toBeCloseTo(89);
  });

  it('utilise l’altitude sol IGN quand elle est cohérente avec le relief', () => {
    const building = onSlope({ altitudes: { groundMin: 101.5, groundMax: 104, roofMin: 109.5, roofMax: null } });
    const group = buildBuildings([building], slope);
    const box = boxOf(onlyMesh(group));

    expect(box.max.y).toBeCloseTo(109.5); // 101,5 + 8
    expect(box.min.y).toBeCloseTo(99); // toujours sous le relief
    expect((group.userData as BuildingsGroupUserData).stats.groundSources.ign).toBe(1);
  });

  it('ignore une altitude sol IGN incohérente', () => {
    const building = onSlope({ altitudes: { groundMin: 150, groundMax: null, roofMin: null, roofMax: null } });
    expect(boxOf(onlyMesh(buildBuildings([building], slope))).max.y).toBeCloseTo(108);
  });

  it('sans relief, pose les bâtiments à plat sur l’altitude 0', () => {
    const box = boxOf(onlyMesh(buildBuildings([onSlope()], null)));
    expect(box.min.y).toBeCloseTo(-1);
    expect(box.max.y).toBeCloseTo(8);
  });
});

describe('buildBuildings : catégories et correspondance face → bâtiment', () => {
  const buildings = [
    makeBuilding([{ outer: rect(0, 0, 10, 10), holes: [] }], { id: 'MAISON_A', category: 'maison' }),
    makeBuilding([{ outer: rect(20, 0, 30, 12), holes: [] }], { id: 'MAISON_B', category: 'maison', height: 6 }),
    makeBuilding([{ outer: rect(40, 0, 60, 20), holes: [] }], { id: 'IMMEUBLE', category: 'immeuble', height: 18 }),
    makeBuilding([{ outer: rect(0, 40, 30, 50), holes: [] }], { id: 'EGLISE', category: 'monument', height: 30 }),
    makeBuilding([{ outer: rect(40, 40, 44, 44), holes: [] }], { id: 'HANGAR', category: 'autre', height: 4 }),
  ];
  const group = buildBuildings(buildings, flatHeightmap(0));

  it('fait un mesh par catégorie, « autre » rattaché à immeuble', () => {
    expect(meshes(group).map((m) => m.userData.category)).toEqual(['maison', 'immeuble', 'monument']);
    expect(meshOf(group, 'maison').userData.buildingIds).toEqual(['MAISON_A', 'MAISON_B']);
    expect(meshOf(group, 'immeuble').userData.buildingIds).toEqual(['IMMEUBLE', 'HANGAR']);
    expect(meshOf(group, 'monument').userData.buildingIds).toEqual(['EGLISE']);
    expect((group.userData as BuildingsGroupUserData).stats.byCategory).toEqual({ maison: 2, immeuble: 2, monument: 1 });
  });

  it('respecte la convention des objets 3D (userData, matériau à facettes, couleur)', () => {
    expect(group.name).toBe('buildings');
    expect(group.userData.source).toBe('batiments');
    for (const mesh of meshes(group)) {
      expect(isBuildingMesh(mesh)).toBe(true);
      expect(mesh.userData.source).toBe('batiments');
      expect(mesh.name).toBe(`buildings-${mesh.userData.category}`);
      expect(mesh.material).toBeInstanceOf(MeshStandardMaterial);
      expect(mesh.material.flatShading).toBe(true);
      expect(mesh.material.color.getHex()).toBe(BUILDING_COLORS[mesh.userData.category]);
    }
  });

  it('retrouve le bâtiment de chaque face (attribut de sommet et plages de triangles)', () => {
    for (const mesh of meshes(group)) {
      const index = mesh.geometry.getAttribute(BUILDING_INDEX_ATTRIBUTE);
      const { buildingIds, triangleStarts } = mesh.userData;
      expect(triangleStarts[buildingIds.length]).toBe(triangleCount(mesh));
      buildingIds.forEach((id, b) => {
        const range = buildingTriangles(mesh, id)!;
        expect(range.count).toBeGreaterThan(0);
        for (let t = range.start; t < range.start + range.count; t++) {
          expect(buildingIdAtFace(mesh, t)).toBe(id);
          // Les trois sommets d'un triangle portent le même bâtiment.
          expect([0, 1, 2].map((k) => index.getX(t * 3 + k))).toEqual([b, b, b]);
        }
      });
    }
    expect(buildingIdAtFace(meshOf(group, 'maison'), 9999)).toBeUndefined();
    expect(buildingTriangles(meshOf(group, 'maison'), 'INCONNU')).toBeNull();
  });

  it('retrouve le bâtiment visé par un rayon (sélection à la souris)', () => {
    group.updateMatrixWorld(true);
    const target = localToScene({ x: 25, y: 6 }, 100); // au-dessus de MAISON_B
    const raycaster = new Raycaster(new Vector3(target.x, target.y, target.z), new Vector3(0, -1, 0));
    const [hit] = raycaster.intersectObject(group, true);

    expect(hit).toBeDefined();
    expect(hit!.point.y).toBeCloseTo(6);
    expect(isBuildingMesh(hit!.object)).toBe(true);
    expect(buildingIdAtFace(hit!.object as BuildingMesh, hit!.faceIndex!)).toBe('MAISON_B');
  });
});

describe('buildBuildings : réglages et cas limites', () => {
  it('ignore les bâtiments trop petits ou sans hauteur valable', () => {
    const group = buildBuildings(
      [
        makeBuilding([{ outer: rect(0, 0, 1.5, 1.5), holes: [] }], { id: 'CABANE' }),
        makeBuilding([{ outer: rect(10, 0, 20, 10), holes: [] }], { id: 'SANS_HAUTEUR', height: Number.NaN }),
        makeBuilding([{ outer: rect(30, 0, 40, 10), holes: [] }], { id: 'OK' }),
      ],
      flatHeightmap(0),
      { minArea: 4 },
    );
    const { stats } = group.userData as BuildingsGroupUserData;

    expect(onlyMesh(group).userData.buildingIds).toEqual(['OK']);
    expect(stats).toMatchObject({ input: 3, built: 1, tooSmall: 1, invalid: 1 });
  });

  it('appelle la fonction de toit pour chaque bâtiment, avec l’altitude de la gouttière', () => {
    // Toit-terrasse « surélevé » de test : un seul triangle au-dessus de la gouttière.
    const roof = vi.fn<RoofBuilder>(({ eaveAltitude }) => [
      {
        triangles: [
          { x: 0, y: 0, z: eaveAltitude + 3 },
          { x: 10, y: 0, z: eaveAltitude + 3 },
          { x: 0, y: 10, z: eaveAltitude + 3 },
        ],
      },
    ]);
    const building = makeBuilding([{ outer: rect(0, 0, 10, 10), holes: [] }], { height: 7 });
    const mesh = onlyMesh(buildBuildings([building], flatHeightmap(20), { roof }));

    expect(roof).toHaveBeenCalledTimes(1);
    expect(roof.mock.calls[0]![0]).toMatchObject({ building, eaveAltitude: 27, baseAltitude: 19 });
    expect(triangleCount(mesh)).toBe(9); // 8 triangles de murs + 1 de toit
    expect(boxOf(mesh).max.y).toBeCloseTo(30);
  });

  it('construit les bâtiments réels du centre d’Albi (cathédrale comprise)', () => {
    const frame = createLocalFrame(ZONE_ALBI_CENTRE);
    const { buildings } = buildingsFromFeatures(RESPONSE_ALBI_CENTRE.features, frame);
    const group = buildBuildings(buildings, flatHeightmap(170));
    const { stats } = group.userData as BuildingsGroupUserData;

    expect(stats.built + stats.tooSmall).toBe(buildings.length);
    expect(stats.footprintVertices.after).toBeLessThan(stats.footprintVertices.before);
    const monuments = meshOf(group, 'monument');
    const cathedral = buildingTriangles(monuments, 'BATIMENT0000000339387174')!;
    expect(cathedral).not.toBeNull();
    let top = -Infinity;
    for (let t = cathedral.start; t < cathedral.start + cathedral.count; t++) {
      for (const p of triangle(monuments, t).points) top = Math.max(top, p.y);
    }
    // Altitude sol IGN cohérente avec le relief (à moins de 3 m de 170) : la hauteur part d'elle.
    const groundMin = buildings.find((b) => b.id === 'BATIMENT0000000339387174')!.altitudes.groundMin!;
    expect(Math.abs(groundMin - 170)).toBeLessThan(3);
    expect(top).toBeCloseTo(groundMin + 38.3, 1);
  });

  it('construit une ville de la taille du centre d’Albi en un temps raisonnable', () => {
    const buildings = syntheticCity(17_000, 3000);
    const relief = heightmapFrom({ minX: -1600, minY: -1600, maxX: 1600, maxY: 1600 }, 5, (x, y) => {
      return 170 + 25 * Math.sin(x / 300) + 15 * Math.cos(y / 200);
    });
    const start = performance.now();
    const group = buildBuildings(buildings, relief);
    const duration = performance.now() - start;
    const { stats } = group.userData as BuildingsGroupUserData;

    console.info(
      `17 000 bâtiments synthétiques : ${Math.round(duration)} ms, ${stats.triangles} triangles, ` +
        `sommets d'emprise ${stats.footprintVertices.before} → ${stats.footprintVertices.after}`,
    );
    expect(stats.built).toBe(17_000);
    expect(meshes(group)).toHaveLength(3);
    expect(duration).toBeLessThan(15_000);
  });
});

describe('buildBuildings : découpe par le rectangle de la zone', () => {
  const zone = { minX: -50, minY: -50, maxX: 50, maxY: 50 };
  const ground = flatHeightmap(100);

  function statsOf(group: ReturnType<typeof buildBuildings>) {
    return (group.userData as BuildingsGroupUserData).stats;
  }

  /** Positions du mesh dans le repère local (x, y) avec l'altitude. */
  function localPositions(mesh: Mesh<BufferGeometry>): { x: number; y: number; altitude: number }[] {
    const position = mesh.geometry.getAttribute('position');
    return Array.from({ length: position.count }, (_, i) => {
      const { point, altitude } = sceneToLocal({ x: position.getX(i), y: position.getY(i), z: position.getZ(i) });
      return { ...point, altitude };
    });
  }

  function expectInsideZone(mesh: Mesh<BufferGeometry>, box = zone): void {
    // Positions en Float32 : tolérance d'un arrondi.
    const eps = 1e-3;
    for (const p of localPositions(mesh)) {
      expect(p.x).toBeGreaterThanOrEqual(box.minX - eps);
      expect(p.x).toBeLessThanOrEqual(box.maxX + eps);
      expect(p.y).toBeGreaterThanOrEqual(box.minY - eps);
      expect(p.y).toBeLessThanOrEqual(box.maxY + eps);
    }
  }

  /**
   * Volume fermé (le dessous mis à part, enterré et jamais construit) : chaque arête
   * orientée n'est parcourue qu'une fois, et son inverse une fois aussi (faces jointives,
   * orientées de façon cohérente), sauf au pied des murs, à l'altitude de la base.
   */
  function expectClosedVolume(mesh: Mesh<BufferGeometry>, baseY: number): void {
    const position = mesh.geometry.getAttribute('position');
    const key = (i: number): string =>
      [position.getX(i), position.getY(i), position.getZ(i)].map((v) => v.toFixed(3)).join(',');
    const edges = new Map<string, number>();
    for (let t = 0; t < position.count / 3; t++) {
      for (let k = 0; k < 3; k++) {
        const edge = `${key(t * 3 + k)}|${key(t * 3 + ((k + 1) % 3))}`;
        edges.set(edge, (edges.get(edge) ?? 0) + 1);
      }
    }
    for (const [edge, count] of edges) {
      expect(count, edge).toBe(1);
      const [a, b] = edge.split('|');
      if (edges.has(`${b}|${a}`)) continue;
      // Arête sans voisine : au pied des murs seulement.
      for (const p of [a!, b!]) expect(Number(p.split(',')[1]), edge).toBeCloseTo(baseY, 2);
    }
  }

  it('laisse inchangé un bâtiment entièrement dans la zone', () => {
    const building = makeBuilding([{ outer: rect(0, 0, 10, 10), holes: [rect(3, 3, 7, 7, true)] }], { id: 'DEDANS' });
    const group = buildBuildings([building], ground, { zoneBounds: zone });
    const whole = onlyMesh(buildBuildings([building], ground));

    expect(onlyMesh(group).geometry.getAttribute('position').array).toEqual(whole.geometry.getAttribute('position').array);
    expect(statsOf(group)).toMatchObject({ built: 1, clipped: 0, outside: 0 });
  });

  it('ignore un bâtiment entièrement hors de la zone', () => {
    const building = makeBuilding([{ outer: rect(60, 0, 70, 10), holes: [] }], { id: 'DEHORS' });
    const group = buildBuildings([building], ground, { zoneBounds: zone });

    expect(group.children).toHaveLength(0);
    expect(statsOf(group)).toMatchObject({ input: 1, built: 0, outside: 1, clipped: 0 });
  });

  it('découpe un bâtiment à cheval : mur fermé sur la ligne de coupe, rien hors zone, identifiant gardé', () => {
    const building = makeBuilding([{ outer: rect(40, 0, 60, 10), holes: [] }], {
      id: 'BATIMENT_A_CHEVAL',
      category: 'monument',
      height: 12,
    });
    const group = buildBuildings([building], ground, { zoneBounds: zone });
    const mesh = onlyMesh(group);

    expect(statsOf(group)).toMatchObject({ built: 1, clipped: 1, outside: 0 });
    expect(mesh.userData.category).toBe('monument');
    expect(mesh.userData.buildingIds).toEqual(['BATIMENT_A_CHEVAL']);
    for (let t = 0; t < triangleCount(mesh); t++) expect(buildingIdAtFace(mesh, t)).toBe('BATIMENT_A_CHEVAL');
    expect(triangleCount(mesh)).toBe(10); // 4 murs, toit en 2 triangles
    expectInsideZone(mesh);
    const box = boxOf(mesh);
    expect(box.max.x).toBeCloseTo(50);
    expect(box.min.y).toBeCloseTo(99);
    expect(box.max.y).toBeCloseTo(112);

    // Mur de coupe : plan x = 50, normale vers l'est (dehors), du pied à la gouttière.
    const cutWall = allTriangles(mesh).filter((t) => t.points.every((p) => Math.abs(p.x - 50) < 1e-4));
    expect(cutWall).toHaveLength(2);
    for (const t of cutWall) expect(t.normal.x).toBeGreaterThan(0);
    expect(cutWall.reduce((sum, t) => sum + t.normal.length() / 2, 0)).toBeCloseTo(10 * 13);
    expectClosedVolume(mesh, 99);
  });

  it('coupe en deux morceaux une emprise concave en L, qui restent un seul bâtiment', () => {
    // L tourné de 45° (chevron « < ») : coude à l'est, hors zone (x > 50).
    const l = [
      { x: 70, y: 0 },
      { x: 40, y: 30 },
      { x: 34, y: 24 },
      { x: 58, y: 0 },
      { x: 34, y: -24 },
      { x: 40, y: -30 },
    ];
    const building = makeBuilding([{ outer: l, holes: [] }], { id: 'EN_L', category: 'immeuble' });
    const group = buildBuildings([building], ground, { zoneBounds: zone, simplifyTolerance: 0 });
    const mesh = onlyMesh(group);

    expect(mesh.userData.buildingIds).toEqual(['EN_L']);
    expect(statsOf(group)).toMatchObject({ built: 1, clipped: 1 });
    const triangles = allTriangles(mesh);
    const roof = triangles.filter((t) => t.normal.y > 1e-6);
    // Deux morceaux quadrilatères : 2 × 4 murs de 2 triangles, 2 toits de 2 triangles.
    expect(triangles).toHaveLength(8 * 2 + 2 * 2);
    expect(roof.some((t) => t.center.z < 0)).toBe(true); // morceau nord (z = −y)
    expect(roof.some((t) => t.center.z > 0)).toBe(true); // morceau sud
    // Aucune facette au-dessus du coude retiré, entre les deux morceaux.
    for (const t of roof) expect(Math.abs(t.center.z)).toBeGreaterThan(5);
    expectInsideZone(mesh);
    expectClosedVolume(mesh, 99);
  });

  it('découpe une emprise avec cour intérieure coupée par le bord', () => {
    const building = makeBuilding([{ outer: rect(30, -20, 70, 20), holes: [rect(40, -10, 60, 10, true)] }], {
      id: 'COUR',
      height: 9,
    });
    const mesh = onlyMesh(buildBuildings([building], ground, { zoneBounds: zone }));
    const triangles = allTriangles(mesh);
    const roof = triangles.filter((t) => t.normal.y > 1e-6);

    expect(roof.reduce((sum, t) => sum + t.normal.length() / 2, 0)).toBeCloseTo(20 * 40 - 10 * 20);
    // Contour en C de 8 côtés : 8 murs, dont 2 sur la ligne de coupe.
    expect(triangles.filter((t) => Math.abs(t.normal.y) <= 1e-6)).toHaveLength(16);
    const cutWalls = triangles.filter((t) => t.points.every((p) => Math.abs(p.x - 50) < 1e-4));
    expect(cutWalls).toHaveLength(4);
    expectInsideZone(mesh);
    expectClosedVolume(mesh, 99);
  });

  it('fait disparaître un morceau plus petit que minArea après découpe', () => {
    // 0,5 m × 4 m dans la zone : 2 m² < 4 m².
    const building = makeBuilding([{ outer: rect(49.5, 0, 60, 4), holes: [] }], { id: 'BORD' });
    const group = buildBuildings([building], ground, { zoneBounds: zone, minArea: 4 });

    expect(group.children).toHaveLength(0);
    expect(statsOf(group)).toMatchObject({ built: 0, tooSmall: 1, outside: 0 });
  });

  it('garde les bâtiments entiers avec clipToZone: false', () => {
    const building = makeBuilding([{ outer: rect(40, 0, 60, 10), holes: [] }]);
    const group = buildBuildings([building], ground, { zoneBounds: zone, clipToZone: false });

    expect(boxOf(onlyMesh(group)).max.x).toBeCloseTo(60);
    expect(statsOf(group)).toMatchObject({ built: 1, clipped: 0, outside: 0 });
  });

  it('découpe une ville synthétique bruitée : volumes fermés, rien hors zone', () => {
    const buildings = syntheticCity(3000, 1200, 3);
    // Bords qui tombent au milieu des îlots (pas de 1200 / 55 m environ).
    const box = { minX: -401.3, minY: -377.7, maxX: 388.9, maxY: 412.1 };
    const group = buildBuildings(buildings, ground, { zoneBounds: box });
    const stats = statsOf(group);

    expect(stats.clipped).toBeGreaterThan(50);
    expect(stats.outside).toBeGreaterThan(1000);
    expect(stats.built + stats.tooSmall + stats.outside).toBe(3000);
    for (const mesh of meshes(group)) {
      expectInsideZone(mesh, box);
      expectClosedVolume(mesh, 99);
    }
  });

  it('découpe les bâtiments réels du centre d’Albi (cathédrale coupée au coin) : rien ne dépasse du bloc', () => {
    const frame = createLocalFrame(ZONE_ALBI_CENTRE);
    const { buildings } = buildingsFromFeatures(RESPONSE_ALBI_CENTRE.features, frame);
    const cathedral = buildings.find((b) => b.id === 'BATIMENT0000000339387174')!;
    // Zone dont le coin nord-est tombe au milieu de la cathédrale (emprise réelle, concave).
    const bounds = {
      ...localBounds(frame),
      maxX: (cathedral.bounds.minX + cathedral.bounds.maxX) / 2,
      maxY: (cathedral.bounds.minY + cathedral.bounds.maxY) / 2,
    };
    const group = buildBuildings(buildings, flatHeightmap(170), { zoneBounds: bounds });
    const stats = statsOf(group);

    expect(stats.built + stats.tooSmall + stats.outside).toBe(buildings.length);
    expect(stats.clipped).toBeGreaterThan(0);
    expect(stats.outside).toBeGreaterThan(0);
    for (const mesh of meshes(group)) expectInsideZone(mesh, bounds);

    const monuments = meshOf(group, 'monument');
    const range = buildingTriangles(monuments, cathedral.id)!;
    expect(range.count).toBeGreaterThan(0);
    const cut = allTriangles(monuments)
      .slice(range.start, range.start + range.count)
      .filter((t) => t.points.every((p) => Math.abs(p.x - bounds.maxX) < 1e-3));
    expect(cut.length).toBeGreaterThan(0); // mur de coupe sur le bord est
    // Volume fermé, cathédrale seule.
    const single = buildBuildings([cathedral], flatHeightmap(170), { zoneBounds: bounds });
    const mesh = onlyMesh(single);
    expectClosedVolume(mesh, Math.min(...localPositions(mesh).map((p) => p.altitude)));
  });
});

describe('buildBuildings : construction pas à pas', () => {
  it('normales calculées au fil de la construction : exactement celles de computeVertexNormals', () => {
    const slope = heightmapFrom({ minX: -400, minY: -400, maxX: 400, maxY: 400 }, 20, (x, y) => 100 + 0.03 * x - 0.02 * y);
    for (const detail of ['simple', 'detaille'] as const) {
      const group = buildBuildings(syntheticCity(150, 600, 9), slope, { detail });
      for (const mesh of meshes(group)) {
        const normals = (mesh.geometry.getAttribute('normal').array as Float32Array).slice();
        mesh.geometry.computeVertexNormals();
        expect(normals).toEqual(mesh.geometry.getAttribute('normal').array);
      }
    }
  });

  it('createBuildingsBuilder : même groupe que buildBuildings, bâtiment par bâtiment', () => {
    const buildings = syntheticCity(120, 500, 4);
    const options = { detail: 'detaille' as const, zoneBounds: { minX: -200, minY: -200, maxX: 200, maxY: 200 } };
    const whole = buildBuildings(buildings, flatHeightmap(100), options);
    const builder = createBuildingsBuilder(buildings, flatHeightmap(100), options);
    for (const building of buildings) builder.add(building);
    expect(builder.added).toBe(buildings.length);
    const stepwise = builder.finish();
    expect((stepwise.userData as BuildingsGroupUserData).stats).toEqual((whole.userData as BuildingsGroupUserData).stats);
    meshes(whole).forEach((mesh, i) => {
      const other = meshes(stepwise)[i]!;
      expect(other.geometry.getAttribute('position').array).toEqual(mesh.geometry.getAttribute('position').array);
      expect(other.userData.buildingIds).toEqual(mesh.userData.buildingIds);
    });
  });
});
