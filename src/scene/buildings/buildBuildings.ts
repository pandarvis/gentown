/**
 * Bâtiments 3D low poly : emprises simplifiées, extrudées de la base (sous le relief)
 * jusqu'à la gouttière, coiffées d'un toit, fusionnées en un mesh par catégorie.
 *
 * Fonction pure : n'utilise pas WebGL, tourne dans Node (tests).
 */
import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
import type { Building, FootprintPolygon } from '../../data/buildings';
import { footprintBounds, signedArea } from '../../data/buildings/geometry';
import type { Heightmap } from '../../data/terrain';
import { localToScene } from '../../geo/sceneAxes';
import type { LocalBBox } from '../../geo/types';
import { clipFootprint } from './clip';
import { buildingGround, type GroundSource } from './ground';
import { DEFAULT_BUILDING_DETAIL, detailBuilders, type BuildingDetail } from './detail';
import { emptyRoofStats, type RoofStats } from './detailedRoof';
import { emptyExtrasStats, type ExtrasStats } from './extras';
import { emptyFacadeStats, type FacadeContext, type FacadeStats } from './facadePlan';
import { simplifyFootprint } from './simplify';
import {
  BUILDING_COLORS,
  BUILDING_SCENE_CATEGORIES,
  BUILDINGS_SOURCE,
  DEFAULT_BASE_DEPTH_M,
  DEFAULT_GROUND_TOLERANCE_M,
  DEFAULT_MIN_AREA_M2,
  DEFAULT_SIMPLIFY_TOLERANCE_M,
  FACET_PARTS,
  SCENE_CATEGORY_OF,
  type BuildBuildingsOptions,
  type BuildingModel,
  type BuildingModelProvider,
  type BuildingSceneCategory,
  type FacetPart,
  type LocalPoint3,
} from './types';

/** Nom de l'attribut de sommet qui donne l'indice du bâtiment dans `userData.buildingIds`. */
export const BUILDING_INDEX_ATTRIBUTE = 'buildingIndex';

/**
 * Nom de l'attribut de sommet qui numérote les facettes planes du mesh (un mur, une
 * partie de toit…) : les triangles d'une même facette partagent ce numéro.
 */
export const FACET_INDEX_ATTRIBUTE = 'facetIndex';

/** `userData` d'un mesh de bâtiments. */
export interface BuildingMeshUserData {
  readonly category: BuildingSceneCategory;
  readonly source: typeof BUILDINGS_SOURCE;
  /** Identifiants IGN (`cleabs`) des bâtiments du mesh, dans l'ordre des triangles. */
  readonly buildingIds: readonly string[];
  /**
   * Triangles de chaque bâtiment : ceux du bâtiment `i` vont de `triangleStarts[i]`
   * (inclus) à `triangleStarts[i + 1]` (exclu). Longueur : `buildingIds.length + 1`.
   */
  readonly triangleStarts: Uint32Array;
  /** Nombre de facettes planes du mesh (valeurs de l'attribut `facetIndex`). */
  readonly facetCount: number;
  /**
   * Bâtiments remplacés par un modèle détaillé (`options.models`) : identifiant IGN → nom
   * du modèle (« Cathédrale Sainte-Cécile d'Albi »). Vide sans modèle.
   */
  readonly modelNames: Readonly<Record<string, string>>;
  /**
   * Sous-partie de chaque facette (indice = `facetIndex`), code de `FACET_PARTS` : 0 aucune,
   * 1 `ouverture` (fond et tableaux des fenêtres et portes du mode Détaillé). Absent quand
   * le mesh n'a aucune sous-partie (mode Simple).
   */
  readonly facetParts?: Uint8Array;
}

export type BuildingMesh = Mesh<BufferGeometry, MeshStandardMaterial> & { userData: BuildingMeshUserData };

