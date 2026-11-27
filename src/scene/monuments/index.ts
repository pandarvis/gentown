/**
 * Monuments : bâtiments connus remplacés par un modèle low poly détaillé (registre,
 * boîte à outils, pose sur l'emprise réelle). Point d'entrée : `monumentModels`, passé à
 * `buildBuildings` (option `models`) par `buildCity`. Voir `README.md`.
 */
import type { BufferGeometry, Mesh } from 'three';
import type { BuildingMeshUserData } from '../buildings/buildBuildings';
import { buildingIdAtFace, isBuildingMesh } from '../buildings/faces';

export {
  SAINTE_CECILE,
  SAINTE_CECILE_ALBI,
  SAINTE_CECILE_BALDAQUIN_ID,
  SAINTE_CECILE_ID,
  buildSainteCecile,
} from './albi/sainteCecile';
export { facetPlanarityError, isClosed, openEdges, signedVolume } from './checks';
export { findMonumentBuilding, type MonumentMatch, type MonumentMatchMethod } from './identify';
export {
  box,
  BUTTRESS_EMBED_M,
  buttress,
  buttressRow,
  capFacet,
  convexFacet,
  gableRoof,
  halfCylinder,
  halfDisk,
  mapSolid,
  prism,
  pyramid,
  regularPolygon,
  roundTower,
  spire,
  squareTower,
  type ModelPoint,
  type Solid,
} from './lowpoly';
export { monumentModels, placeMonument, type MonumentOptions, type PlacedMonument } from './monumentModels';
export {
  alignedBox,
  angleGap,
  bearingToAngle,
  convexHull,
  dominantWallAngle,
  footprintBox,
  modelToLocal,
  orientedBox,
  placementOn,
  type OrientedBox,
  type Placement,
} from './place';
export { MONUMENTS } from './registry';
export type { MonumentBuildContext, MonumentDefinition, MonumentIdentification } from './types';

/** Monument d'un triangle d'un mesh de bâtiments : identifiant IGN et nom, ou `null`. */
export function monumentAtFace(
  mesh: Mesh<BufferGeometry> & { userData: BuildingMeshUserData },
  faceIndex: number,
): { readonly id: string; readonly name: string } | null {
  if (!isBuildingMesh(mesh)) return null;
  const id = buildingIdAtFace(mesh, faceIndex);
  const name = id === undefined ? undefined : mesh.userData.modelNames?.[id];
  return id !== undefined && name !== undefined ? { id, name } : null;
}
