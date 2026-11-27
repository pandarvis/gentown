/**
 * Routes en 3D low poly : rubans de la largeur estimée, drapés sur le relief.
 *
 * - Le tracé est simplifié (`simplifyTolerance`), puis redécoupé tous les
 *   `drapeSpacing` mètres : chaque bord du ruban suit le relief, échantillonné à ses
 *   propres sommets, surélevé de `offsets.route` (anti-scintillement).
 * - Ponts (`bridge`) : voir `bridges.ts`. Tablier fermé, droit en altitude entre les
 *   deux bouts du pont (à l'altitude des routes qui y arrivent), piles jusqu'au fond,
 *   arches pour les ponts en maçonnerie. Le Pont-Vieux d'Albi (`pontVieux.ts`) a son
 *   propre modèle, en catégorie `monument`.
 * - Tunnels : ignorés (souterrains, invisibles en vue de dessus).
 * - Jonctions simples : les rubans se recouvrent aux carrefours, sans raccord exact.
 *
 * Toutes les routes sont fusionnées en un mesh « routes », tous les ponts ordinaires
 * (tablier, piles, arches) en un mesh « ponts » (catégorie `route` pour les deux), le
 * Pont-Vieux en un mesh « pont-vieux » (catégorie `monument`).
 */
import { Group } from 'three';
import type { OsmRoad } from '../../data/osm/types';
import { localToScene } from '../../geo/sceneAxes';
import type { LocalPoint } from '../../geo/types';
import { addBridge, bridgeDesignOf, chainBridges, createBridgeBed, type BuiltBridge } from './bridges';
import { createGroundMesh, TriangleBuffer } from './mesh';
import { MIN_RIBBON_WIDTH, resolveGroundOptions, type GroundOptions, type GroundRelief } from './options';
import { isPontVieux, PONT_VIEUX_ALBI, pontVieuxDesign } from './pontVieux';
import { createGroundSampler, type GroundSampler } from './relief';
import { densifyLine, ribbonSections, type RibbonSection } from './shapes';
import { simplifyLine } from './simplify';
import type { WaterPlane } from './water';

/** Statistiques posées dans `userData` du groupe des routes. */
export interface RoadsStats {
  readonly roads: number;
  /** Chemins OSM de pont construits (Pont-Vieux compris). */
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

/**
 * Construit les routes : un groupe « routes » avec au plus trois meshes fusionnés
 * (« routes » drapées et « ponts », catégorie `route` ; « pont-vieux », catégorie
 * `monument`).
 *
 * `water` : plans d'eau de la zone (`waterPlanes`), pour descendre les piles jusqu'au
 * lit de la rivière ; sans eux, les piles descendent jusqu'au relief.
 * `userData.bridgeList` : un résumé par pont construit (`BuiltBridge`).
 */
export function buildRoads(
  roads: readonly OsmRoad[],
  relief: GroundRelief | null,
  options: GroundOptions = {},
  water: readonly WaterPlane[] = [],
): Group {
  const resolved = resolveGroundOptions(relief, options);
  const sampler = createGroundSampler(relief, resolved);
  const offset = resolved.offsets.route;

  const draped = new TriangleBuffer();
  const bridges = new TriangleBuffer();
  const monument = new TriangleBuffer();
  const bridgeItems: { road: OsmRoad; line: LocalPoint[]; width: number }[] = [];
  let roadCount = 0;
  let skipped = 0;

  for (const road of roads) {
    const line = simplifyLine(road.line, resolved.simplifyTolerance);
    if (road.tunnel || line.length < 2) {
      skipped++;
      continue;
    }
    const width = Math.max(road.width, MIN_RIBBON_WIDTH);
    if (road.bridge) {
      bridgeItems.push({ road, line, width });
    } else {
      addDrapedRibbon(line, width, sampler, offset, draped);
      roadCount++;
    }
  }

  const bed = createBridgeBed(sampler, water);
  const bridgeList: BuiltBridge[] = [];
  let ordinary = 0;
  let pontVieux = 0;
  for (const chain of chainBridges(bridgeItems)) {
    const famous = chain.pieces.some((p) => isPontVieux(p.road, options.geoFrame));
    const design = famous ? pontVieuxDesign(chain) : bridgeDesignOf(chain, resolved.bridgeThickness);
    const built = addBridge(chain, design, sampler, bed, offset, famous ? monument : bridges);
    bridgeList.push(famous ? { ...built, monument: PONT_VIEUX_ALBI.label } : built);
    if (famous) pontVieux += chain.pieces.length;
    else ordinary += chain.pieces.length;
  }

  const group = new Group();
  group.name = 'routes';
  const stats: RoadsStats = { roads: roadCount, bridges: bridgeItems.length, skipped };
  group.userData = { category: 'route', source: 'osm', ...stats, bridgeList };
  for (const mesh of [
    createGroundMesh(draped, 'route', 'routes', roadCount),
    createGroundMesh(bridges, 'route', 'ponts', ordinary),
    createGroundMesh(monument, 'monument', 'pont-vieux', pontVieux),
  ]) {
    if (mesh) group.add(mesh);
  }
  const vieux = group.getObjectByName('monument-pont-vieux');
  if (vieux) {
    Object.assign(vieux.userData, {
      monument: PONT_VIEUX_ALBI.label,
      wikidata: PONT_VIEUX_ALBI.wikidata,
      refMhs: PONT_VIEUX_ALBI.refMhs,
    });
  }
  return group;
}
