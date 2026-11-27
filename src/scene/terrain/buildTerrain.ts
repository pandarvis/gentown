/**
 * Maillage low poly du terrain à partir du relief (`Heightmap`).
 *
 * Fonction pure, sans WebGL : elle tourne dans Node (tests). Le maillage est placé dans
 * les axes de la scène par `localToScene` (est = +x, haut = +y, nord = −z), aux altitudes
 * réelles (m) multipliées par `verticalExaggeration`.
 */
import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial } from 'three';
import { createHeightmap, type Heightmap } from '../../data/terrain';
import type { ZoneSource } from '../../data/zone/types';
import type { LocalBBox } from '../../geo/types';
import { localToScene } from '../../geo/sceneAxes';
import { PALETTE } from '../palette';
import { fillNoData, TERRAIN_NO_DATA_ELEVATION } from './fillNoData';
import { RTIN_MAX_LEVELS, triangulateGrid, type FineGrid } from './rtin';
import {
  carveContourTriangles,
  carveInsideNodes,
  contourNodes,
  TERRAIN_WATER_DEPTH_M,
  type TerrainWaterSurface,
} from './water';

/** Distance visée entre deux sommets du maillage de base (m). */
export const TERRAIN_MESH_STEP_M = 20;

/**
 * Niveaux d'affinage là où la pente change : chaque niveau divise par deux le côté des
 * plus petits triangles. 2 niveaux avec un pas de 20 m : jusqu'à 5 m, le pas du relief.
 */
export const TERRAIN_REFINE_LEVELS = 2;

/** Écart vertical toléré entre le maillage et le relief avant d'affiner (m). */
export const TERRAIN_MAX_ERROR_M = 1;

/** Couleur du relief, tirée de la palette centralisée (`src/scene/palette.ts`). */
export const TERRAIN_COLOR = PALETTE.relief;

/** Catégorie des facettes du terrain, pour l'export SVG. */
export const TERRAIN_CATEGORY = 'relief';

/** Source des données du terrain (voir `ZoneSource` et ses attributions). */
export const TERRAIN_SOURCE: ZoneSource = 'relief';

/** Nom de l'objet three.js du terrain. */
export const TERRAIN_NAME = 'terrain';

export interface TerrainMeshOptions {
  /** Distance visée entre deux sommets du maillage de base (m). Défaut : `TERRAIN_MESH_STEP_M`. */
  readonly step?: number;
  /** Niveaux d'affinage (0 : maillage régulier). Défaut : `TERRAIN_REFINE_LEVELS`. */
  readonly refineLevels?: number;
  /** Écart toléré avant d'affiner (m) ; `Infinity` : jamais. Défaut : `TERRAIN_MAX_ERROR_M`. */
  readonly maxError?: number;
  /** Multiplie les altitudes. Défaut : 1 (proportions réelles). */
  readonly verticalExaggeration?: number;
  /** Emprise locale à mailler (m). Défaut : celle du relief. Hors du relief, le bord est prolongé. */
  readonly bounds?: LocalBBox;
  /** Altitude du terrain si aucun nœud du relief n'a de donnée (m). Défaut : 0. */
  readonly noDataElevation?: number;
  /**
   * Surfaces d'eau sous lesquelles creuser le terrain (voir `water.ts`) : leur plan d'eau
   * vient de `waterPlanes` (`src/scene/ground/water.ts`), la règle partagée avec l'eau
   * dessinée. Défaut : aucune.
   */
  readonly water?: readonly TerrainWaterSurface[];
  /** Profondeur du terrain sous le plan d'eau (m). Défaut : `TERRAIN_WATER_DEPTH_M`. */
  readonly waterDepth?: number;
  /**
   * Vrai : le maillage descend jusqu'au pas fin le long des contours d'eau (berges plus
   * fines ; sur le centre d'Albi, environ +4 000 triangles). Défaut : vrai.
   */
  readonly refineAlongWater?: boolean;
}

/** Ce que porte `userData` de chaque objet 3D de gentown. */
export interface TerrainUserData {
  readonly category: typeof TERRAIN_CATEGORY;
  readonly source: ZoneSource;
}

export type TerrainMesh = Mesh<BufferGeometry, MeshStandardMaterial> & { userData: TerrainUserData };

function assertPositive(name: string, value: number): void {
  if (!(value > 0) || !Number.isFinite(value)) {
    throw new RangeError(`${name} invalide : ${value}.`);
  }
}

/** Relief sans nœud « sans donnée ». */
function withoutNoData(heightmap: Heightmap, fallback: number): Heightmap {
  if (heightmap.noDataCount === 0) return heightmap;
  const { bounds, columns, rows, step } = heightmap;
  return createHeightmap({ bounds, columns, rows, step, heights: fillNoData(heightmap, fallback) });
}

