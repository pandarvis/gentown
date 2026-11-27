/**
 * Export de la vue cadrée : facettes visibles, projetées en millimètres sur la pièce.
 * Point d'entrée : `collectFacets`. Voir `README.md`.
 */
export {
  collectFacets,
  collectFacetsAsync,
  collectFacetsWithStats,
  type CollectFacetsAsyncOptions,
  type CollectFacetsOptions,
  type CollectFacetsResult,
  type CollectFacetsStats,
  type ExportFacet,
  type FacetCity,
} from './collectFacets';
export { DEFAULT_MERGE_TOLERANCES, mergeMeshFacets, visibleTriangles, type MergeResult, type MergeTolerances, type SceneFacet } from './merge';
export { projectFacet, type PiecePoint, type ProjectedPiece } from './project';
export { boundaryRings, insideRing, ringArea, simplifyRing, type Point2 } from './rings';
export { facetSourcesOf, type FacetSourceMesh } from './sources';
export { ExportView, type ViewPoint } from './view';
