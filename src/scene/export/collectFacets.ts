/**
 * `collectFacets(city, exportFrame)` : les facettes de la ville visibles dans le cadre,
 * projetées en millimètres sur la pièce, avec leur catégorie et leur profondeur. Sortie
 * intermédiaire de l'export SVG (parties cachées : `hidden.ts` ; fichier : `svgExport.ts`).
 * Voir `README.md`.
 *
 * Module pur, sans WebGL.
 */
import type { Object3D } from 'three';
import type { ScenePoint } from '../../geo/sceneAxes';
import type { FacetPart } from '../buildings/types';
import { buildExportCity, buildExportCityAsync, type ExportCity, type ExportCityStats } from '../city/exportCity';
import type { ExportFrame } from '../exportFrame';
import { SCENE_CATEGORIES, type SceneCategory } from '../palette';
import { DEFAULT_MERGE_TOLERANCES, mergeMeshFacets, type MergeTolerances, type SceneFacet } from './merge';
import { projectFacet, type PiecePoint } from './project';
import { facetSourcesOf, type FacetSourceMesh } from './sources';
import { ExportView } from './view';

/** Une facette visible, projetée sur la pièce. */
export interface ExportFacet {
  /** Rang dans la liste. */
  readonly id: number;
  /**
   * Numéro du polygone 3D d'origine : une facette coupée par un bord du cadre en
   * plusieurs morceaux donne plusieurs `ExportFacet` de même `facet`.
   */
  readonly facet: number;
  readonly category: SceneCategory;
  /** `userData.source` du mesh : `batiments`, `osm`, `relief`. */
  readonly source: string;
  /** Sous-type du sol OSM (`routes`, `ponts`, `surfaces`, `arbres`, `troncs`…). */
  readonly kind?: string;
  /** Bâtiments et monuments : identifiant IGN (`cleabs`). */
  readonly buildingId?: string;
  /** Monuments à modèle détaillé, Pont-Vieux : nom (« Cathédrale Sainte-Cécile d'Albi »). */
  readonly monumentName?: string;
  /**
   * Bâtiments du mode Détaillé (`FacetPart`) : `cheminee`, `lucarne`, `balcon`, `devanture`
   * pour les petits volumes ; `ouverture` pour le fond et les tableaux d'une fenêtre ou
   * d'une porte (attribut à part : la catégorie reste celle du bâtiment). Absent sinon.
   */
  readonly part?: FacetPart;
  /** Normale unitaire de la facette, dans la scène, tournée vers la caméra. */
  readonly normal: ScenePoint;
  /**
   * Le polygone 3D entier (scène, m), avant découpe : contour dans le sens
   * trigonométrique vu de devant, trous dans le sens horaire.
   */
  readonly polygon3d: { readonly outer: readonly ScenePoint[]; readonly holes: readonly (readonly ScenePoint[])[] };
  /**
   * Contour sur la pièce (mm, origine en haut à gauche, y vers le bas), fermé
   * implicitement (le premier point n'est pas répété) ; sens trigonométrique **tel qu'on
   * le voit** sur la pièce (aire signée négative dans ce repère à y descendant).
   */
  readonly outer: readonly PiecePoint[];
  /** Trous sur la pièce, dans l'autre sens. */
  readonly holes: readonly (readonly PiecePoint[])[];
  /** Profondeur des sommets du morceau (m, le long du regard depuis la caméra). */
  readonly depth: { readonly min: number; readonly max: number; readonly mean: number };
  /** Aire sur la pièce (mm²). */
  readonly areaMm2: number;
  /** Vrai si le morceau a été découpé (bords du cadre, plan proche ou lointain). */
  readonly clipped: boolean;
  /** Triangles de la ville fusionnés dans le polygone 3D. */
  readonly triangles: number;
}

/** Réglages de `collectFacets`. */
export interface CollectFacetsOptions {
  /** Tolérances de la fusion du terrain, des routes, de l'eau et de la végétation. */
  readonly tolerances?: Partial<MergeTolerances>;
  /**
   * Bâtiments du cadre au niveau complet (défaut : oui). Pour une ville de `buildCity`, la
   * collecte lit sa version d'export (`buildExportCity`) : en Détaillé, tous les bâtiments
   * vus dans le cadre ont façades et petits volumes, même ceux que le détail par proximité
   * affiche en version légère. `false` : la ville telle qu'elle est affichée.
   */
  readonly completeBuildings?: boolean;
}

