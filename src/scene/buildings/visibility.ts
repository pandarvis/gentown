/**
 * Masquer une partie des bâtiments d'un mesh sans le reconstruire : les triangles des
 * bâtiments gardés sont rangés en morceaux contigus (`geometry.groups`, matériau en
 * tableau). three.js ne dessine, ne projette dans la carte d'ombres et ne touche au lancer
 * de rayons que ces morceaux ; l'export (`facetSourcesOf`) et les comptes de triangles
 * (`drawnTriangleCount`) aussi. Sert au détail par proximité : un bâtiment détaillé dans une
 * tuile est masqué dans le mesh léger de la ville.
 *
 * Module pur, sans WebGL.
 */
import type { BufferGeometry, Material, Mesh } from 'three';
import type { BuildingMeshUserData } from './buildBuildings';

/** Morceau dessiné d'un mesh : triangles de `start` (inclus) à `start + count` (exclu). */
export interface TriangleRange {
  readonly start: number;
  readonly count: number;
}

type AnyMesh = Mesh<BufferGeometry, Material | Material[]>;

/**
 * Masque les bâtiments pour lesquels `isHidden(id, indice)` est vrai : les autres sont
 * rangés en morceaux contigus dans `geometry.groups`, et le matériau devient un tableau
 * d'un seul matériau (c'est ainsi que three.js dessine par morceaux). Renvoie le nombre de
 * triangles encore dessinés. Rien de masqué : un seul morceau, tout le mesh.
 */
export function setHiddenBuildings(
  mesh: AnyMesh & { userData: BuildingMeshUserData },
  isHidden: (id: string, index: number) => boolean,
): number {
  const { buildingIds, triangleStarts } = mesh.userData;
  if (!Array.isArray(mesh.material)) mesh.material = [mesh.material];
  const geometry = mesh.geometry;
  geometry.clearGroups();
  let visible = 0;
  let runStart = -1;
  const close = (end: number): void => {
    if (runStart >= 0 && end > runStart) {
      geometry.addGroup(runStart * 3, (end - runStart) * 3, 0);
      visible += end - runStart;
    }
    runStart = -1;
  };
  for (let i = 0; i < buildingIds.length; i++) {
    if (isHidden(buildingIds[i]!, i)) close(triangleStarts[i]!);
    else if (runStart < 0) runStart = triangleStarts[i]!;
  }
  close(triangleStarts[buildingIds.length]!);
  return visible;
}

/**
 * Morceaux dessinés d'un mesh (en triangles), ou `null` s'il est dessiné en entier.
 * Comme three.js : avec un matériau en tableau, seuls les morceaux de `geometry.groups`
 * dont le matériau existe et est visible ; sinon tout le mesh.
 */
export function drawnTriangleRanges(mesh: AnyMesh): TriangleRange[] | null {
  const material = mesh.material;
  if (!Array.isArray(material)) return null;
  const geometry = mesh.geometry;
  const index = geometry.getIndex();
  const total = index ? index.count : (geometry.getAttribute('position')?.count ?? 0);
  const ranges: TriangleRange[] = [];
  for (const group of geometry.groups) {
    const m = material[group.materialIndex ?? 0];
    if (!m || !m.visible) continue;
    const start = Math.max(0, group.start);
    const end = Math.min(total, group.start + group.count);
    if (end <= start) continue;
    ranges.push({ start: Math.floor(start / 3), count: Math.floor((end - start) / 3) });
  }
  return ranges;
}

/** Nombre de triangles dessinés d'un mesh (morceaux visibles seulement, voir `drawnTriangleRanges`). */
export function drawnTriangleCount(mesh: AnyMesh): number {
  const ranges = drawnTriangleRanges(mesh);
  if (ranges) return ranges.reduce((sum, r) => sum + r.count, 0);
  const geometry = mesh.geometry;
  const index = geometry.getIndex();
  return Math.floor((index ? index.count : (geometry.getAttribute('position')?.count ?? 0)) / 3);
}
