/**
 * Les meshes de la ville, réduits à des données simples (positions dans la scène,
 * attributs des facettes, catégorie) : ce que l'export lit, sans instance three.js.
 * Les tableaux sont des copies indépendantes de la ville (transférables à un Worker).
 *
 * Module pur, sans WebGL.
 */
import { Matrix4, Vector3, type BufferGeometry, type Mesh, type Object3D } from 'three';
import { BUILDING_INDEX_ATTRIBUTE, drawnTriangleRanges, FACET_INDEX_ATTRIBUTE, type TriangleRange } from '../buildings';
import { PONT_VIEUX_ALBI } from '../ground/pontVieux';
import { isSceneCategory, type SceneCategory } from '../palette';

/** Un mesh de la ville, prêt pour l'export. */
export interface FacetSourceMesh {
  /** Nom de l'objet three.js (« buildings-maison », « route-routes »…). */
  readonly name: string;
  readonly category: SceneCategory;
  /** `userData.source` : `batiments`, `osm`, `relief`… */
  readonly source: string;
  /** `userData.kind` (sol OSM : « routes », « surfaces », « arbres »…). */
  readonly kind?: string;
  /**
   * Positions dans la scène (m), déjà passées par la matrice du mesh : trois nombres par
   * sommet, trois sommets par triangle (géométrie non indexée).
   */
  readonly positions: Float32Array | Float64Array;
  /** Bâtiments : numéro de facette plane par sommet (`facetIndex`). */
  readonly facetIndex?: Uint32Array;
  /** Bâtiments : indice du bâtiment dans `buildingIds`, par sommet (`buildingIndex`). */
  readonly buildingIndex?: Uint32Array;
  /** Bâtiments : identifiants IGN (`cleabs`). */
  readonly buildingIds?: readonly string[];
  /** Bâtiments : identifiant IGN → nom du monument (modèle détaillé). */
  readonly modelNames?: Readonly<Record<string, string>>;
  /**
   * Bâtiments : sous-partie de chaque facette (indice = `facetIndex`, code de
   * `FACET_PARTS` : 1 `ouverture`, 2 `cheminee`, 3 `lucarne`, 4 `balcon`, 5 `devanture`), si le
   * mesh en a (mode Détaillé).
   */
  readonly facetParts?: Uint8Array;
  /** Nom de monument porté par tout le mesh (le Pont-Vieux d'Albi). */
  readonly monumentName?: string;
}

/** Vrai si l'objet et tous ses parents sont visibles. */
function visibleInTree(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

function uintAttribute(geometry: BufferGeometry, name: string): Uint32Array | undefined {
  const attribute = geometry.getAttribute(name);
  if (!attribute) return undefined;
  const out = new Uint32Array(attribute.count);
  for (let i = 0; i < attribute.count; i++) out[i] = attribute.getX(i);
  return out;
}

/** Positions de la scène d'un mesh (copie ; matrice appliquée si elle n'est pas l'identité). */
function worldPositions(mesh: Mesh, geometry: BufferGeometry): Float32Array | Float64Array {
  const attribute = geometry.getAttribute('position');
  const identity = mesh.matrixWorld.equals(IDENTITY);
  if (identity && attribute.array instanceof Float32Array && attribute.itemSize === 3 && !('isInterleavedBufferAttribute' in attribute)) {
    return attribute.array.slice(0, attribute.count * 3);
  }
  const out = new Float64Array(attribute.count * 3);
  const v = new Vector3();
  for (let i = 0; i < attribute.count; i++) {
    v.fromBufferAttribute(attribute, i);
    if (!identity) v.applyMatrix4(mesh.matrixWorld);
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  }
  return out;
}

const IDENTITY = new Matrix4();

/** Garde, d'un tableau par sommet (`perVertex` nombres par sommet), les triangles des morceaux `ranges`. */
function pickTriangles<T extends Float32Array | Float64Array | Uint32Array>(array: T, perVertex: number, ranges: readonly TriangleRange[]): T {
  const per = perVertex * 3;
  const out = new (array.constructor as { new (n: number): T })(ranges.reduce((sum, r) => sum + r.count, 0) * per);
  let at = 0;
  for (const r of ranges) {
    out.set(array.subarray(r.start * per, (r.start + r.count) * per), at);
    at += r.count * per;
  }
  return out;
}

/**
 * Meshes visibles de la ville qui portent une catégorie de l'export (`userData.category`),
 * dans l'ordre du graphe de scène. Comme à l'écran, un mesh dessiné par morceaux
 * (`geometry.groups` et matériau en tableau : bâtiments masqués du détail par proximité)
 * ne donne que les triangles de ses morceaux visibles.
 */
export function facetSourcesOf(city: Object3D): FacetSourceMesh[] {
  city.updateMatrixWorld(true);
  const out: FacetSourceMesh[] = [];
  city.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh || !isSceneCategory(mesh.userData?.category) || !visibleInTree(mesh)) return;
    const source = mesh.geometry as BufferGeometry | undefined;
    if (!source?.getAttribute('position')) return;
    const geometry = source.index ? source.toNonIndexed() : source;
    const userData = mesh.userData as Record<string, unknown>;
    const kind = typeof userData.kind === 'string' ? userData.kind : undefined;
    const buildingIds = Array.isArray(userData.buildingIds) ? (userData.buildingIds as string[]) : undefined;
    const ranges = drawnTriangleRanges(mesh);
    const pick = <T extends Float32Array | Float64Array | Uint32Array>(array: T, perVertex: number): T =>
      ranges ? pickTriangles(array, perVertex, ranges) : array;
    const ints = (name: string): Uint32Array | undefined => {
      const values = uintAttribute(geometry, name);
      return values ? pick(values, 1) : undefined;
    };
    out.push({
      name: mesh.name,
      category: userData.category as SceneCategory,
      source: typeof userData.source === 'string' ? userData.source : '',
      ...(kind !== undefined ? { kind } : {}),
      positions: pick(worldPositions(mesh, geometry), 3),
      ...(buildingIds
        ? {
            facetIndex: ints(FACET_INDEX_ATTRIBUTE),
            buildingIndex: ints(BUILDING_INDEX_ATTRIBUTE),
            buildingIds,
            modelNames: (userData.modelNames as Record<string, string> | undefined) ?? {},
            ...(userData.facetParts instanceof Uint8Array ? { facetParts: userData.facetParts.slice() } : {}),
          }
        : {}),
      ...(kind === 'pont-vieux' ? { monumentName: PONT_VIEUX_ALBI.label } : {}),
    });
    if (geometry !== source) geometry.dispose();
  });
  return out;
}