/** Comptes et durées d'une collecte. */
export interface CollectFacetsStats {
  /** Meshes lus. */
  readonly meshes: number;
  /** Triangles de la ville. */
  readonly triangles: number;
  /** Triangles vus : tournés vers la caméra et au moins en partie dans le volume de vue. */
  readonly trianglesInView: number;
  /** Polygones 3D après fusion (avant découpe). */
  readonly mergedFacets: number;
  /** Groupes non fusionnés faute de contour propre (un polygone par triangle). */
  readonly fallbackGroups: number;
  /** Facettes rendues (morceaux après découpe, sans les miettes). */
  readonly facets: number;
  /** Dont découpées par un bord du cadre ou un plan de coupe. */
  readonly clippedFacets: number;
  /** Facettes rendues par catégorie. */
  readonly byCategory: Readonly<Record<SceneCategory, number>>;
  /**
   * Durées (ms) : bâtiments du cadre construits au niveau complet (`prepareMs`), lecture des
   * meshes, fusion, découpe et projection, total.
   */
  readonly timings: {
    readonly prepareMs: number;
    readonly extractMs: number;
    readonly mergeMs: number;
    readonly projectMs: number;
    readonly totalMs: number;
  };
  /** Version d'export de la ville (bâtiments du cadre au niveau complet), si la collecte l'a demandée. */
  readonly exportCity?: ExportCityStats;
}

export interface CollectFacetsResult {
  readonly facets: ExportFacet[];
  readonly stats: CollectFacetsStats;
}

/** La ville (groupe three.js) ou ses meshes déjà lus (`facetSourcesOf`). */
export type FacetCity = Object3D | readonly FacetSourceMesh[];

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Collecte en cours : accumule facettes et comptes. */
class Collector {
  readonly facets: ExportFacet[] = [];
  readonly byCategory = Object.fromEntries(SCENE_CATEGORIES.map((c) => [c, 0])) as Record<SceneCategory, number>;
  readonly view: ExportView;
  readonly tolerances: MergeTolerances;
  triangles = 0;
  trianglesInView = 0;
  mergedFacets = 0;
  /** Numéro du premier polygone du mesh en cours. */
  private base = 0;
  fallbackGroups = 0;
  clippedFacets = 0;
  prepareMs = 0;
  exportCity: ExportCityStats | undefined;
  extractMs = 0;
  mergeMs = 0;
  projectMs = 0;

  constructor(frame: ExportFrame, options: CollectFacetsOptions) {
    this.view = new ExportView(frame);
    this.tolerances = { ...DEFAULT_MERGE_TOLERANCES, ...options.tolerances };
  }

  merge(mesh: FacetSourceMesh): SceneFacet[] {
    const t0 = now();
    const result = mergeMeshFacets(mesh, this.view, this.tolerances);
    this.triangles += result.triangles;
    this.trianglesInView += result.trianglesInView;
    this.fallbackGroups += result.fallbackGroups;
    this.base = this.mergedFacets;
    this.mergedFacets += result.facets.length;
    this.mergeMs += now() - t0;
    return result.facets;
  }

  project(facets: readonly SceneFacet[], from: number, to: number): void {
    const t0 = now();
    for (let i = from; i < to; i++) {
      const f = facets[i]!;
      const facet = this.base + i;
      const mesh = f.mesh;
      const buildingId = f.buildingIndex >= 0 ? mesh.buildingIds?.[f.buildingIndex] : undefined;
      const monumentName = buildingId !== undefined ? mesh.modelNames?.[buildingId] : mesh.monumentName;
      for (const piece of projectFacet(f, this.view)) {
        this.facets.push({
          id: this.facets.length,
          facet,
          category: mesh.category,
          source: mesh.source,
          ...(mesh.kind !== undefined ? { kind: mesh.kind } : {}),
          ...(buildingId !== undefined ? { buildingId } : {}),
          ...(monumentName !== undefined ? { monumentName } : {}),
          ...(f.part !== undefined ? { part: f.part } : {}),
          normal: f.normal,
          polygon3d: { outer: f.outer, holes: f.holes },
          outer: piece.outer,
          holes: piece.holes,
          depth: piece.depth,
          areaMm2: piece.areaMm2,
          clipped: piece.clipped,
          triangles: f.triangles,
        });
        this.byCategory[mesh.category]++;
        if (piece.clipped) this.clippedFacets++;
      }
    }
    this.projectMs += now() - t0;
  }

  result(meshes: number, started: number): CollectFacetsResult {
    return {
      facets: this.facets,
      stats: {
        meshes,
        triangles: this.triangles,
        trianglesInView: this.trianglesInView,
        mergedFacets: this.mergedFacets,
        fallbackGroups: this.fallbackGroups,
        facets: this.facets.length,
        clippedFacets: this.clippedFacets,
        byCategory: { ...this.byCategory },
        timings: { prepareMs: this.prepareMs, extractMs: this.extractMs, mergeMs: this.mergeMs, projectMs: this.projectMs, totalMs: now() - started },
        ...(this.exportCity ? { exportCity: this.exportCity } : {}),
      },
    };
  }
}

