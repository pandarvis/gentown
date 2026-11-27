/**
 * Bâtiments 3D low poly : emprises simplifiées, extrudées de la base (sous le relief)
 * jusqu'à la gouttière, coiffées d'un toit, fusionnées en un mesh par catégorie.
 *
 * Fonction pure : n'utilise pas WebGL, tourne dans Node (tests).
 */
import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
import type { Building, FootprintPolygon } from '../../data/buildings';
import { signedArea } from '../../data/buildings/geometry';
import type { Heightmap } from '../../data/terrain';
import { localToScene } from '../../geo/sceneAxes';
import type { LocalBBox } from '../../geo/types';
import { clipFootprint } from './clip';
import { buildingGround, type GroundSource } from './ground';
import { flatRoof } from './roof';
import { simplifyFootprint } from './simplify';
import {
  BUILDING_COLORS,
  BUILDING_SCENE_CATEGORIES,
  BUILDINGS_SOURCE,
  DEFAULT_BASE_DEPTH_M,
  DEFAULT_GROUND_TOLERANCE_M,
  DEFAULT_MIN_AREA_M2,
  DEFAULT_SIMPLIFY_TOLERANCE_M,
  SCENE_CATEGORY_OF,
  type BuildBuildingsOptions,
  type BuildingSceneCategory,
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
  /** Bâtiments construits par catégorie de scène. */
  readonly byCategory: Readonly<Record<BuildingSceneCategory, number>>;
  /** Origine de l'altitude du sol des bâtiments construits. */
  readonly groundSources: Readonly<Record<GroundSource, number>>;
  /** Sommets des emprises avant et après simplification (bâtiments construits). */
  readonly footprintVertices: { readonly before: number; readonly after: number };
  /** Triangles de tous les meshes. */
  readonly triangles: number;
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
  readonly buildingIndex = new Growable(new Uint32Array(4096), (n) => new Uint32Array(n));
  readonly facetIndex = new Growable(new Uint32Array(4096), (n) => new Uint32Array(n));
  readonly buildingIds: string[] = [];
  readonly triangleStarts: number[] = [0];
  triangles = 0;
  facets = 0;

  constructor(private readonly altitudeOffset: number) {}

  /** Ajoute un triangle (sommets dans le sens trigonométrique vu de l'extérieur). */
  triangle(a: LocalPoint3, b: LocalPoint3, c: LocalPoint3): void {
    const building = this.buildingIds.length - 1;
    for (const p of [a, b, c]) {
      // Passage obligé par `localToScene` : seul endroit qui connaît les axes de la scène.
      const s = localToScene(p, p.z - this.altitudeOffset);
      this.positions.push3(s.x, s.y, s.z);
    }
    this.buildingIndex.push3(building, building, building);
    this.facetIndex.push3(this.facets, this.facets, this.facets);
    this.triangles++;
  }

  startBuilding(id: string): void {
    this.buildingIds.push(id);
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
    geometry.computeVertexNormals();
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
    };
    mesh.userData = userData;
    return mesh;
  }
}

/** Vrai si les deux rectangles ont une surface commune (se toucher par un bord ne suffit pas). */
function boundsOverlap(a: LocalBBox, b: LocalBBox): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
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
 * 4. toit par `options.roof` (toit plat par défaut). Pas de face sous la base (enterrée).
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
  const simplifyTolerance = options.simplifyTolerance ?? DEFAULT_SIMPLIFY_TOLERANCE_M;
  const minArea = options.minArea ?? DEFAULT_MIN_AREA_M2;
  const groundOptions = {
    baseDepth: options.baseDepth ?? DEFAULT_BASE_DEPTH_M,
    groundTolerance: options.groundTolerance ?? DEFAULT_GROUND_TOLERANCE_M,
  };
  const altitudeOffset = options.altitudeOffset ?? 0;
  const roof = options.roof ?? flatRoof;
  const categoryOf = options.categoryOf ?? ((building: Building) => SCENE_CATEGORY_OF[building.category]);
  const zone = options.clipToZone === false ? null : (options.zoneBounds ?? null);

  const buffers = new Map<BuildingSceneCategory, CategoryBuffer>();
  const byCategory: Record<BuildingSceneCategory, number> = { maison: 0, immeuble: 0, monument: 0 };
  const groundSources: Record<GroundSource, number> = { ign: 0, relief: 0, defaut: 0 };
  let tooSmall = 0;
  let invalid = 0;
  let outside = 0;
  let clipped = 0;
  let verticesBefore = 0;
  let verticesAfter = 0;

  for (const building of buildings) {
    if (!(building.height > 0) || !Number.isFinite(building.height)) {
      invalid++;
      continue;
    }
    if (zone && !boundsOverlap(building.bounds, zone)) {
      outside++;
      continue;
    }
    let polygons = simplifyFootprint(building.footprint, simplifyTolerance, minArea);
    if (polygons.length === 0) {
      tooSmall++;
      continue;
    }
    let cut = false;
    if (zone) {
      // Découpe après simplification : la coupe reste droite, exactement sur le bord.
      const result = clipFootprint(polygons, zone);
      if (result.polygons.length === 0) {
        outside++;
        continue;
      }
      if (result.clipped) {
        cut = true;
        polygons = dropSmallParts(result.polygons, minArea);
        if (polygons.length === 0) {
          tooSmall++;
          continue;
        }
      }
    }

    const category = categoryOf(building);
    let buffer = buffers.get(category);
    if (!buffer) {
      buffer = new CategoryBuffer(altitudeOffset);
      buffers.set(category, buffer);
    }

    const { ground, base, source } = buildingGround(building, polygons, heightmap, groundOptions);
    const eave = ground + building.height;

    buffer.startBuilding(building.id);
    for (const { outer, holes } of polygons) {
      for (const ring of [outer, ...holes]) {
        verticesAfter += ring.length;
        for (let i = 0; i < ring.length; i++) {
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
      }
    }
    for (const facet of roof({ building, polygons, eaveAltitude: eave, baseAltitude: base })) {
      const t = facet.triangles;
      for (let i = 0; i + 2 < t.length; i += 3) buffer.triangle(t[i]!, t[i + 1]!, t[i + 2]!);
      buffer.endFacet();
    }
    buffer.endBuilding();

    for (const { outer, holes } of building.footprint) {
      verticesBefore += outer.length + holes.reduce((sum, hole) => sum + hole.length, 0);
    }
    byCategory[category]++;
    groundSources[source]++;
    if (cut) clipped++;
  }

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
      input: buildings.length,
      built: byCategory.maison + byCategory.immeuble + byCategory.monument,
      tooSmall,
      invalid,
      outside,
      clipped,
      byCategory,
      groundSources,
      footprintVertices: { before: verticesBefore, after: verticesAfter },
      triangles,
    },
  };
  group.userData = userData;
  return group;
}
