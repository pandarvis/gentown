/**
 * Eau en 3D low poly.
 *
 * ## Surfaces (rivière en surface, plans d'eau)
 *
 * Chaque surface est simplifiée, triangulée (trous compris : les îles restent à sec)
 * et posée **à plat**, à une seule altitude, le niveau du plan d'eau :
 *
 * 1. `minimum` : altitude la plus basse du relief sur la surface, lue aux nœuds de la
 *    grille de drapage situés dans la surface et aux sommets de son contour. Dans le
 *    RGE ALTI, les surfaces en eau sont mises à plat : ce minimum est le plan d'eau.
 * 2. Pour ne pas laisser le terrain percer l'eau, le niveau monte jusqu'au point le plus
 *    haut du relief à l'intérieur de la surface (nœuds dont les quatre voisins de grille
 *    sont aussi dans la surface : les berges ne comptent pas), sans dépasser
 *    `minimum + maxWaterRise`.
 * 3. On ajoute la surélévation `offsets.eau`.
 *
 * Au-delà de `maxWaterRise` (un barrage, une chaussée qui fait une chute), le relief
 * peut encore percer : le niveau de chaque surface est publié dans
 * `group.userData.waterLevels` pour que le terrain puisse être abaissé sous l'eau.
 *
 * ## Cours d'eau linéaires
 *
 * Un cours d'eau sans surface (ruisseau, canal tracé en ligne) devient un ruban de sa
 * largeur estimée, drapé sur le relief, horizontal en travers (au plus haut de ses deux
 * bords) pour ne pas être percé. Un cours d'eau dont la majorité des points est déjà
 * dans une surface d'eau (le Tarn : ligne d'axe et surface) n'est pas construit.
 * Les cours d'eau enterrés (`tunnel`) sont ignorés.
 */
import { Group } from 'three';
import { pointInRing } from '../../data/osm/geometry';
import type { LocalPolygon, OsmWater, OsmWaterArea, OsmWaterLine } from '../../data/osm/types';
import { localToScene } from '../../geo/sceneAxes';
import type { LocalPoint } from '../../geo/types';
import { createGroundMesh, TriangleBuffer } from './mesh';
import { MIN_RIBBON_WIDTH, resolveGroundOptions, type GroundOptions, type GroundRelief } from './options';
import { createGroundSampler, gridSamplesInPolygon, type GroundSampler } from './relief';
import { densifyLine, ribbonSections, triangulatePolygon } from './shapes';
import { simplifyLine, simplifyPolygon } from './simplify';

/** Niveau d'une surface d'eau construite. */
export interface WaterLevel {
  readonly osmId: string;
  /** Altitude de scène de la surface (m), surélévation comprise. */
  readonly level: number;
  /** Minimum du relief sur la surface (m, altitude de scène). */
  readonly minimum: number;
}

/**
 * Altitude de scène du plan d'eau d'une surface, sans la surélévation (voir l'en-tête).
 */
export function waterLevelOf(
  polygon: LocalPolygon,
  sampler: GroundSampler,
): { level: number; minimum: number } {
  const samples = gridSamplesInPolygon(polygon, sampler.grid);
  let minimum = Infinity;
  let cover = -Infinity;
  const consider = (x: number, y: number, interior: boolean): void => {
    const raw = sampler.rawHeight(x, y);
    if (!Number.isFinite(raw)) return;
    const h = sampler.groundY(x, y);
    minimum = Math.min(minimum, h);
    if (interior) cover = Math.max(cover, h);
  };
  for (const s of samples) consider(s.x, s.y, s.interior);
  for (const p of polygon.outer) consider(p.x, p.y, false);
  if (!Number.isFinite(minimum)) {
    const flat = sampler.options.fallbackAltitude - sampler.options.baseAltitude;
    return { level: flat, minimum: flat };
  }
  const rise = Number.isFinite(cover) ? Math.min(Math.max(cover - minimum, 0), sampler.options.maxWaterRise) : 0;
  return { level: minimum + rise, minimum };
}

