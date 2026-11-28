/**
 * Version d'export du cadre : la ville telle qu'on la voit, mais avec **tous** les
 * bâtiments vus dans le cadre au niveau de détail complet choisi (`exportFrame.detail`,
 * sinon celui de la ville), quelle que soit leur distance au point visé. Le détail par
 * proximité (`detailTiles.ts`) n'appauvrit donc jamais l'export. Voir « Export » dans
 * `README.md`.
 *
 * La ville affichée n'est jamais modifiée : la version d'export est un groupe à part, fait
 * de meshes « miroirs » (mêmes géométries et matériaux, sans copie) et des bâtiments
 * construits pour l'occasion, à libérer avec `dispose()`.
 *
 * Sans DOM ni WebGL : tourne dans Node (tests).
 */
import { Box3, BufferGeometry, Frustum, Group, Matrix4, Mesh, type Material, type Object3D } from 'three';
import type { Building } from '../../data/buildings';
import { localToScene } from '../../geo/sceneAxes';
import { isBuildingMesh, type BuildingDetail, type BuildingMesh } from '../buildings';
import { drawnTriangleRanges, setHiddenBuildings } from '../buildings/visibility';
import { disposeObject } from '../dispose';
import { cameraFromExportFrame, type ExportFrame } from '../exportFrame';
import { isSceneCategory } from '../palette';
import type { CityUserData } from './buildCity';
import type { CityDetails, DetailUpdateHooks } from './detailTiles';
import type { SceneExtent } from './stats';

/** Nom du groupe de la version d'export. */
export const EXPORT_CITY_NAME = 'ville-export';

/** Ce qu'a demandé la version d'export. */
export interface ExportCityStats {
  /** Niveau de détail des bâtiments exportés. */
  readonly detail: BuildingDetail;
  /** Bâtiments (hors monuments à modèle) dont la boîte touche le volume du cadre. */
  readonly inFrame: number;
  /** Dont déjà affichés au niveau complet (tuile détaillée, ou ville entière à ce niveau). */
  readonly reused: number;
  /** Dont construits pour l'export. */
  readonly built: number;
  /** Durée de la construction (ms). */
  readonly buildMs: number;
}

/** La version d'export du cadre. */
export interface ExportCity {
  /**
   * Ce qu'il faut exporter : la ville elle-même si tous les bâtiments du cadre y sont déjà
   * au niveau complet, sinon le groupe `ville-export`.
   */
  readonly group: Object3D;
  readonly stats: ExportCityStats;
  /** Libère ce qui a été construit pour l'export (jamais la ville affichée). */
  dispose(): void;
}

/** Bâtiments d'une ville (`buildCity`), ou `null` pour un objet qui n'en vient pas. */
export function cityDetailsOf(city: Object3D): CityDetails | null {
  return ((city.userData as Partial<CityUserData> | undefined)?.details as CityDetails | null | undefined) ?? null;
}

/** Marge (m) ajoutée autour de la boîte d'un bâtiment : corniches, balcons, débords. */
const BOX_MARGIN_M = 2;

/**
 * Bâtiments (hors monuments à modèle) dont la boîte englobante touche le volume de vue du
 * cadre : emprise entière d'origine, plus `BOX_MARGIN_M`, sur toute la hauteur de la ville
 * (`extent`). Test large (un bâtiment caché ou juste hors du cadre peut y être), jamais
 * trop étroit : un bâtiment vu dans le cadre y est toujours.
 */
export function buildingsInFrame(details: CityDetails, frame: ExportFrame, extent: SceneExtent | null): Building[] {
  const camera = cameraFromExportFrame(frame);
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const yMin = (extent?.min.y ?? -1e4) - BOX_MARGIN_M;
  const yMax = (extent?.max.y ?? 1e4) + BOX_MARGIN_M;
  const box = new Box3();
  const out: Building[] = [];
  for (const building of details.buildings) {
    if (details.isModel(building.id)) continue;
    const { minX, minY, maxX, maxY } = building.bounds;
    // Repère local (x est, y nord) → scène (x est, z sud).
    const a = localToScene({ x: minX - BOX_MARGIN_M, y: maxY + BOX_MARGIN_M }, yMin);
    const b = localToScene({ x: maxX + BOX_MARGIN_M, y: minY - BOX_MARGIN_M }, yMax);
    box.min.set(a.x, a.y, a.z);
    box.max.set(b.x, b.y, b.z);
    if (frustum.intersectsBox(box)) out.push(building);
  }
  return out;
}