/**
 * Construit le maillage low poly du terrain : triangles à facettes planes (géométrie non
 * indexée, une normale par face), matériau `MeshStandardMaterial` en `flatShading`.
 *
 * Le maillage de base a un sommet tous les `step` mètres environ (le pas est ajusté pour
 * tomber juste sur l'emprise) ; il s'affine là où la pente change (voir `rtin.ts`).
 * Chaque sommet est exactement à l'altitude `heightAt(x, y)` du relief (comblé), multipliée
 * par `verticalExaggeration`, sauf sous les surfaces d'eau données (`water`) : le terrain y
 * passe `waterDepth` sous le plan d'eau, et le maillage descend au pas fin le long de leurs
 * contours (voir `water.ts`).
 */
export function buildTerrain(heightmap: Heightmap, options: TerrainMeshOptions = {}): TerrainMesh {
  const step = options.step ?? TERRAIN_MESH_STEP_M;
  const levels = options.refineLevels ?? TERRAIN_REFINE_LEVELS;
  const maxError = options.maxError ?? TERRAIN_MAX_ERROR_M;
  const exaggeration = options.verticalExaggeration ?? 1;
  const fallback = options.noDataElevation ?? TERRAIN_NO_DATA_ELEVATION;
  const area = options.bounds ?? heightmap.bounds;

  assertPositive('Pas du maillage', step);
  assertPositive('Exagération verticale', exaggeration);
  if (!Number.isInteger(levels) || levels < 0 || levels > RTIN_MAX_LEVELS) {
    throw new RangeError(`Niveaux d'affinage invalides : ${levels} (de 0 à ${RTIN_MAX_LEVELS}).`);
  }
  if (!Number.isFinite(fallback)) {
    throw new RangeError(`Altitude par défaut invalide : ${fallback}.`);
  }
  const water = (options.water ?? []).filter((w) => Number.isFinite(w.level));
  const waterDepth = options.waterDepth ?? TERRAIN_WATER_DEPTH_M;
  const refineAlongWater = options.refineAlongWater ?? true;
  if (!(waterDepth >= 0) || !Number.isFinite(waterDepth)) {
    throw new RangeError(`Profondeur sous l'eau invalide : ${waterDepth}.`);
  }
  const width = area.maxX - area.minX;
  const height = area.maxY - area.minY;
  assertPositive('Largeur du terrain', width);
  assertPositive('Hauteur du terrain', height);

  const relief = withoutNoData(heightmap, fallback);

  // Grille fine : cellules de base d'environ `step` m, de `2^levels` pas fins chacune.
  const size = 1 << levels;
  const columns = Math.max(1, Math.round(width / step)) * size + 1;
  const rows = Math.max(1, Math.round(height / step)) * size + 1;
  const xs = new Float64Array(columns);
  const ys = new Float64Array(rows);
  for (let c = 0; c < columns; c++) xs[c] = c === columns - 1 ? area.maxX : area.minX + (c * width) / (columns - 1);
  for (let r = 0; r < rows; r++) ys[r] = r === rows - 1 ? area.minY : area.maxY - (r * height) / (rows - 1);

  const heights = new Float32Array(columns * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) heights[r * columns + c] = relief.heightAt(xs[c]!, ys[r]!);
  }
  const grid: FineGrid = { columns, rows, heights };
  let triangles: Uint32Array;
  // Morceaux des triangles découpés le long des contours d'eau : x, y, altitude par sommet.
  let pieces: ArrayLike<number> = [];
  if (water.length === 0) {
    triangles = triangulateGrid(grid, levels, maxError);
  } else {
    // Terrain creusé sous l'eau, maillage affiné et découpé le long des contours (voir `water.ts`).
    const layout = { xs, ys };
    carveInsideNodes(heights, layout, water, waterDepth);
    const carved = carveContourTriangles(
      heights,
      layout,
      triangulateGrid(grid, levels, maxError, refineAlongWater ? contourNodes(layout, water) : undefined),
      water,
      waterDepth,
    );
    triangles = carved.triangles;
    pieces = carved.pieces;
  }

  // Géométrie non indexée : trois sommets propres à chaque triangle, donc une normale par face.
  const positions = new Float32Array(triangles.length * 3 + pieces.length);
  const put = (k: number, x: number, y: number, h: number): void => {
    const p = localToScene({ x, y }, h * exaggeration);
    positions[3 * k] = p.x;
    positions[3 * k + 1] = p.y;
    positions[3 * k + 2] = p.z;
  };
  triangles.forEach((node, k) => {
    const c = node % columns;
    put(k, xs[c]!, ys[(node - c) / columns]!, heights[node]!);
  });
  for (let i = 0; i < pieces.length; i += 3) put(triangles.length + i / 3, pieces[i]!, pieces[i + 1]!, pieces[i + 2]!);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const material = new MeshStandardMaterial({ color: TERRAIN_COLOR, flatShading: true });
  const mesh = new Mesh(geometry, material) as TerrainMesh;
  mesh.name = TERRAIN_NAME;
  mesh.userData = { category: TERRAIN_CATEGORY, source: TERRAIN_SOURCE };
  mesh.receiveShadow = true;
  return mesh;
}
