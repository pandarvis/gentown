/**
 * Export de la vue cadrée : facettes visibles, projetées en millimètres sur la pièce
 * (`collectFacets`), parties cachées (`removeHiddenParts`), fichier SVG (`exportSvg`,
 * `buildSvg`, `writeSvg`). Voir `README.md`.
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
export { facetType } from './facetType';
export {
  CLIPPER_SCALE,
  DEFAULT_HIDDEN_PARTS_OPTIONS,
  removeHiddenParts,
  removeHiddenPartsAsync,
  type HiddenPartsAsyncOptions,
  type HiddenPartsOptions,
  type HiddenPartsResult,
  type HiddenPartsStats,
  type MmPoint,
  type VisibleFacet,
  type VisiblePiece,
} from './hidden';
export {
  DEFAULT_STROKE_WIDTH_MM,
  SVG_CATEGORY_ORDER,
  writeSvg,
  writeSvgDocument,
  type SvgDocument,
  type SvgExportMode,
  type SvgMetadata,
  type SvgShape,
  type SvgStyle,
} from './svg';
export {
  buildSvg,
  exportSvg,
  stackedShapes,
  svgFileName,
  visibleShapes,
  type SvgExportAsyncOptions,
  type SvgExportOptions,
  type SvgExportPhase,
  type SvgExportResult,
  type SvgExportStats,
} from './svgExport';