/** Comptes de la construction, dans `group.userData.stats`. */
export interface BuildBuildingsStats {
  /** Bâtiments reçus. */
  readonly input: number;
  /** Bâtiments construits. */
  readonly built: number;
  /** Bâtiments ignorés car plus petits que `minArea` (après découpe, le cas échéant). */
  readonly tooSmall: number;
  /** Bâtiments ignorés car leur hauteur n'est pas un nombre positif. */
  readonly invalid: number;
  /** Bâtiments ignorés car entièrement hors de la zone (découpe activée). */
  readonly outside: number;
  /** Bâtiments construits découpés au bord de la zone. */
  readonly clipped: number;
  /** Bâtiments construits avec un modèle détaillé (`options.models`), comptés dans `built`. */
  readonly models: number;
  /**
   * Modèles non construits car leur emprise sort de la zone : leur bâtiment garde
   * l'extrusion découpée (comptée dans `built` et `clipped`).
   */
  readonly modelsAtEdge: number;
  /** Bâtiments non construits car remplacés par le modèle d'un autre (`BuildingModel.absorbs`). */
  readonly absorbed: number;
  /** Bâtiments construits par catégorie de scène. */
  readonly byCategory: Readonly<Record<BuildingSceneCategory, number>>;
  /** Origine de l'altitude du sol des bâtiments construits. */
  readonly groundSources: Readonly<Record<GroundSource, number>>;
  /** Sommets des emprises avant et après simplification (bâtiments construits). */
  readonly footprintVertices: { readonly before: number; readonly after: number };
  /** Triangles de tous les meshes. */
  readonly triangles: number;
  /** Niveau de détail de la construction (`options.detail`). */
  readonly detail: BuildingDetail;
  /**
   * Toits du mode Détaillé (par partie d'emprise construite) : formes, raisons, acrotères
   * repliés en toit plat. `null` en mode Simple ou avec `options.roof`.
   */
  readonly roofs: RoofStats | null;
  /**
   * Façades du mode Détaillé : bâtiments, murs par sorte (façade, courte, mitoyen, coupe),
   * fenêtres, portes, bandes retirées. `null` en mode Simple.
   */
  readonly facades: FacadeStats | null;
  /**
   * Petits volumes du mode Détaillé : cheminées, lucarnes, balcons, devantures et vitrines.
   * `null` en mode Simple ou sans petits volumes (`options.extras`).
   */
  readonly extras: ExtrasStats | null;
}

/** `userData` du groupe renvoyé par `buildBuildings`. */
export interface BuildingsGroupUserData {
  readonly source: typeof BUILDINGS_SOURCE;
  readonly stats: BuildBuildingsStats;
}

/** Tableau de nombres qui grandit à la demande (évite des millions de `push`). */
class Growable<T extends Float32Array | Uint32Array> {
  length = 0;
  constructor(
    private data: T,
    private readonly create: (size: number) => T,
  ) {}

  push3(a: number, b: number, c: number): void {
    this.reserve(3);
    this.data[this.length++] = a;
    this.data[this.length++] = b;
    this.data[this.length++] = c;
  }

  private reserve(extra: number): void {
    if (this.length + extra <= this.data.length) return;
    const next = this.create(Math.max(this.data.length * 2, this.length + extra));
    next.set(this.data);
    this.data = next;
  }

  toArray(): T {
    return this.data.slice(0, this.length) as T;
  }
}

/** Ce qui s'accumule pour un mesh de catégorie. */
class CategoryBuffer {
  readonly positions = new Growable(new Float32Array(3 * 4096), (n) => new Float32Array(n));
  /** Normales, calculées triangle par triangle (comme `computeVertexNormals`, sans repasser sur tout le mesh à la fin). */
  readonly normals = new Growable(new Float32Array(3 * 4096), (n) => new Float32Array(n));
  readonly buildingIndex = new Growable(new Uint32Array(4096), (n) => new Uint32Array(n));
  readonly facetIndex = new Growable(new Uint32Array(4096), (n) => new Uint32Array(n));
  readonly buildingIds: string[] = [];
  readonly modelNames: Record<string, string> = {};
  readonly triangleStarts: number[] = [0];
  /** Facettes qui ont une sous-partie : numéro de facette, code (`FACET_PARTS`), à la suite. */
  readonly parts: number[] = [];
  triangles = 0;
  facets = 0;

  constructor(private readonly altitudeOffset: number) {}

