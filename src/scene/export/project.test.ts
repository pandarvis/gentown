import { describe, expect, it } from 'vitest';
import type { ScenePoint } from '../../geo/sceneAxes';
import { testFrame } from './export.fixtures';
import type { SceneFacet } from './merge';
import { projectFacet } from './project';
import type { FacetSourceMesh } from './sources';
import { ExportView } from './view';

const MESH: FacetSourceMesh = { name: 'test', category: 'eau', source: 'osm', positions: new Float32Array() };
const UP = { x: 0, y: 1, z: 0 };
const round = (v: number): number => Math.round(v * 1e9) / 1e9;

/** Polygone horizontal (y = 0) donné en (x, nord) : sens trigonométrique vu d'en haut. */
function flat(outer: [number, number][], holes: [number, number][][] = []): SceneFacet {
  const p = ([x, north]: [number, number]): ScenePoint => ({ x, y: 0, z: -north });
  return { mesh: MESH, buildingIndex: -1, normal: UP, outer: outer.map(p), holes: holes.map((h) => h.map(p)), triangles: 1 };
}

describe('projectFacet', () => {
  // Vue à plomb, orthographique, 20 m × 20 m sur 200 × 200 mm, nord en haut de la pièce.
  const view = new ExportView(
    testFrame({ projection: 'orthographique', position: { x: 0, y: 50, z: 0 }, target: { x: 0, y: 0, z: 0 }, halfHeight: 10, widthMm: 200, heightMm: 200 }),
  );

  it('un polygone dans le cadre : projeté tel quel, x vers la droite (est), y vers le bas (sud)', () => {
    const [piece, ...rest] = projectFacet(flat([[0, 0], [5, 0], [5, 5], [0, 5]]), view);
    expect(rest).toHaveLength(0);
    expect(piece!.clipped).toBe(false);
    expect(piece!.outer.map((p) => [round(p.x), round(p.y)])).toEqual([
      [100, 100],
      [150, 100],
      [150, 50],
      [100, 50],
    ]);
    expect(piece!.depth).toEqual({ min: 50, max: 50, mean: 50 });
    expect(piece!.areaMm2).toBeCloseTo(2500, 9);
  });

  it('un U concave coupé par le bord du cadre : deux morceaux fermés, sans arête aller-retour', () => {
    // Branches de x = ±4 à ±8, du sud (−8) au nord (14) ; le fond (−8 à −4) dans le cadre,
    // le nord coupé par le bord haut (10)… et un U ouvert au sud coupé par le bord bas.
    const u = flat([
      [-8, 14],
      [-8, -14],
      [8, -14],
      [8, 14],
      [4, 14],
      [4, -4],
      [-4, -4],
      [-4, 14],
    ]);
    // Le fond du U (−14 à −4) passe sous le bord bas (−10) : on garde un seul morceau, en U.
    const pieces = projectFacet(u, view);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.clipped).toBe(true);

    // Retourné (fond au nord, hors cadre) : les deux branches seules sont dans le cadre.
    const n = flat([
      [-8, -14],
      [-4, -14],
      [-4, 12],
      [4, 12],
      [4, -14],
      [8, -14],
      [8, 16],
      [-8, 16],
    ]);
    const branches = projectFacet(n, view);
    expect(branches).toHaveLength(2);
    for (const b of branches) {
      expect(b.outer).toHaveLength(4);
      // Chaque branche : 4 m de large (x de 4 à 8) × 20 m de haut (le cadre).
      expect(b.areaMm2).toBeCloseTo(40 * 200, 6);
    }
  });

  it('un trou coupé par le bord devient une encoche', () => {
    const square = flat(
      [
        [-15, -15],
        [15, -15],
        [15, 15],
        [-15, 15],
      ],
      [
        [
          [5, -2],
          [5, 2],
          [12, 2],
          [12, -2],
        ],
      ],
    );
    const [piece, ...rest] = projectFacet(square, view);
    expect(rest).toHaveLength(0);
    expect(piece!.holes).toHaveLength(0);
    // Le cadre entier moins l'encoche de 5 m × 4 m.
    expect(piece!.areaMm2).toBeCloseTo(200 * 200 - 50 * 40, 6);
    expect(piece!.outer.length).toBeGreaterThan(4);
    for (const p of piece!.outer) expect(p.depth).toBeCloseTo(50, 9);
  });

  it('profondeur des sommets créés par la découpe : celle du plan, exacte en perspective', () => {
    const persp = new ExportView(testFrame({ position: { x: 0, y: 10, z: 10 }, target: { x: 0, y: 0, z: 0 }, fovDeg: 40 }));
    const ground = flat([
      [-100, -100],
      [100, -100],
      [100, 100],
      [-100, 100],
    ]);
    const [piece] = projectFacet(ground, persp);
    expect(piece!.outer).toHaveLength(4);
    for (const p of piece!.outer) {
      // Recalcule le point du sol vu en ce point de la pièce, par le rayon de la caméra.
      const tan = Math.tan((20 * Math.PI) / 180);
      const ndcX = (2 * p.x) / 300 - 1;
      const ndcY = 1 - (2 * p.y) / 300;
      // Repère caméra : regard (0, −1, −1)/√2, haut (0, 1, −1)/√2, droite (1, 0, 0).
      const s = Math.SQRT1_2;
      const ray = { x: ndcX * tan, y: -s + ndcY * tan * s, z: -s - ndcY * tan * s };
      const t = -10 / ray.y; // jusqu'au sol (y = 0) depuis y = 10
      const point = { x: ray.x * t, y: 0, z: 10 + ray.z * t };
      const depth = (point.x - 0) * 0 + (point.y - 10) * -s + (point.z - 10) * -s;
      expect(p.depth).toBeCloseTo(depth, 6);
    }
  });
});
