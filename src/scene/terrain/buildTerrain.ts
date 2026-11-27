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
 * par `verticalExaggeration`.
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
  const triangles = triangulateGrid(grid, levels, maxError);

  // Géométrie non indexée : trois sommets propres à chaque triangle, donc une normale par face.
  const positions = new Float32Array(triangles.length * 3);
  triangles.forEach((node, k) => {
    const c = node % columns;
    const r = (node - c) / columns;
    const p = localToScene({ x: xs[c]!, y: ys[r]! }, heights[node]! * exaggeration);
    positions[3 * k] = p.x;
    positions[3 * k + 1] = p.y;
    positions[3 * k + 2] = p.z;
  });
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
