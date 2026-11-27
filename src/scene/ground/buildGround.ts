/**
 * Routes, eau et végétation d'une zone, réunies dans un seul groupe posé sur le relief.
 */
import { Group } from 'three';
import type { OsmData } from '../../data/osm/types';
import type { GroundOptions, GroundRelief } from './options';
import { buildRoads } from './roads';
import { buildVegetation } from './vegetation';
import { buildWater, waterPlanes } from './water';

/**
 * Construit le sol OSM de la zone : un groupe « sol » contenant les groupes
 * « vegetation », « eau » et « routes » (dans cet ordre, du plus bas au plus haut).
 *
 * `heightmap` : le relief de la zone (`zoneData.terrain`) ; `null` si son chargement a
 * échoué : tout est alors posé à plat, à `fallbackAltitude` (0 par défaut).
 * Les piles des ponts descendent jusqu'au lit des plans d'eau (`waterPlanes`).
 *
 * Fonction pure : n'utilise pas WebGL, utilisable dans Node (tests).
 */
export function buildGround(osmData: OsmData, heightmap: GroundRelief | null, options: GroundOptions = {}): Group {
  const group = new Group();
  group.name = 'sol';
  group.userData = { source: 'osm' };
  group.add(
    buildVegetation(osmData.vegetation, heightmap, options),
    buildWater(osmData.water, heightmap, options),
    buildRoads(osmData.roads, heightmap, options, waterPlanes(osmData.water, heightmap, options)),
  );
  return group;
}
