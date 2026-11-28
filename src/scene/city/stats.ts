/**
 * Comptes et emprise d'une ville construite, et réglage des ombres de ses meshes.
 * Logique pure, sans WebGL.
 */
import { Box3, type BufferGeometry, type Material, type Mesh, type Object3D } from 'three';
import { drawnTriangleCount } from '../buildings/visibility';
import { isSceneCategory, SCENE_CATEGORIES, type SceneCategory } from '../palette';

/** Triangles par catégorie et au total. */
export interface CityStats {
  /** Triangles de tous les meshes. */
  readonly triangles: number;
  /** Triangles par catégorie (`userData.category`). */
  readonly byCategory: Readonly<Record<SceneCategory, number>>;
  /** Nombre de meshes. */
  readonly meshes: number;
}

/** Boîte englobante dans les axes de la scène (m) : `x` est, `y` altitude, `z` sud. */
export interface SceneExtent {
  readonly min: { readonly x: number; readonly y: number; readonly z: number };
  readonly max: { readonly x: number; readonly y: number; readonly z: number };
}

/** Nombre de triangles d'une géométrie (indexée ou non). */
export function triangleCount(geometry: BufferGeometry): number {
  const index = geometry.getIndex();
  if (index) return Math.floor(index.count / 3);
  const position = geometry.getAttribute('position');
  return position ? Math.floor(position.count / 3) : 0;
}

/**
 * Compte les triangles dessinés de `root`, au total et par catégorie : un mesh dessiné par
 * morceaux (bâtiments masqués, voir `setHiddenBuildings`) ne compte que ses morceaux.
 */
export function cityStats(root: Object3D): CityStats {
  const byCategory = Object.fromEntries(SCENE_CATEGORIES.map((c) => [c, 0])) as Record<SceneCategory, number>;
  let triangles = 0;
  let meshes = 0;
  root.traverse((object) => {
    const geometry = (object as { geometry?: BufferGeometry }).geometry;
    if (!(object as { isMesh?: boolean }).isMesh || !geometry) return;
    const count = drawnTriangleCount(object as Mesh<BufferGeometry, Material | Material[]>);
    meshes++;
    triangles += count;
    const category = object.userData.category;
    if (isSceneCategory(category)) byCategory[category] += count;
  });
  return { triangles, byCategory, meshes };
}

/** Boîte englobante de `root` dans la scène, ou `null` si elle est vide. */
export function sceneExtent(root: Object3D): SceneExtent | null {
  const box = new Box3().setFromObject(root);
  if (box.isEmpty()) return null;
  return {
    min: { x: box.min.x, y: box.min.y, z: box.min.z },
    max: { x: box.max.x, y: box.max.y, z: box.max.z },
  };
}

/** Sous-types du sol qui portent une ombre (volumes au-dessus du sol). */
const SHADOW_CASTING_KINDS: ReadonlySet<string> = new Set(['arbres', 'troncs', 'ponts']);

/** Catégories qui portent une ombre : les bâtiments. */
const SHADOW_CASTING_CATEGORIES: ReadonlySet<string> = new Set(['maison', 'immeuble', 'monument']);

/** Vrai si un mesh de cette `userData` doit porter une ombre (bâtiments, arbres, ponts). */
export function castsShadow(userData: { readonly category?: unknown; readonly kind?: unknown }): boolean {
  return (
    (typeof userData.category === 'string' && SHADOW_CASTING_CATEGORIES.has(userData.category)) ||
    (typeof userData.kind === 'string' && SHADOW_CASTING_KINDS.has(userData.kind))
  );
}

/**
 * Règle les ombres de tous les meshes : tous reçoivent les ombres ; seuls les volumes
 * (bâtiments, arbres, ponts) en portent. Le terrain et les surfaces drapées n'en portent
 * pas : ils sont presque collés au sol et ne feraient que de l'« acné » d'ombre.
 */
export function applyShadowFlags(root: Object3D): void {
  root.traverse((object) => {
    if (!(object as { isMesh?: boolean }).isMesh) return;
    object.receiveShadow = true;
    object.castShadow = castsShadow(object.userData);
  });
}
