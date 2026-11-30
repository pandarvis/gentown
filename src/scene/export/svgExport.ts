/**
 * Export SVG de la vue cadrée : facettes de la ville (`collectFacets`), parties cachées
 * retirées (`removeHiddenParts`) ou facettes empilées, fichier (`writeSvg`), nom du fichier.
 * Voir `README.md` (« Export SVG »).
 *
 * Module pur, sans DOM ni WebGL (le téléchargement est dans `src/ui/svgExportSection.ts`).
 */
import { IGN_ATTRIBUTION, OSM_DATA_ATTRIBUTION } from '../../data/zone/attributions';
import type { ExportFrame } from '../exportFrame';
import type { SceneCategory } from '../palette';
import { collectFacetsAsync, type CollectFacetsStats, type ExportFacet, type FacetCity } from './collectFacets';
import { facetType, slug } from './facetType';
import { DEFAULT_HIDDEN_PARTS_OPTIONS, removeHiddenParts, removeHiddenPartsAsync, type HiddenPartsStats, type VisibleFacet } from './hidden';
import { DEFAULT_STROKE_WIDTH_MM, writeSvgDocument, type SvgExportMode, type SvgMetadata, type SvgShape, type SvgWriteResult } from './svg';

/** Réglages de l'export. */
export interface SvgExportOptions {
  /** `visible` (défaut, recommandé) ou `empile`. */
  readonly mode?: SvgExportMode;
  /** Aperçu en couleurs (palette de la vue 3D) ; défaut : non (`fill="none"`). */
  readonly colorPreview?: boolean;
  /** Épaisseur du trait (mm, 0,1 par défaut). */
  readonly strokeWidthMm?: number;
  /** Miettes : morceaux et trous de moins de cette aire supprimés (mm², 0,05 par défaut). */
  readonly minAreaMm2?: number;
  /** Égalité de profondeur entre deux plans (m, 0,001 par défaut). */
  readonly depthToleranceM?: number;
  /** Commune, pour les métadonnées et le nom du fichier. */
  readonly commune?: { readonly nom: string; readonly codeInsee?: string } | null;
  /** Date de l'export (défaut : maintenant). */
  readonly now?: Date;
}

/** Étapes de l'export, pour la progression. */
export type SvgExportPhase = 'facettes' | 'parties-cachees' | 'ecriture';

export interface SvgExportAsyncOptions extends SvgExportOptions {
  readonly signal?: AbortSignal;
  /** Avancement total (0 à 1) et étape en cours. */
  onProgress?(fraction: number, phase: SvgExportPhase): void;
  /** Rend la main (par défaut : une tâche `setTimeout(0)`). */
  pause?(): Promise<void>;
}

/** Comptes, taille et durées d'un export. */
export interface SvgExportStats {
  readonly mode: SvgExportMode;
  /** Facettes du cadre (avant parties cachées). */
  readonly facets: number;
  /** Parties cachées (mode `visible`). */
  readonly hidden?: HiddenPartsStats;
  /** Éléments écrits (`<polygon>`, `<path>`), dont avec trous, et par catégorie. */
  readonly elements: number;
  readonly withHoles: number;
  readonly byCategory: Readonly<Record<SceneCategory, number>>;
  /** Taille du fichier (octets, UTF-8). */
  readonly bytes: number;
  readonly timings: { readonly collectMs: number; readonly hiddenMs: number; readonly writeMs: number; readonly totalMs: number };
  /** Collecte des facettes (seulement par `exportSvg`). */
  readonly collect?: CollectFacetsStats;
}

