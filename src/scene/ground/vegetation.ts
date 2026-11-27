/**
 * Végétation en 3D low poly.
 *
 * - Surfaces (parcs, bois, pelouses) : simplifiées, triangulées, puis découpées par la
 *   grille de drapage (calée sur les nœuds du relief) et drapées sommet par sommet,
 *   surélevées de `offsets.vegetation`. Sans cette découpe, un grand triangle de parc
 *   traverserait le relief.
 * - Arbres isolés : un cône à six pans (feuillage) sur un tronc à quatre pans, à la
 *   hauteur OSM (`height`) si elle est connue, bornée. Au plus `maxTrees` arbres
 *   (`MAX_TREES` par défaut) : au-delà, un arbre sur n est gardé, régulièrement, pour
 *   garder la répartition.
 *
 * Meshes fusionnés : « surfaces », « arbres » (feuillage) et « troncs », tous de
 * catégorie `vegetation` (les troncs ont leur propre couleur, `PALETTE_KIND_COLORS.troncs`).
 */
import { BufferGeometry, ConeGeometry, CylinderGeometry, Group } from 'three';
import type { OsmTree, OsmVegetation, OsmVegetationArea } from '../../data/osm/types';
import { localToScene } from '../../geo/sceneAxes';
import { createGroundMesh, TREE_TRUNK_COLOR, TriangleBuffer } from './mesh';
import { resolveGroundOptions, type GroundOptions, type GroundRelief } from './options';
import { createGroundSampler, type GroundSampler } from './relief';
import { splitTriangleByGrid, triangulatePolygon } from './shapes';
import { simplifyPolygon } from './simplify';

/** Hauteur d'un arbre sans hauteur OSM (m). */
export const DEFAULT_TREE_HEIGHT = 8;
/** Bornes de la hauteur des arbres (m). */
export const TREE_HEIGHT_RANGE = { min: 3, max: 30 } as const;

/** Proportions d'un arbre, en fraction de sa hauteur totale. */
const TREE_SHAPE = {
  trunkHeight: 0.3,
  trunkRadius: 0.05,
  crownHeight: 0.75,
  crownRadius: 0.28,
  /** Le feuillage descend un peu sur le tronc. */
  crownBase: 0.25,
  /** Le tronc s'enfonce un peu dans le sol (fraction de la hauteur). */
  sink: 0.03,
} as const;

/** Pans du cône de feuillage et du tronc. */
const CROWN_SEGMENTS = 6;
const TRUNK_SEGMENTS = 4;

/** Positions de gabarits non indexés pour un arbre de hauteur 1, base à l'origine. */
function treeTemplates(): { crown: ArrayLike<number>; trunk: ArrayLike<number> } {
  const positions = (g: BufferGeometry, centerY: number): ArrayLike<number> => {
    const flat = g.toNonIndexed();
    flat.translate(0, centerY, 0);
    const array = flat.getAttribute('position').array;
    g.dispose();
    flat.dispose();
    return array;
  };
  const s = TREE_SHAPE;
  return {
    crown: positions(new ConeGeometry(s.crownRadius, s.crownHeight, CROWN_SEGMENTS), s.crownBase + s.crownHeight / 2),
    trunk: positions(
      new CylinderGeometry(s.trunkRadius * 0.8, s.trunkRadius, s.trunkHeight + s.sink, TRUNK_SEGMENTS),
      (s.trunkHeight - s.sink) / 2,
    ),
  };
}

/** Hauteur retenue pour un arbre (m). */
export function treeHeight(tree: OsmTree): number {
  const h = tree.height !== undefined && Number.isFinite(tree.height) && tree.height > 0 ? tree.height : DEFAULT_TREE_HEIGHT;
  return Math.min(Math.max(h, TREE_HEIGHT_RANGE.min), TREE_HEIGHT_RANGE.max);
}

/** Au plus `max` éléments, pris régulièrement dans la liste (ordre conservé). */
export function pickEvenly<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  if (max <= 0) return [];
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(items[Math.floor((i * items.length) / max)]!);
  return out;
}

function addTree(
  tree: OsmTree,
  sampler: GroundSampler,
  templates: ReturnType<typeof treeTemplates>,
  crowns: TriangleBuffer,
  trunks: TriangleBuffer,
): void {
  const h = treeHeight(tree);
  const base = localToScene(tree.position, sampler.groundY(tree.position.x, tree.position.y));
  for (const [template, out] of [
    [templates.crown, crowns],
    [templates.trunk, trunks],
  ] as const) {
    const placed = new Float32Array(template.length);
    for (let i = 0; i < template.length; i += 3) {
      placed[i] = base.x + template[i]! * h;
      placed[i + 1] = base.y + template[i + 1]! * h;
      placed[i + 2] = base.z + template[i + 2]! * h;
    }
    out.addRaw(placed);
  }
}

function addVegetationArea(area: OsmVegetationArea, sampler: GroundSampler, out: TriangleBuffer): boolean {
  const polygon = simplifyPolygon(area.polygon, sampler.options.simplifyTolerance);
  if (!polygon) return false;
  const offset = sampler.options.offsets.vegetation;
  const before = out.triangleCount;
  const at = (p: { x: number; y: number }) => localToScene(p, sampler.groundY(p.x, p.y) + offset);
  for (const triangle of triangulatePolygon(polygon)) {
    for (const [a, b, c] of splitTriangleByGrid(triangle, sampler.grid)) {
      out.add(at(a), at(b), at(c));
    }
  }
  return out.triangleCount > before;
}

/**
 * Construit la végétation : un groupe « vegetation » avec les surfaces drapées et les
 * arbres isolés, catégorie `vegetation`.
 */
export function buildVegetation(
  vegetation: readonly OsmVegetation[],
  relief: GroundRelief | null,
  options: GroundOptions = {},
): Group {
  const resolved = resolveGroundOptions(relief, options);
  const sampler = createGroundSampler(relief, resolved);

  const surfaces = new TriangleBuffer();
  let areaCount = 0;
  const trees: OsmTree[] = [];
  for (const v of vegetation) {
    if (v.shape === 'point') trees.push(v);
    else if (addVegetationArea(v, sampler, surfaces)) areaCount++;
  }

  const kept = pickEvenly(trees, resolved.maxTrees);
  const crowns = new TriangleBuffer();
  const trunks = new TriangleBuffer();
  if (kept.length > 0) {
    const templates = treeTemplates();
    for (const tree of kept) addTree(tree, sampler, templates, crowns, trunks);
  }

  const group = new Group();
  group.name = 'vegetation';
  group.userData = {
    category: 'vegetation',
    source: 'osm',
    surfaces: areaCount,
    trees: kept.length,
    treesSkipped: trees.length - kept.length,
  };
  const treeMeshes = [
    createGroundMesh(crowns, 'vegetation', 'arbres', kept.length),
    createGroundMesh(trunks, 'vegetation', 'troncs', kept.length, TREE_TRUNK_COLOR),
  ];
  for (const mesh of treeMeshes) {
    if (mesh) mesh.castShadow = true;
  }
  for (const mesh of [createGroundMesh(surfaces, 'vegetation', 'surfaces', areaCount), ...treeMeshes]) {
    if (mesh) group.add(mesh);
  }
  return group;
}
