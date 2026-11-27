/**
 * Petit monde de test pour la vue piéton : un sol à 100 m, une rivière (y de 40 à 80 m,
 * lit à 95 m, eau à 98 m) franchie par un pont nord-sud en x = 0, un bâtiment carré de
 * 10 m centré en (20, 0), un viaduc haut (tablier à 110 m) au-dessus de la terre ferme.
 */
import type { LocalPoint } from '../../geo/types';
import type { WalkBridge, WalkInputs } from './walkSurface';

export const GROUND = 100;
export const RIVER_BED = 95;
export const WATER_LEVEL = 98;
export const DECK = 100.3;
export const VIADUCT_DECK = 110;

export function rect(minX: number, minY: number, maxX: number, maxY: number): LocalPoint[] {
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

/** Relief : 100 m partout, 95 m dans le lit de la rivière. */
export const relief = {
  heightAt: (_x: number, y: number): number => (y > 40 && y < 80 ? RIVER_BED : GROUND),
};

export const bridge: WalkBridge = {
  axis: [
    { x: 0, y: 30 },
    { x: 0, y: 90 },
  ],
  halfWidth: 3,
  deckEnds: [DECK, DECK],
  name: 'Pont de test',
};

/** Viaduc est-ouest, à 10 m au-dessus de la terre ferme, au sud. */
export const viaduct: WalkBridge = {
  axis: [
    { x: -60, y: -60 },
    { x: 60, y: -60 },
  ],
  halfWidth: 4,
  deckEnds: [VIADUCT_DECK, VIADUCT_DECK],
};

export function worldInputs(extra: Partial<WalkInputs> = {}): WalkInputs {
  return {
    bounds: { minX: -100, minY: -100, maxX: 100, maxY: 100 },
    relief,
    fallbackAltitude: GROUND,
    buildings: [{ outer: rect(15, -5, 25, 5), holes: [] }],
    water: [{ polygon: { outer: rect(-100, 40, 100, 80), holes: [] }, level: WATER_LEVEL }],
    bridges: [bridge, viaduct],
    ...extra,
  };
}