export interface SvgExportResult {
  readonly svg: string;
  /** `gentown-<commune>-<date>-<format>.svg`. */
  readonly fileName: string;
  readonly stats: SvgExportStats;
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Date locale `AAAA-MM-JJ`. */
function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Nom du fichier : `gentown-albi-2026-11-30-a4-paysage.svg` ; pièce sur mesure :
 * `…-600x400mm.svg` ; sans commune : `gentown-2026-11-30-…`.
 */
export function svgFileName(frame: ExportFrame, commune: { readonly nom: string } | null | undefined, date: Date): string {
  const f = frame.format;
  const format = f.id === 'sur-mesure' ? `${Math.round(f.widthMm)}x${Math.round(f.heightMm)}mm` : f.id;
  const name = commune ? slug(commune.nom) : '';
  return ['gentown', name, localDate(date), format].filter(Boolean).join('-') + '.svg';
}

/** Métadonnées du fichier. */
export function svgMetadata(frame: ExportFrame, options: SvgExportOptions): SvgMetadata {
  const date = options.now ?? new Date();
  const scaleMeaningful = frame.camera.projection === 'orthographique' || frame.view.mode === 'ciel';
  return {
    commune: options.commune?.nom ?? null,
    codeInsee: options.commune?.codeInsee ?? null,
    zone: frame.zone.bbox,
    date: date.toISOString(),
    frameDate: frame.createdAt,
    formatLabel: frame.format.label,
    projection: frame.camera.projection,
    detail: frame.detail ?? null,
    scale: scaleMeaningful && frame.scale.label ? `${frame.scale.label} (1:${frame.scale.ratio})` : null,
    attributions: [
      `Bâtiments et relief : ${IGN_ATTRIBUTION.text} (${IGN_ATTRIBUTION.url})`,
      `Rues, eau, végétation : ${OSM_DATA_ATTRIBUTION.text}, ODbL (${OSM_DATA_ATTRIBUTION.url})`,
    ],
  };
}

function shapeBase(facet: ExportFacet): Omit<SvgShape, 'rings'> {
  return {
    category: facet.category,
    type: facetType(facet),
    ...(facet.buildingId !== undefined ? { id: facet.buildingId } : {}),
    ...(facet.monumentName !== undefined ? { name: facet.monumentName } : {}),
    facet: facet.facet,
    ...(facet.kind !== undefined ? { kind: facet.kind } : {}),
  };
}

/** Formes du mode `visible` : un élément par morceau visible. */
export function visibleShapes(visible: readonly VisibleFacet[]): SvgShape[] {
  const out: SvgShape[] = [];
  for (const v of visible) {
    const base = shapeBase(v.facet);
    for (const piece of v.pieces) out.push({ ...base, rings: [piece.outer, ...piece.holes] });
  }
  return out;
}

/**
 * Formes du mode `empile` : facettes entières (sans les miettes), de l'arrière vers l'avant :
 * profondeur moyenne décroissante, puis profondeur maximale, puis rang (stable).
 */
export function stackedShapes(facets: readonly ExportFacet[], minAreaMm2 = DEFAULT_HIDDEN_PARTS_OPTIONS.minAreaMm2): SvgShape[] {
  return facets
    .filter((f) => f.areaMm2 >= minAreaMm2)
    .sort((a, b) => b.depth.mean - a.depth.mean || b.depth.max - a.depth.max || a.id - b.id)
    .map((f) => ({ ...shapeBase(f), rings: [f.outer, ...f.holes] }));
}

function finish(
  frame: ExportFrame,
  options: SvgExportOptions,
  mode: SvgExportMode,
  shapes: SvgShape[],
  partial: { facets: number; hidden?: HiddenPartsStats; collectMs: number; hiddenMs: number; started: number; collect?: CollectFacetsStats },
): SvgExportResult {
  const t0 = now();
  const written: SvgWriteResult = writeSvgDocument(
    { widthMm: frame.format.widthMm, heightMm: frame.format.heightMm, mode, metadata: svgMetadata(frame, options), shapes },
    { strokeWidthMm: options.strokeWidthMm ?? DEFAULT_STROKE_WIDTH_MM, colorPreview: options.colorPreview === true },
  );
  const writeMs = now() - t0;
  return {
    svg: written.svg,
    fileName: svgFileName(frame, options.commune, options.now ?? new Date()),
    stats: {
      mode,
      facets: partial.facets,
      ...(partial.hidden ? { hidden: partial.hidden } : {}),
      elements: written.elements,
      withHoles: written.withHoles,
      byCategory: written.byCategory,
      bytes: new TextEncoder().encode(written.svg).length,
      timings: { collectMs: partial.collectMs, hiddenMs: partial.hiddenMs, writeMs, totalMs: now() - partial.started },
      ...(partial.collect ? { collect: partial.collect } : {}),
    },
  };
}

/** Le fichier SVG de facettes déjà collectées (calcul d'un seul tenant). */
export function buildSvg(facets: readonly ExportFacet[], frame: ExportFrame, options: SvgExportOptions = {}): SvgExportResult {
  const started = now();
  const mode = options.mode ?? 'visible';
  const minAreaMm2 = options.minAreaMm2 ?? DEFAULT_HIDDEN_PARTS_OPTIONS.minAreaMm2;
  if (mode === 'empile') {
    return finish(frame, options, mode, stackedShapes(facets, minAreaMm2), { facets: facets.length, collectMs: 0, hiddenMs: 0, started });
  }
  const t0 = now();
  const hidden = removeHiddenParts(facets, frame, {
    minAreaMm2,
    ...(options.depthToleranceM !== undefined ? { depthToleranceM: options.depthToleranceM } : {}),
  });
  return finish(frame, options, mode, visibleShapes(hidden.facets), {
    facets: facets.length,
    hidden: hidden.stats,
    collectMs: 0,
    hiddenMs: now() - t0,
    started,
  });
}

/**
 * Export complet de la vue cadrée, par tranches (l'interface reste fluide) : facettes de la
 * ville dans le cadre, parties cachées retirées (mode `visible`) ou facettes triées
 * (`empile`), fichier SVG. Annulable (`signal` : `AbortError`).
 */
export async function exportSvg(city: FacetCity, frame: ExportFrame, options: SvgExportAsyncOptions = {}): Promise<SvgExportResult> {
  const started = now();
  const mode = options.mode ?? 'visible';
  const minAreaMm2 = options.minAreaMm2 ?? DEFAULT_HIDDEN_PARTS_OPTIONS.minAreaMm2;
  const collectShare = mode === 'visible' ? 0.3 : 0.9;
  const progress = (fraction: number, phase: SvgExportPhase): void => options.onProgress?.(Math.min(1, Math.max(0, fraction)), phase);

  progress(0, 'facettes');
  const collected = await collectFacetsAsync(city, frame, {
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.pause ? { pause: options.pause } : {}),
    onProgress: (f) => progress(f * collectShare, 'facettes'),
  });
  const collectMs = now() - started;
  const base = { facets: collected.facets.length, collectMs, started, collect: collected.stats };

  if (mode === 'empile') {
    progress(collectShare, 'ecriture');
    const result = finish(frame, options, mode, stackedShapes(collected.facets, minAreaMm2), { ...base, hiddenMs: 0 });
    progress(1, 'ecriture');
    return result;
  }

  const t0 = now();
  progress(collectShare, 'parties-cachees');
  const hidden = await removeHiddenPartsAsync(collected.facets, frame, {
    minAreaMm2,
    ...(options.depthToleranceM !== undefined ? { depthToleranceM: options.depthToleranceM } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.pause ? { pause: options.pause } : {}),
    onProgress: (f) => progress(collectShare + f * (0.97 - collectShare), 'parties-cachees'),
  });
  const hiddenMs = now() - t0;
  progress(0.97, 'ecriture');
  if (options.pause) await options.pause();
  else await new Promise((resolve) => setTimeout(resolve, 0));
  if (options.signal?.aborted) throw new DOMException('Export SVG annulé.', 'AbortError');
  const result = finish(frame, options, mode, visibleShapes(hidden.facets), { ...base, hidden: hidden.stats, hiddenMs });
  progress(1, 'ecriture');
  return result;
}