function sourcesOf(city: FacetCity, collector: Collector): readonly FacetSourceMesh[] {
  const t0 = now();
  const meshes = Array.isArray(city) ? (city as readonly FacetSourceMesh[]) : facetSourcesOf(city as Object3D);
  collector.extractMs += now() - t0;
  return meshes;
}

/** Vrai si la collecte doit passer par la version d'export de la ville. */
function wantsExportCity(city: FacetCity, options: CollectFacetsOptions): city is Object3D {
  return !Array.isArray(city) && options.completeBuildings !== false;
}

/** Facettes visibles dans le cadre, avec les comptes et les durées. */
export function collectFacetsWithStats(city: FacetCity, frame: ExportFrame, options: CollectFacetsOptions = {}): CollectFacetsResult {
  const started = now();
  const collector = new Collector(frame, options);
  let prepared: ExportCity | null = null;
  if (wantsExportCity(city, options)) {
    const t0 = now();
    prepared = buildExportCity(city, frame);
    collector.prepareMs = now() - t0;
    collector.exportCity = prepared.stats;
  }
  try {
    const meshes = sourcesOf(prepared ? prepared.group : city, collector);
    for (const mesh of meshes) {
      const facets = collector.merge(mesh);
      collector.project(facets, 0, facets.length);
    }
    return collector.result(meshes.length, started);
  } finally {
    prepared?.dispose();
  }
}

/**
 * Facettes de la ville visibles dans le cadre `frame`, projetées en millimètres sur la
 * pièce : un polygone fermé par facette (ou par morceau de facette coupée par le cadre),
 * avec sa catégorie, son origine et sa profondeur. Dans l'ordre des meshes de la ville
 * (relief, bâtiments, sol), non trié par profondeur.
 *
 * Les bâtiments vus dans le cadre sont au niveau de détail complet (`frame.detail`, sinon
 * celui de la ville) : en Détaillé, façades et petits volumes partout dans le cadre, même
 * loin du point visé (`options.completeBuildings`).
 */
export function collectFacets(city: FacetCity, frame: ExportFrame, options: CollectFacetsOptions = {}): ExportFacet[] {
  return collectFacetsWithStats(city, frame, options).facets;
}

/** Réglages de `collectFacetsAsync`. */
export interface CollectFacetsAsyncOptions extends CollectFacetsOptions {
  /** Rend la main (par défaut : une tâche `setTimeout(0)`). */
  pause?(): Promise<void>;
  /** Annule la collecte (la promesse est rompue par une `AbortError`). */
  readonly signal?: AbortSignal;
  /** Avancement, de 0 à 1 (une part par mesh). */
  onProgress?(fraction: number): void;
  /** Facettes projetées entre deux pauses (2 000 par défaut). */
  readonly batchSize?: number;
}

const defaultPause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function abortError(): DOMException {
  return new DOMException('Collecte des facettes annulée.', 'AbortError');
}

/**
 * Comme `collectFacetsWithStats`, par lots : rend la main au navigateur après chaque
 * mesh fusionné et tous les `batchSize` polygones projetés, pour ne pas figer l'interface
 * sur une grande ville.
 */
export async function collectFacetsAsync(
  city: FacetCity,
  frame: ExportFrame,
  options: CollectFacetsAsyncOptions = {},
): Promise<CollectFacetsResult> {
  const pause = options.pause ?? defaultPause;
  const batch = Math.max(1, options.batchSize ?? 2000);
  const started = now();
  const collector = new Collector(frame, options);
  const check = (): void => {
    if (options.signal?.aborted) throw abortError();
  };
  check();
  let prepared: ExportCity | null = null;
  if (wantsExportCity(city, options)) {
    const t0 = now();
    prepared = await buildExportCityAsync(city, frame, { pause, signal: options.signal });
    collector.prepareMs = now() - t0;
    collector.exportCity = prepared.stats;
  }
  try {
    check();
    const meshes = sourcesOf(prepared ? prepared.group : city, collector);
    for (const [index, mesh] of meshes.entries()) {
      await pause();
      check();
      const facets = collector.merge(mesh);
      for (let from = 0; from < facets.length; from += batch) {
        await pause();
        check();
        collector.project(facets, from, Math.min(facets.length, from + batch));
      }
      options.onProgress?.((index + 1) / meshes.length);
    }
    return collector.result(meshes.length, started);
  } finally {
    prepared?.dispose();
  }
}
