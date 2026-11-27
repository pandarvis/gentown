/**
 * Routes en 3D low poly : rubans de la largeur estimée, drapés sur le relief.
 *
 * - Le tracé est simplifié (`simplifyTolerance`), puis redécoupé tous les
 *   `drapeSpacing` mètres : chaque bord du ruban suit le relief, échantillonné à ses
 *   propres sommets, surélevé de `offsets.route` (anti-scintillement).
 * - Ponts (`bridge`) : tablier droit, sans drapage, dont l'altitude varie linéairement
 *   entre celles du relief à ses deux extrémités (les culées) ; il ne plonge donc pas
 *   dans la rivière. Flancs de `bridgeThickness` mètres sous le tablier.
 * - Tunnels : ignorés (souterrains, invisibles en vue de dessus).
 * - Jonctions simples : les rubans se recouvrent aux carrefours, sans raccord exact.
 *
 * Toutes les routes sont fusionnées en un mesh « routes », tous les ponts en un mesh
 * « ponts » (catégorie `route` pour les deux).
 */
import { Group } from 'three';
import type { OsmRoad } from '../../data/osm/types';
import { localToScene, type ScenePoint } from '../../geo/sceneAxes';
import type { LocalPoint } from '../../geo/types';
import { createGroundMesh, TriangleBuffer } from './mesh';
import { MIN_RIBBON_WIDTH, resolveGroundOptions, type GroundOptions, type GroundRelief } from './options';
import { createGroundSampler, type GroundSampler } from './relief';
import { cumulativeLengths, densifyLine, ribbonSections, type RibbonSection } from './shapes';
import { simplifyLine } from './simplify';

/** Statistiques posées dans `userData` du groupe des routes. */
export interface RoadsStats {
  readonly roads: number;
  readonly bridges: number;
  /** Tunnels et tracés trop courts, non construits. */
  readonly skipped: number;
}

/** Ajoute les deux triangles de chaque tronçon entre deux sections. */
function addRibbon(
  sections: readonly RibbonSection[],
  altitudes: readonly { left: number; right: number }[],
  out: TriangleBuffer,
): void {
  for (let i = 0; i + 1 < sections.length; i++) {
    const s0 = sections[i]!;
    const s1 = sections[i + 1]!;
    out.addQuad(
      localToScene(s0.left, altitudes[i]!.left),
      localToScene(s0.right, altitudes[i]!.right),
      localToScene(s1.right, altitudes[i + 1]!.right),
      localToScene(s1.left, altitudes[i + 1]!.left),
    );
  }
}

/** Direction de scène d'une normale locale (horizontale). */
function sceneDirection(n: LocalPoint, sign: 1 | -1): ScenePoint {
  const p = localToScene({ x: n.x * sign, y: n.y * sign });
  return { x: p.x, y: 0, z: p.z };
}

/** Ruban drapé : chaque sommet est posé sur le relief, plus la surélévation. */
export function addDrapedRibbon(
  line: readonly LocalPoint[],
  width: number,
  sampler: GroundSampler,
  offset: number,
  out: TriangleBuffer,
): void {
  const dense = densifyLine(line, sampler.grid.spacing);
  const sections = ribbonSections(dense, width / 2);
  const altitudes = sections.map((s) => ({
    left: sampler.groundY(s.left.x, s.left.y) + offset,
    right: sampler.groundY(s.right.x, s.right.y) + offset,
  }));
  addRibbon(sections, altitudes, out);
}

/** Tablier de pont : altitude linéaire entre les deux extrémités, flancs dessous. */
export function addBridgeDeck(
  line: readonly LocalPoint[],
  width: number,
  sampler: GroundSampler,
  offset: number,
  thickness: number,
  out: TriangleBuffer,
): void {
  const first = line[0]!;
  const last = line[line.length - 1]!;
  const start = sampler.groundY(first.x, first.y) + offset;
  const end = sampler.groundY(last.x, last.y) + offset;
  const lengths = cumulativeLengths(line);
  const total = lengths[lengths.length - 1]!;
  const deck = lengths.map((d) => (total > 0 ? start + ((end - start) * d) / total : start));

  const sections = ribbonSections(line, width / 2);
  addRibbon(
    sections,
    deck.map((h) => ({ left: h, right: h })),
    out,
  );

  if (thickness <= 0) return;
  for (let i = 0; i + 1 < sections.length; i++) {
    const s0 = sections[i]!;
    const s1 = sections[i + 1]!;
    const h0 = deck[i]!;
    const h1 = deck[i + 1]!;
    for (const side of ['left', 'right'] as const) {
      const facing = sceneDirection(s0.normal, side === 'left' ? 1 : -1);
      out.addQuad(
        localToScene(s0[side], h0),
        localToScene(s1[side], h1),
        localToScene(s1[side], h1 - thickness),
        localToScene(s0[side], h0 - thickness),
        facing,
      );
    }
  }
}

/**
 * Construit les routes : un groupe « routes » avec au plus deux meshes fusionnés
 * (« routes » drapées et « ponts »), catégorie `route`.
 */
export function buildRoads(
  roads: readonly OsmRoad[],
  relief: GroundRelief | null,
  options: GroundOptions = {},
): Group {
  const resolved = resolveGroundOptions(relief, options);
  const sampler = createGroundSampler(relief, resolved);
  const offset = resolved.offsets.route;

  const draped = new TriangleBuffer();
  const bridges = new TriangleBuffer();
  let roadCount = 0;
  let bridgeCount = 0;
  let skipped = 0;

  for (const road of roads) {
    const line = simplifyLine(road.line, resolved.simplifyTolerance);
    if (road.tunnel || line.length < 2) {
      skipped++;
      continue;
    }
    const width = Math.max(road.width, MIN_RIBBON_WIDTH);
    if (road.bridge) {
      addBridgeDeck(line, width, sampler, offset, resolved.bridgeThickness, bridges);
      bridgeCount++;
    } else {
      addDrapedRibbon(line, width, sampler, offset, draped);
      roadCount++;
    }
  }

  const group = new Group();
  group.name = 'routes';
  const stats: RoadsStats = { roads: roadCount, bridges: bridgeCount, skipped };
  group.userData = { category: 'route', source: 'osm', ...stats };
  for (const mesh of [
    createGroundMesh(draped, 'route', 'routes', roadCount),
    createGroundMesh(bridges, 'route', 'ponts', bridgeCount),
  ]) {
    if (mesh) group.add(mesh);
  }
  return group;
}
