/**
 * Accumulation de triangles et création des meshes, selon la convention commune à tous
 * les objets 3D de gentown :
 * - `userData.category` : catégorie SVG (`'route' | 'eau' | 'vegetation'` ici, et
 *   `'monument'` pour le Pont-Vieux d'Albi) ;
 * - `userData.source` : source des données (`'osm'` ici, comme `ZoneSource`) ;
 * - matériau `MeshStandardMaterial` avec `flatShading: true` et la couleur de la
 *   catégorie (`GROUND_COLORS`, tirée de la palette centralisée `src/scene/palette.ts`).
 *
 * Les triangles sont stockés sans index (trois sommets chacun) : chaque facette garde
 * sa propre normale, ce qui donne des facettes planes nettes et un export SVG simple.
 */
import { BufferGeometry, Float32BufferAttribute, Mesh, MeshStandardMaterial } from 'three';
import type { ScenePoint } from '../../geo/sceneAxes';
import { PALETTE, PALETTE_KIND_COLORS } from '../palette';
import type { GroundCategory } from './options';

/**
 * Catégories des meshes de ce dossier : celles du sol, plus `monument` pour un pont
 * remarquable (le Pont-Vieux d'Albi, voir `pontVieux.ts`).
 */
export type GroundMeshCategory = GroundCategory | 'monument';

/** Couleurs par défaut par catégorie, tirées de la palette centralisée (`src/scene/palette.ts`). */
export const GROUND_COLORS: Readonly<Record<GroundCategory, number>> = {
  route: PALETTE.route,
  eau: PALETTE.eau,
  vegetation: PALETTE.vegetation,
};

/** Couleur des troncs d'arbres (catégorie « vegetation », sous-type « troncs »), de la palette. */
export const TREE_TRUNK_COLOR: number = PALETTE_KIND_COLORS.troncs!;

/** Source des données des objets de ce dossier (`userData.source`). */
export const GROUND_SOURCE = 'osm';

/** Données portées par chaque mesh du sol. */
export interface GroundMeshUserData {
  readonly category: GroundMeshCategory;
  readonly source: typeof GROUND_SOURCE;
  /** Sous-type construit : « routes », « ponts », « surfaces », « cours-d-eau », « arbres »… */
  readonly kind: string;
  /** Nombre d'objets OSM fusionnés dans ce mesh. */
  readonly featureCount: number;
}

/** Triangles accumulés, en coordonnées de scène. */
export class TriangleBuffer {
  private readonly data: number[] = [];

  get triangleCount(): number {
    return this.data.length / 9;
  }

  /** Positions brutes (x, y, z de chaque sommet). */
  get positions(): readonly number[] {
    return this.data;
  }

  /**
   * Ajoute un triangle dont la normale pointe du côté de `facing` (le sens de parcours
   * est inversé si besoin). Les triangles dégénérés (aire nulle) sont ignorés.
   */
  add(a: ScenePoint, b: ScenePoint, c: ScenePoint, facing: ScenePoint = UP): void {
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const uz = b.z - a.z;
    const vx = c.x - a.x;
    const vy = c.y - a.y;
    const vz = c.z - a.z;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (Math.hypot(nx, ny, nz) < 1e-9) return;
    const [p, q] = nx * facing.x + ny * facing.y + nz * facing.z < 0 ? [c, b] : [b, c];
    this.data.push(a.x, a.y, a.z, p.x, p.y, p.z, q.x, q.y, q.z);
  }

  /** Quadrilatère `a b c d` (dans l'ordre du contour), coupé en deux triangles. */
  addQuad(a: ScenePoint, b: ScenePoint, c: ScenePoint, d: ScenePoint, facing: ScenePoint = UP): void {
    this.add(a, b, c, facing);
    this.add(a, c, d, facing);
  }

  /** Ajoute des positions déjà orientées (trois sommets par triangle). */
  addRaw(positions: ArrayLike<number>): void {
    for (let i = 0; i < positions.length; i++) this.data.push(positions[i]!);
  }

  /** Géométrie non indexée, normales par facette. */
  toGeometry(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.data, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    return geometry;
  }
}

/** Direction « vers le haut » de la scène. */
export const UP: ScenePoint = { x: 0, y: 1, z: 0 };

/** Matériau de la catégorie (couleur de la palette, facettes planes). */
export function groundMaterial(
  category: GroundMeshCategory,
  color: number = category === 'monument' ? PALETTE.monument : GROUND_COLORS[category],
): MeshStandardMaterial {
  return new MeshStandardMaterial({ color, flatShading: true });
}

/**
 * Mesh d'une catégorie à partir des triangles accumulés ; `null` s'il n'y a aucun
 * triangle (rien à afficher).
 */
export function createGroundMesh(
  triangles: TriangleBuffer,
  category: GroundMeshCategory,
  kind: string,
  featureCount: number,
  color?: number,
): Mesh<BufferGeometry, MeshStandardMaterial> | null {
  if (triangles.triangleCount === 0) return null;
  const mesh = new Mesh(triangles.toGeometry(), groundMaterial(category, color));
  mesh.name = `${category}-${kind}`;
  const userData: GroundMeshUserData = { category, source: GROUND_SOURCE, kind, featureCount };
  mesh.userData = { ...userData };
  mesh.receiveShadow = true;
  return mesh;
}