function insidePolygon(p: LocalPoint, polygon: LocalPolygon): boolean {
  return pointInRing(p, polygon.outer) && !polygon.holes.some((h) => pointInRing(p, h));
}

/** Vrai si la majorité des points de la ligne est dans une des surfaces. */
export function lineCoveredByAreas(line: readonly LocalPoint[], areas: readonly LocalPolygon[]): boolean {
  if (areas.length === 0 || line.length === 0) return false;
  const covered = line.filter((p) => areas.some((a) => insidePolygon(p, a))).length;
  return covered * 2 > line.length;
}

function addWaterArea(area: OsmWaterArea, sampler: GroundSampler, out: TriangleBuffer): WaterLevel | null {
  const polygon = simplifyPolygon(area.polygon, sampler.options.simplifyTolerance);
  if (!polygon) return null;
  const { level: base, minimum } = waterLevelOf(polygon, sampler);
  const level = base + sampler.options.offsets.eau;
  const before = out.triangleCount;
  for (const [a, b, c] of triangulatePolygon(polygon)) {
    out.add(localToScene(a, level), localToScene(b, level), localToScene(c, level));
  }
  if (out.triangleCount === before) return null;
  return { osmId: area.osmId, level, minimum };
}

function addWaterLine(line: readonly LocalPoint[], width: number, sampler: GroundSampler, out: TriangleBuffer): void {
  const offset = sampler.options.offsets.eau;
  const sections = ribbonSections(densifyLine(line, sampler.grid.spacing), width / 2);
  const levels = sections.map(
    (s) => Math.max(sampler.groundY(s.left.x, s.left.y), sampler.groundY(s.right.x, s.right.y)) + offset,
  );
  for (let i = 0; i + 1 < sections.length; i++) {
    const s0 = sections[i]!;
    const s1 = sections[i + 1]!;
    out.addQuad(
      localToScene(s0.left, levels[i]!),
      localToScene(s0.right, levels[i]!),
      localToScene(s1.right, levels[i + 1]!),
      localToScene(s1.left, levels[i + 1]!),
    );
  }
}

/**
 * Construit l'eau : un groupe « eau » avec au plus deux meshes fusionnés, « surfaces »
 * (plates) et « cours-d-eau » (rubans), catégorie `eau`.
 */
export function buildWater(
  water: readonly OsmWater[],
  relief: GroundRelief | null,
  options: GroundOptions = {},
): Group {
  const resolved = resolveGroundOptions(relief, options);
  const sampler = createGroundSampler(relief, resolved);

  const areas = water.filter((w): w is OsmWaterArea => w.shape === 'surface');
  const lines = water.filter((w): w is OsmWaterLine => w.shape === 'ligne');

  const surfaces = new TriangleBuffer();
  const waterLevels: WaterLevel[] = [];
  for (const area of areas) {
    const level = addWaterArea(area, sampler, surfaces);
    if (level) waterLevels.push(level);
  }

  const ribbons = new TriangleBuffer();
  const areaPolygons = areas.map((a) => a.polygon);
  let lineCount = 0;
  for (const w of lines) {
    const line = simplifyLine(w.line, resolved.simplifyTolerance);
    if (w.tunnel || line.length < 2 || lineCoveredByAreas(densifyLine(line, resolved.drapeSpacing), areaPolygons)) {
      continue;
    }
    addWaterLine(line, Math.max(w.width, MIN_RIBBON_WIDTH), sampler, ribbons);
    lineCount++;
  }

  const group = new Group();
  group.name = 'eau';
  group.userData = {
    category: 'eau',
    source: 'osm',
    surfaces: waterLevels.length,
    lines: lineCount,
    skipped: water.length - waterLevels.length - lineCount,
    waterLevels,
  };
  for (const mesh of [
    createGroundMesh(surfaces, 'eau', 'surfaces', waterLevels.length),
    createGroundMesh(ribbons, 'eau', 'cours-d-eau', lineCount),
  ]) {
    if (mesh) group.add(mesh);
  }
  return group;
}
