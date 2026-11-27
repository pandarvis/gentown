/**
 * Bâtiments du centre d'Albi (réponse BD TOPO enregistrée) pour les tests des monuments.
 */
import { buildingsFromFeatures, type Building } from '../../data/buildings';
import { RESPONSE_ALBI_CENTRE, ZONE_ALBI_CENTRE } from '../../data/buildings/batiment.fixtures';
import { createLocalFrame, type LocalFrame } from '../../geo/localFrame';
import { makeBuilding, rect } from '../buildings/buildings.fixtures';
import { SAINTE_CECILE_BALDAQUIN_ID, SAINTE_CECILE_ID } from './albi/sainteCecile';

export const ALBI_FRAME: LocalFrame = createLocalFrame(ZONE_ALBI_CENTRE);

/** Les dix bâtiments enregistrés, dont la cathédrale. */
export function albiBuildings(): Building[] {
  return buildingsFromFeatures(RESPONSE_ALBI_CENTRE.features, ALBI_FRAME).buildings;
}

export function cathedrale(buildings: readonly Building[] = albiBuildings()): Building {
  return buildings.find((b) => b.id === SAINTE_CECILE_ID)!;
}

/**
 * Le baldaquin tel que la BD TOPO le saisit à part (BATIMENT0000000339384977, 17,9 m) :
 * 10 m × 9 m contre le flanc sud, à 50,3–60,3 m de l'extrémité ouest de la cathédrale.
 */
export function baldaquin(cathedral: Building): Building {
  const { minX, minY } = cathedral.bounds;
  const wallY = minY + 1.9; // parement sud de la nef
  return makeBuilding([{ outer: rect(minX + 50.3, wallY - 9, minX + 60.3, wallY), holes: [] }], {
    id: SAINTE_CECILE_BALDAQUIN_ID,
    height: 17.9,
    category: 'immeuble',
    altitudes: { groundMin: 170.6, groundMax: null, roofMin: null, roofMax: null },
  });
}

/** Copie d'un bâtiment sous un autre identifiant (nouvelle édition de la BD TOPO), éventuellement déplacée. */
export function renamed(building: Building, id: string, dx = 0, dy = 0): Building {
  const move = (p: { x: number; y: number }) => ({ x: p.x + dx, y: p.y + dy });
  return {
    ...building,
    id,
    footprint: building.footprint.map((p) => ({ outer: p.outer.map(move), holes: p.holes.map((h) => h.map(move)) })),
    bounds: {
      minX: building.bounds.minX + dx,
      maxX: building.bounds.maxX + dx,
      minY: building.bounds.minY + dy,
      maxY: building.bounds.maxY + dy,
    },
  };
}
