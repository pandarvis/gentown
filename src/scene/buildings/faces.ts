/**
 * Retrouver un bâtiment à partir d'une face d'un mesh de bâtiments (sélection à la
 * souris, monuments, export SVG), et inversement.
 */
import type { BufferGeometry, Mesh } from 'three';
import { BUILDING_INDEX_ATTRIBUTE, type BuildingMeshUserData } from './buildBuildings';
import { BUILDINGS_SOURCE } from './types';

/** Vrai si l'objet est un mesh produit par `buildBuildings`. */
export function isBuildingMesh(object: unknown): object is Mesh<BufferGeometry> & { userData: BuildingMeshUserData } {
  const mesh = object as Partial<Mesh> | null;
  return (
    typeof mesh === 'object' &&
    mesh !== null &&
    mesh.isMesh === true &&
    mesh.userData?.source === BUILDINGS_SOURCE &&
    Array.isArray(mesh.userData.buildingIds)
  );
}

/**
 * Indice (dans `userData.buildingIds`) du bâtiment d'un triangle, d'après l'attribut de
 * sommet `buildingIndex`. `faceIndex` est celui d'une intersection du `Raycaster`.
 * Renvoie -1 hors du mesh.
 */
export function buildingIndexAtFace(mesh: Mesh<BufferGeometry>, faceIndex: number): number {
  const attribute = mesh.geometry.getAttribute(BUILDING_INDEX_ATTRIBUTE);
  const vertex = faceIndex * 3;
  if (!attribute || !Number.isInteger(faceIndex) || faceIndex < 0 || vertex >= attribute.count) {
    return -1;
  }
  return attribute.getX(vertex);
}

/** Identifiant IGN du bâtiment d'un triangle, ou `undefined` hors du mesh. */
export function buildingIdAtFace(
  mesh: Mesh<BufferGeometry> & { userData: BuildingMeshUserData },
  faceIndex: number,
): string | undefined {
  const index = buildingIndexAtFace(mesh, faceIndex);
  return index >= 0 ? mesh.userData.buildingIds[index] : undefined;
}

/**
 * Nom du modèle détaillé (monument) du bâtiment d'un triangle (« Cathédrale Sainte-Cécile
 * d'Albi »), ou `undefined` si ce bâtiment est extrudé ou hors du mesh.
 */
export function buildingModelNameAtFace(
  mesh: Mesh<BufferGeometry> & { userData: BuildingMeshUserData },
  faceIndex: number,
): string | undefined {
  const id = buildingIdAtFace(mesh, faceIndex);
  return id === undefined ? undefined : mesh.userData.modelNames?.[id];
}

/** Triangles d'un bâtiment dans un mesh (`start` inclus, `count` triangles), ou `null`. */
export function buildingTriangles(
  mesh: { userData: BuildingMeshUserData },
  buildingId: string,
): { start: number; count: number } | null {
  const { buildingIds, triangleStarts } = mesh.userData;
  const index = buildingIds.indexOf(buildingId);
  if (index < 0) return null;
  const start = triangleStarts[index]!;
  return { start, count: triangleStarts[index + 1]! - start };
}
