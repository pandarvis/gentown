/**
 * Monuments : bâtiments connus remplacés par un modèle low poly détaillé (registre,
 * boîte à outils, pose sur l'emprise réelle). Point d'entrée : `monumentModels`, passé à
 * `buildBuildings` (option `models`) par `buildCity`. Voir `README.md`.
 */
import type { BufferGeometry, Mesh } from 'three';
import type { BuildingMeshUserData } from '../buildings/buildBuildings';
import { buildingIdAtFace, isBuildingMesh } from '../buildings/faces';

export { BERBIE, BERBIE_ALBI, BERBIE_DONJON_ID, BERBIE_ID, BERBIE_TOUR_RIVIERE_ID, buildBerbie } from './albi/berbie';
export {
  buildSaintSalvi,
  SAINT_SALVI,
  SAINT_SALVI_ALBI,
  SAINT_SALVI_ID,
  SAINT_SALVI_NORTH_AISLE_ID,
} from './albi/saintSalvi';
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
  ccw,
  convexFacet,
  gableRoof,
  halfCylinder,
  halfDisk,
  hipRoof,
  mapSolid,
  prism,
  pyramid,
  regularPolygon,
  rotatedBox,
  roundTower,
  shedRoof,
  spire,
  squareTower,
  wallAlong,
  type ModelPoint,
  type Solid,
} from './lowpoly';
export { MAX_GROUND_GAP_M, MIN_VOLUME_HEIGHT_M, modelLevels, type ModelLevels } from './levels';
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
