/**
 * Ce qu'il faut à la vue piéton pour marcher dans la ville construite
 * (`city.userData.walk`, voir `src/scene/navigation/`) : relief, emprises des bâtiments,
 * surfaces d'eau et tabliers des ponts. Logique pure, sans WebGL.
 */
import type { Object3D } from 'three';
import type { Heightmap } from '../../data/terrain';
import type { ZoneData } from '../../data/zone/types';
import type { BuiltBridge } from '../ground/bridges';
import type { WalkBridge, WalkInputs, WalkWater } from '../navigation/walkSurface';
import type { CityPlan } from './plan';

/** Tabliers des ponts construits, lus dans le groupe « routes » de la couche du sol. */
export function bridgesOf(layers: readonly Object3D[]): WalkBridge[] {
  const out: WalkBridge[] = [];
  for (const layer of layers) {
    const routes = layer.getObjectByName('routes');
    const list = routes?.userData.bridgeList as readonly BuiltBridge[] | undefined;
    for (const bridge of list ?? []) {
      if (!bridge.axis || bridge.axis.length < 2) continue;
      out.push({
        axis: bridge.axis,
        halfWidth: bridge.walkHalfWidth,
        deckEnds: bridge.deckEnds,
        ...(bridge.name === undefined ? {} : { name: bridge.name }),
      });
    }
  }
  return out;
}

/**
 * Entrées du sol de marche d'une ville : `relief` est celui sur lequel tout est posé
 * (réel, ou sol plat), `water` les plans d'eau (ceux qui creusent le terrain), `layers`
 * les couches construites (les ponts sont lus dans celle du sol).
 */
export function cityWalkInputs(
  zoneData: ZoneData,
  plan: CityPlan,
  relief: Heightmap,
  water: readonly WalkWater[],
  layers: readonly Object3D[],
): WalkInputs {
  const buildings = (zoneData.buildings?.buildings ?? []).flatMap((b) => b.footprint);
  const fallback = Number.isFinite(relief.minElevation) ? relief.minElevation : (plan.flatAltitude ?? 0);
  return {
    bounds: plan.bounds,
    relief,
    fallbackAltitude: fallback,
    buildings,
    water,
    bridges: bridgesOf(layers),
  };
}
