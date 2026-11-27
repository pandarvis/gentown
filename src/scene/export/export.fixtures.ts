/**
 * Cadrages et meshes de test de l'export (sans WebGL).
 */
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import type { ScenePoint } from '../../geo/sceneAxes';
import { EXPORT_FRAME_AXES, EXPORT_FRAME_VERSION, type ExportFrame } from '../exportFrame';
import type { SceneCategory } from '../palette';

const sub = (a: ScenePoint, b: ScenePoint): ScenePoint => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const unit = (a: ScenePoint): ScenePoint => {
  const l = Math.hypot(a.x, a.y, a.z);
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};

export interface TestFrameInput {
  readonly projection?: 'perspective' | 'orthographique';
  readonly position: ScenePoint;
  readonly target: ScenePoint;
  /** Champ vertical (perspective), 30° par défaut. */
  readonly fovDeg?: number;
  /** Demi-hauteur (orthographique), 10 m par défaut. */
  readonly halfHeight?: number;
  readonly near?: number;
  readonly far?: number;
  /** Pièce, 300 × 300 mm par défaut. */
  readonly widthMm?: number;
  readonly heightMm?: number;
}

/** Un cadrage complet (contrat version 1) pour une caméra donnée. */
export function testFrame(input: TestFrameInput): ExportFrame {
  const widthMm = input.widthMm ?? 300;
  const heightMm = input.heightMm ?? 300;
  const aspect = widthMm / heightMm;
  const ortho = input.projection === 'orthographique';
  const direction = unit(sub(input.target, input.position));
  // Haut : la verticale, rendue perpendiculaire au regard (le nord si l'on regarde à plomb).
  const vertical = Math.abs(direction.y) > 0.999 ? { x: 0, y: 0, z: -1 } : { x: 0, y: 1, z: 0 };
  const k = vertical.x * direction.x + vertical.y * direction.y + vertical.z * direction.z;
  const up = unit({ x: vertical.x - k * direction.x, y: vertical.y - k * direction.y, z: vertical.z - k * direction.z });
  const halfHeight = input.halfHeight ?? 10;
  const distance = Math.hypot(...Object.values(sub(input.target, input.position)));
  return {
    version: EXPORT_FRAME_VERSION,
    createdAt: '2026-11-27T12:00:00.000Z',
    axes: EXPORT_FRAME_AXES,
    zone: { bbox: { west: 2.1364, south: 43.924, east: 2.1488, north: 43.933 }, origin: { lon: 2.1426, lat: 43.9285 }, extent: null },
    format: { id: 'sur-mesure', label: `${widthMm / 10} × ${heightMm / 10} cm`, widthMm, heightMm, orientation: aspect > 1 ? 'paysage' : aspect < 1 ? 'portrait' : 'carre' },
    aspect,
    camera: {
      projection: ortho ? 'orthographique' : 'perspective',
      position: input.position,
      target: input.target,
      direction,
      up,
      fovDeg: ortho ? null : (input.fovDeg ?? 30),
      halfWidth: ortho ? halfHeight * aspect : null,
      halfHeight: ortho ? halfHeight : null,
      near: input.near ?? 1,
      far: input.far ?? 1000,
    },
    view: { mode: 'ciel', referenceDistance: distance },
    scale: { metersPerCm: 1, ratio: 100, label: '1 cm ≈ 1 m' },
    screen: { viewport: { width: 1000, height: 1000 }, frame: { left: 0, top: 0, width: 1000, height: 1000 } },
  };
}

type Triangle = readonly [ScenePoint, ScenePoint, ScenePoint];

/** Mesh non indexé d'une catégorie, avec `userData` (et attributs entiers facultatifs). */
export function testMesh(
  triangles: readonly Triangle[],
  userData: Record<string, unknown> & { category: SceneCategory; source: string },
  attributes: Record<string, readonly number[]> = {},
  name = `${userData.category}-test`,
): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(triangles.flatMap((t) => t.flatMap((p) => [p.x, p.y, p.z]))), 3));
  for (const [key, values] of Object.entries(attributes)) {
    // Une valeur par triangle, recopiée sur ses trois sommets.
    geometry.setAttribute(key, new BufferAttribute(new Uint32Array(values.flatMap((v) => [v, v, v])), 1));
  }
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ flatShading: true }));
  mesh.name = name;
  mesh.userData = { ...userData };
  return mesh;
}

/** Les 12 triangles (6 faces, sens trigonométrique vu de dehors) d'une boîte. */
export function boxTriangles(min: ScenePoint, max: ScenePoint): { triangles: Triangle[]; faces: number[] } {
  const p = (x: number, y: number, z: number): ScenePoint => ({ x: x ? max.x : min.x, y: y ? max.y : min.y, z: z ? max.z : min.z });
  // Quadrilatères a b c d, trigonométriques vus de dehors.
  const quads: [ScenePoint, ScenePoint, ScenePoint, ScenePoint][] = [
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)], // +x
    [p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)], // −x
    [p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)], // +y
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)], // −y
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)], // +z
    [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)], // −z
  ];
  const triangles: Triangle[] = [];
  const faces: number[] = [];
  quads.forEach(([a, b, c, d], i) => {
    triangles.push([a, b, c], [a, c, d]);
    faces.push(i, i);
  });
  return { triangles, faces };
}

/** Un bâtiment cubique (mesh de bâtiments : `buildingIndex`, `facetIndex`, identifiants). */
export function cubeBuilding(
  half = 5,
  userData: Record<string, unknown> = {},
  category: SceneCategory = 'maison',
): Mesh {
  const { triangles, faces } = boxTriangles({ x: -half, y: -half, z: -half }, { x: half, y: half, z: half });
  return testMesh(
    triangles,
    {
      category,
      source: 'batiments',
      buildingIds: ['BATIMENT0000000000000001'],
      triangleStarts: new Uint32Array([0, triangles.length]),
      facetCount: 6,
      modelNames: {},
      ...userData,
    },
    { buildingIndex: faces.map(() => 0), facetIndex: faces },
    `buildings-${category}`,
  );
}

/**
 * Grille horizontale à l'altitude `y` (triangles vers le haut), de `min` à `max` en x et z,
 * `cells` mailles de côté ; `skip(i, j)` retire des mailles (trous).
 */
export function gridTriangles(
  min: number,
  max: number,
  cells: number,
  y = 0,
  skip: (i: number, j: number) => boolean = () => false,
): Triangle[] {
  const step = (max - min) / cells;
  const out: Triangle[] = [];
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      if (skip(i, j)) continue;
      const x0 = min + i * step;
      const z0 = min + j * step;
      const a = { x: x0, y, z: z0 };
      const b = { x: x0, y, z: z0 + step };
      const c = { x: x0 + step, y, z: z0 + step };
      const d = { x: x0 + step, y, z: z0 };
      // Vu d'en haut (y vers soi), a → b → c est trigonométrique.
      out.push([a, b, c], [a, c, d]);
    }
  }
  return out;
}

/** Groupe « ville » de test. */
export function testCity(...meshes: Mesh[]): Group {
  const group = new Group();
  group.name = 'ville';
  for (const mesh of meshes) group.add(mesh);
  group.updateMatrixWorld(true);
  return group;
}