/** Vrai si l'objet et tous ses parents sont visibles. */
function visibleInTree(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** Indices des bâtiments d'un mesh dessinés aujourd'hui (morceaux visibles). */
function drawnBuildings(mesh: BuildingMesh): Uint8Array {
  const { buildingIds, triangleStarts } = mesh.userData;
  const drawn = new Uint8Array(buildingIds.length);
  const ranges = drawnTriangleRanges(mesh as Mesh<BufferGeometry, Material | Material[]>);
  if (!ranges) return drawn.fill(1);
  for (let i = 0; i < buildingIds.length; i++) {
    const start = triangleStarts[i]!;
    if (triangleStarts[i + 1]! <= start) continue;
    drawn[i] = ranges.some((r) => start >= r.start && start < r.start + r.count) ? 1 : 0;
  }
  return drawn;
}

/**
 * Miroir d'un mesh : même géométrie et même matériau (rien n'est copié), à sa place dans
 * la scène. Pour un mesh de bâtiments dont des bâtiments sont reconstruits (`replaced`) :
 * géométrie à part (mêmes attributs) dont les morceaux omettent ces bâtiments.
 */
function mirror(mesh: Mesh, replaced: ReadonlySet<string>): Mesh {
  let geometry = mesh.geometry as BufferGeometry;
  const material = mesh.material;
  const proxy = new Mesh(geometry, material);
  proxy.name = mesh.name;
  proxy.userData = mesh.userData;
  proxy.matrixAutoUpdate = false;
  proxy.matrix.copy(mesh.matrixWorld);
  proxy.matrixWorld.copy(mesh.matrixWorld);
  if (isBuildingMesh(mesh) && replaced.size > 0 && mesh.userData.buildingIds.some((id) => replaced.has(id))) {
    geometry = new BufferGeometry();
    for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) geometry.setAttribute(name, attribute);
    if (mesh.geometry.index) geometry.setIndex(mesh.geometry.index);
    geometry.boundingBox = mesh.geometry.boundingBox;
    geometry.boundingSphere = mesh.geometry.boundingSphere;
    proxy.geometry = geometry;
    proxy.material = Array.isArray(material) ? material : [material];
    const drawn = drawnBuildings(mesh as BuildingMesh);
    setHiddenBuildings(proxy as Mesh<BufferGeometry, Material | Material[]> & { userData: BuildingMesh['userData'] }, (id, i) => !drawn[i] || replaced.has(id));
  }
  return proxy;
}

/** Ce qu'il faut construire pour l'export : niveau, bâtiments du cadre, ceux à reconstruire. */
function exportNeeds(city: Object3D, details: CityDetails, frame: ExportFrame) {
  const detail = frame.detail ?? details.level;
  const extent = (city.userData as Partial<CityUserData>).extent ?? null;
  const inFrame = buildingsInFrame(details, frame, extent);
  const need = inFrame.filter((b) => !(detail === details.level && details.isComplete(b.id)));
  return { detail, inFrame, need };
}

/** Assemble la version d'export : miroirs de la ville, bâtiments reconstruits à la place des leurs. */
function assemble(city: Object3D, need: readonly Building[], built: Group): Group {
  const replaced = new Set(need.map((b) => b.id));
  city.updateMatrixWorld(true);
  const proxies: Mesh[] = [];
  let lastBuilding = -1;
  city.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh || !isSceneCategory(mesh.userData?.category) || !visibleInTree(mesh)) return;
    if (isBuildingMesh(mesh)) lastBuilding = proxies.length;
    proxies.push(mirror(mesh, replaced));
  });
  const group = new Group();
  group.name = EXPORT_CITY_NAME;
  // Même ordre que la ville : les bâtiments reconstruits juste après les autres bâtiments.
  proxies.slice(0, lastBuilding + 1).forEach((p) => group.add(p));
  group.add(built);
  proxies.slice(lastBuilding + 1).forEach((p) => group.add(p));
  group.updateMatrixWorld(true);
  return group;
}

function asIs(city: Object3D, detail: BuildingDetail, inFrame = 0): ExportCity {
  return { group: city, stats: { detail, inFrame, reused: inFrame, built: 0, buildMs: 0 }, dispose: () => {} };
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Version d'export du cadre (voir l'en-tête du module). `city` : le groupe de `buildCity` ;
 * un autre objet est rendu tel quel. Bâtiments construits d'un bloc (sans rendre la main) :
 * `buildExportCityAsync` pour l'interface.
 */
export function buildExportCity(city: Object3D, frame: ExportFrame): ExportCity {
  const details = cityDetailsOf(city);
  if (!details) return asIs(city, frame.detail ?? 'simple');
  const t0 = now();
  const { detail, inFrame, need } = exportNeeds(city, details, frame);
  if (need.length === 0) return asIs(city, detail, inFrame.length);
  const built = details.buildComplete(need, detail);
  return finish(city, detail, inFrame, need, built, now() - t0);
}

/** Comme `buildExportCity`, en tranches (l'interface reste fluide pendant la construction). */
export async function buildExportCityAsync(
  city: Object3D,
  frame: ExportFrame,
  hooks: DetailUpdateHooks & { readonly signal?: AbortSignal } = {},
): Promise<ExportCity> {
  const details = cityDetailsOf(city);
  if (!details) return asIs(city, frame.detail ?? 'simple');
  const t0 = now();
  const { detail, inFrame, need } = exportNeeds(city, details, frame);
  if (need.length === 0) return asIs(city, detail, inFrame.length);
  const built = await details.buildCompleteAsync(need, detail, hooks);
  return finish(city, detail, inFrame, need, built, now() - t0);
}

function finish(city: Object3D, detail: BuildingDetail, inFrame: readonly Building[], need: readonly Building[], built: Group, buildMs: number): ExportCity {
  built.name = 'buildings-export';
  const group = assemble(city, need, built);
  return {
    group,
    stats: { detail, inFrame: inFrame.length, reused: inFrame.length - need.length, built: need.length, buildMs },
    // Seuls les bâtiments construits pour l'export sont libérés : les miroirs partagent la mémoire de la ville.
    dispose: () => {
      disposeObject(built);
      group.clear();
    },
  };
}