  /** Ajoute un triangle (sommets dans le sens trigonométrique vu de l'extérieur). */
  triangle(a: LocalPoint3, b: LocalPoint3, c: LocalPoint3): void {
    const building = this.buildingIds.length - 1;
    // Passage obligé par `localToScene` : seul endroit qui connaît les axes de la scène.
    const sa = localToScene(a, a.z - this.altitudeOffset);
    const sb = localToScene(b, b.z - this.altitudeOffset);
    const sc = localToScene(c, c.z - this.altitudeOffset);
    this.positions.push3(sa.x, sa.y, sa.z);
    this.positions.push3(sb.x, sb.y, sb.z);
    this.positions.push3(sc.x, sc.y, sc.z);
    // Normale de la face, exactement comme `computeVertexNormals` de three.js sur une géométrie
    // non indexée : (C − B) × (A − B) sur les positions Float32, rangée en Float32, puis normalisée.
    const f = Math.fround;
    const ax = f(sa.x), ay = f(sa.y), az = f(sa.z);
    const bx = f(sb.x), by = f(sb.y), bz = f(sb.z);
    const cbx = f(sc.x) - bx, cby = f(sc.y) - by, cbz = f(sc.z) - bz;
    const abx = ax - bx, aby = ay - by, abz = az - bz;
    const nx = f(cby * abz - cbz * aby);
    const ny = f(cbz * abx - cbx * abz);
    const nz = f(cbx * aby - cby * abx);
    const inv = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
    for (let k = 0; k < 3; k++) this.normals.push3(nx * inv, ny * inv, nz * inv);
    this.buildingIndex.push3(building, building, building);
    this.facetIndex.push3(this.facets, this.facets, this.facets);
    this.triangles++;
  }

  /** Commence un bâtiment ; `modelName` s'il est construit avec un modèle détaillé. */
  startBuilding(id: string, modelName?: string): void {
    this.buildingIds.push(id);
    if (modelName !== undefined) this.modelNames[id] = modelName;
  }

  /** Ajoute les triangles d'une facette plane (avec sa sous-partie éventuelle), puis la clôt. */
  facet(triangles: readonly LocalPoint3[], part?: FacetPart): void {
    if (part) this.parts.push(this.facets, FACET_PARTS.indexOf(part));
    for (let i = 0; i + 2 < triangles.length; i += 3) this.triangle(triangles[i]!, triangles[i + 1]!, triangles[i + 2]!);
    this.endFacet();
  }

  endFacet(): void {
    this.facets++;
  }

  endBuilding(): void {
    this.triangleStarts.push(this.triangles);
  }

