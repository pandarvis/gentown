/**
 * Reconnaître le bâtiment BD TOPO d'un monument du registre.
 *
 * Module pur : ni DOM ni WebGL.
 */
import { normalizeLabel } from '../../data/buildings/category';
import type { Building } from '../../data/buildings';
import type { LocalFrame } from '../../geo/localFrame';
import type { MonumentDefinition } from './types';

/** Comment le bâtiment a été reconnu. */
export type MonumentMatchMethod = 'identifiant' | 'position';

export interface MonumentMatch {
  readonly building: Building;
  readonly method: MonumentMatchMethod;
}

function centerOf(building: Building): { x: number; y: number } {
  const { minX, minY, maxX, maxY } = building.bounds;
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

/**
 * Bâtiment du monument parmi `buildings`, ou `null` (voir `MonumentIdentification`).
 * `frame` (repère local de la zone) sert au repli par position ; sans lui, seuls les
 * identifiants comptent. Les bâtiments de `taken` (déjà pris par un autre monument) sont
 * ignorés.
 */
export function findMonumentBuilding(
  definition: MonumentDefinition,
  buildings: readonly Building[],
  frame: LocalFrame | null,
  taken: ReadonlySet<string> = new Set(),
): MonumentMatch | null {
  const { ids = [], near, natures, minArea } = definition.identify;
  const available = buildings.filter((b) => !taken.has(b.id));

  for (const id of ids) {
    const building = available.find((b) => b.id === id);
    if (building) return { building, method: 'identifiant' };
  }

  if (!near || !frame || (natures === undefined && minArea === undefined)) return null;
  const point = frame.fromLonLat(near);
  const accepted = natures ? new Set(natures.map(normalizeLabel)) : null;
  let best: Building | null = null;
  let bestDistance = Infinity;
  for (const building of available) {
    const c = centerOf(building);
    const distance = Math.hypot(c.x - point.x, c.y - point.y);
    if (distance > near.radius || distance >= bestDistance) continue;
    if (accepted && !(building.nature !== null && accepted.has(normalizeLabel(building.nature)))) continue;
    if (minArea !== undefined && !(building.area >= minArea)) continue;
    best = building;
    bestDistance = distance;
  }
  return best ? { building: best, method: 'position' } : null;
}