  toMesh(category: BuildingSceneCategory): BuildingMesh {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions.toArray(), 3));
    geometry.setAttribute(BUILDING_INDEX_ATTRIBUTE, new BufferAttribute(this.buildingIndex.toArray(), 1));
    geometry.setAttribute(FACET_INDEX_ATTRIBUTE, new BufferAttribute(this.facetIndex.toArray(), 1));
    // Géométrie non indexée : chaque sommet reçoit la normale de sa face (facettes nettes).
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normals.toArray(), 3));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    const material = new MeshStandardMaterial({ color: BUILDING_COLORS[category], flatShading: true });
    material.name = `buildings-${category}`;
    const mesh = new Mesh(geometry, material) as BuildingMesh;
    mesh.name = `buildings-${category}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const userData: BuildingMeshUserData = {
      category,
      source: BUILDINGS_SOURCE,
      buildingIds: this.buildingIds,
      triangleStarts: Uint32Array.from(this.triangleStarts),
      facetCount: this.facets,
      modelNames: this.modelNames,
    };
    if (this.parts.length > 0) {
      const facetParts = new Uint8Array(this.facets);
      for (let i = 0; i < this.parts.length; i += 2) facetParts[this.parts[i]!] = this.parts[i + 1]!;
      (userData as { facetParts?: Uint8Array }).facetParts = facetParts;
    }
    mesh.userData = userData;
    return mesh;
  }
}

/** Vrai si les deux rectangles ont une surface commune (se toucher par un bord ne suffit pas). */
function boundsOverlap(a: LocalBBox, b: LocalBBox): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
}

/** Vrai si le rectangle `a` est entièrement dans `b` (bords compris). */
function boundsInside(a: LocalBBox, b: LocalBBox): boolean {
  return a.minX >= b.minX && a.maxX <= b.maxX && a.minY >= b.minY && a.maxY <= b.maxY;
}

/** Morceaux de découpe : ceux de moins de `minArea` m² disparaissent (seuil de la simplification). */
function dropSmallParts(polygons: readonly FootprintPolygon[], minArea: number): FootprintPolygon[] {
  return polygons.filter(({ outer }) => Math.abs(signedArea(outer)) >= minArea);
}

/**
 * Construit les bâtiments en 3D low poly, posés sur le relief.
 *
 * Pour chaque bâtiment :
 * 1. emprise simplifiée (Douglas-Peucker, `simplifyTolerance`), puis découpée par le
 *    rectangle de la zone (`zoneBounds`, sauf `clipToZone: false`) ; parties et cours de
 *    moins de `minArea` m² retirées ; un bâtiment sans partie restante est ignoré ;
 * 2. sol et base (`buildingGround`) : base sous le point le plus bas du relief sous
 *    l'emprise, gouttière à `sol + building.height` ;
 * 3. un mur (deux triangles, une facette) par côté de chaque anneau, trous compris ;
 * 4. toit par `options.roof`, sinon celui du niveau `options.detail` : plat en Simple
 *    (défaut), à pans ou à acrotère en Détaillé (`detailedRoof.ts`). Pas de face sous la
 *    base (enterrée).
 *
 * Un bâtiment qui a un modèle détaillé (`options.models`, les monuments) est construit
 * avec les facettes du modèle à la place des étapes 1, 3 et 4, posé sur le relief sous
 * l'emprise du modèle, si ce modèle tient entièrement dans la zone ; sinon il garde le
 * traitement ci-dessus (extrusion découpée). Les bâtiments absorbés par un modèle
 * construit ne sont pas construits.
 *
 * Renvoie un groupe `buildings` avec un mesh par catégorie de scène non vide
 * (`buildings-maison`, `buildings-immeuble`, `buildings-monument`). Coordonnées de la
 * scène par `localToScene` ; altitudes réelles moins `altitudeOffset`.
 * `heightmap` peut être nul (relief en échec) : les bâtiments sont alors posés à plat à 0.
 */
export function buildBuildings(
  buildings: readonly Building[],
  heightmap: Heightmap | null,
  options: BuildBuildingsOptions = {},
): Group {
  const builder = createBuildingsBuilder(buildings, heightmap, options);
  for (const building of buildings) builder.add(building);
  return builder.finish();
}

/**
 * Construction pas à pas de `buildBuildings` : `add(building)` construit un bâtiment (dans
 * l'ordre voulu, chacun une fois au plus), `finish()` renvoie le groupe. Permet de découper
 * le travail (rendre la main au navigateur entre deux bâtiments) ; `buildBuildings` en est
 * la boucle complète.
 */
export interface BuildingsBuilder {
  /** Construit un bâtiment (ajouté aux meshes de `finish`). */
  add(building: Building): void;
  /** Nombre de bâtiments reçus par `add`. */
  readonly added: number;
  /** Le groupe `buildings` des bâtiments reçus (même forme que `buildBuildings`). */
  finish(): Group;
}

/**
 * Voir `BuildingsBuilder`. `buildings` : tous les bâtiments que le constructeur peut
 * recevoir (modèles détaillés cherchés parmi eux ; voisins des façades, sauf
 * `options.facadeContext`).
 */
export function createBuildingsBuilder(
  buildings: readonly Building[],
  heightmap: Heightmap | null,
  options: BuildBuildingsOptions = {},
): BuildingsBuilder {
  const simplifyTolerance = options.simplifyTolerance ?? DEFAULT_SIMPLIFY_TOLERANCE_M;
  const minArea = options.minArea ?? DEFAULT_MIN_AREA_M2;
  const groundOptions = {
    baseDepth: options.baseDepth ?? DEFAULT_BASE_DEPTH_M,
    groundTolerance: options.groundTolerance ?? DEFAULT_GROUND_TOLERANCE_M,
  };
  const altitudeOffset = options.altitudeOffset ?? 0;
  const detail = options.detail ?? DEFAULT_BUILDING_DETAIL;
  const roofStats = options.roof || detail === 'simple' ? null : emptyRoofStats();
  const categoryOf = options.categoryOf ?? ((building: Building) => SCENE_CATEGORY_OF[building.category]);
  const zone = options.clipToZone === false ? null : (options.zoneBounds ?? null);
  const facadeStats: FacadeStats | null = detail === 'simple' ? null : emptyFacadeStats();
  const withExtras = detail !== 'simple' && (options.extras ?? options.facades !== false);
  const extrasStats: ExtrasStats | null = withExtras ? emptyExtrasStats() : null;
  // Façades et petits volumes : voisins (murs mitoyens), rues (portes, côté rue), zone (murs coupés), point de vue.
  // Un contexte partagé (`facadeContext`) garde ses index d'une construction à l'autre (tuiles de détail).
  const context: FacadeContext = options.facadeContext ?? {
    buildings,
    streets: options.streets ?? null,
    zone,
    focus: options.facadeFocus ?? null,
  };
  const builders = detailBuilders(detail, {
    roofStats,
    facades: context,
    facadeStats,
    extras: withExtras ? context : null,
    extrasStats,
    roofExtras: !options.roof,
  });
  const roof = options.roof ?? builders.roof;
  const facade = options.facades === false ? null : builders.facade;
  const extras = builders.extras;

  // Modèles détaillés : seuls ceux qui tiennent entièrement dans la zone sont construits
  // (un modèle ne se découpe pas) ; les autres bâtiments gardent l'extrusion découpée.
  const { models, absorbed: absorbedIds, atEdge: modelsAtEdge } = resolveModels(buildings, options.models ?? null, zone);

  const buffers = new Map<BuildingSceneCategory, CategoryBuffer>();
  const bufferOf = (category: BuildingSceneCategory): CategoryBuffer => {
    let buffer = buffers.get(category);
    if (!buffer) {
      buffer = new CategoryBuffer(altitudeOffset);
      buffers.set(category, buffer);
    }
    return buffer;
  };
  const byCategory: Record<BuildingSceneCategory, number> = { maison: 0, immeuble: 0, monument: 0 };
  const groundSources: Record<GroundSource, number> = { ign: 0, relief: 0, defaut: 0 };
  let tooSmall = 0;
  let invalid = 0;
  let outside = 0;
  let clipped = 0;
  let modelsBuilt = 0;
  let absorbed = 0;
  let verticesBefore = 0;
  let verticesAfter = 0;

  let added = 0;
  const add = (building: Building): void => {
    added++;
    if (absorbedIds.has(building.id)) {
      absorbed++;
      return;
    }
    const model = models.get(building.id);
    if (model) {
      // Modèle détaillé : ses facettes remplacent murs et toit, sous l'identifiant du bâtiment.
      const category = model.category ?? categoryOf(building);
      const buffer = bufferOf(category);
      const { ground, base, source } = buildingGround(building, model.footprint, heightmap, groundOptions);
      buffer.startBuilding(building.id, model.name);
      for (const facet of model.build({ building, ground, base })) buffer.facet(facet.triangles);
      buffer.endBuilding();
      byCategory[category]++;
      groundSources[source]++;
      modelsBuilt++;
      return;
    }
    if (!(building.height > 0) || !Number.isFinite(building.height)) {
      invalid++;
      return;
    }
    if (zone && !boundsOverlap(building.bounds, zone)) {
      outside++;
      return;
    }
    let polygons = simplifyFootprint(building.footprint, simplifyTolerance, minArea);
    if (polygons.length === 0) {
      tooSmall++;
      return;
    }
    let cut = false;
    if (zone) {
      // Découpe après simplification : la coupe reste droite, exactement sur le bord.
      const result = clipFootprint(polygons, zone);
      if (result.polygons.length === 0) {
        outside++;
        return;
      }
      if (result.clipped) {
        cut = true;
        polygons = dropSmallParts(result.polygons, minArea);
        if (polygons.length === 0) {
          tooSmall++;
          return;
        }
      }
    }

    const category = categoryOf(building);
    const buffer = bufferOf(category);

    const { ground, base, source } = buildingGround(building, polygons, heightmap, groundOptions);
    const eave = ground + building.height;

    buffer.startBuilding(building.id);
    // Mode Détaillé : chaque mur est construit par la façade (bandes, ouvertures) à la place du mur extrudé.
    let facadePlan = facade ? facade.plan({ building, category, polygons, ground, base, eave }) : null;
    // Petits volumes : ils peuvent modifier le plan des façades (vitrines, portes-fenêtres) avant les murs.
    const extra = extras ? extras.build({ building, category, polygons, ground, base, eave, facade: facadePlan }) : null;
    if (extra) facadePlan = extra.facade;
    polygons.forEach(({ outer, holes }, p) => {
      [outer, ...holes].forEach((ring, r) => {
        verticesAfter += ring.length;
        for (let i = 0; i < ring.length; i++) {
          if (facade && facadePlan) {
            for (const f of facade.wall({ plan: facadePlan, ring: facadePlan.rings[p]![r]!, index: i })) buffer.facet(f.triangles, f.part);
            continue;
          }
          const a = ring[i]!;
          const b = ring[(i + 1) % ring.length]!;
          // Contour trigonométrique, trous horaires : l'extérieur est toujours à droite de a → b.
          const a0 = { x: a.x, y: a.y, z: base };
          const b0 = { x: b.x, y: b.y, z: base };
          const b1 = { x: b.x, y: b.y, z: eave };
          const a1 = { x: a.x, y: a.y, z: eave };
          buffer.triangle(a0, b0, b1);
          buffer.triangle(a0, b1, a1);
          buffer.endFacet();
        }
      });
    });
    for (const facet of roof({ building, polygons, eaveAltitude: eave, baseAltitude: base })) buffer.facet(facet.triangles, facet.part);
    if (extra) for (const facet of extra.facets) buffer.facet(facet.triangles, facet.part);
    buffer.endBuilding();

    for (const { outer, holes } of building.footprint) {
      verticesBefore += outer.length + holes.reduce((sum, hole) => sum + hole.length, 0);
    }
    byCategory[category]++;
    groundSources[source]++;
    if (cut) clipped++;
  };

  const finish = (): Group => {
    const group = new Group();
    group.name = 'buildings';
    let triangles = 0;
    for (const category of BUILDING_SCENE_CATEGORIES) {
      const buffer = buffers.get(category);
      if (!buffer || buffer.triangles === 0) continue;
      triangles += buffer.triangles;
      group.add(buffer.toMesh(category));
    }
    const userData: BuildingsGroupUserData = {
      source: BUILDINGS_SOURCE,
      stats: {
        input: added,
        built: byCategory.maison + byCategory.immeuble + byCategory.monument,
        tooSmall,
        invalid,
        outside,
        clipped,
        models: modelsBuilt,
        modelsAtEdge,
        absorbed,
        byCategory,
        groundSources,
        footprintVertices: { before: verticesBefore, after: verticesAfter },
        triangles,
        detail,
        roofs: roofStats,
        facades: facadeStats,
        extras: extrasStats,
      },
    };
    group.userData = userData;
    return group;
  };

  return {
    add,
    get added() {
      return added;
    },
    finish,
  };
}

/** Modèles détaillés retenus, bâtiments qu'ils absorbent, modèles refusés au bord de la zone. */
export interface ResolvedModels {
  readonly models: ReadonlyMap<string, BuildingModel>;
  /** Bâtiments remplacés par le modèle d'un autre : jamais construits. */
  readonly absorbed: ReadonlySet<string>;
  /** Modèles non construits car leur emprise sort de la zone. */
  readonly atEdge: number;
}

/**
 * Modèles détaillés à construire (`options.models`, appelé une fois avec tous les
 * bâtiments) : seuls ceux qui tiennent entièrement dans la zone (un modèle ne se découpe
 * pas) ; et les bâtiments qu'ils absorbent.
 */
export function resolveModels(
  buildings: readonly Building[],
  provider: BuildingModelProvider | null,
  zone: LocalBBox | null,
): ResolvedModels {
  const models = new Map<string, BuildingModel>();
  let atEdge = 0;
  if (provider) {
    const byId = new Map(buildings.map((b) => [b.id, b]));
    for (const [id, model] of provider(buildings)) {
      const building = byId.get(id);
      if (!building) continue;
      if (zone && !(boundsInside(building.bounds, zone) && boundsInside(footprintBounds(model.footprint), zone))) {
        atEdge++;
        continue;
      }
      models.set(id, model);
    }
  }
  const absorbed = new Set<string>();
  for (const model of models.values()) {
    for (const id of model.absorbs ?? []) if (!models.has(id)) absorbed.add(id);
  }
  return { models, absorbed, atEdge };
}
