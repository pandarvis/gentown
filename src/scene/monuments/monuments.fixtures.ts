/**
 * Bâtiments du centre d'Albi (réponse BD TOPO enregistrée) pour les tests des monuments.
 */
import { pointInRing } from '../../data/buildings/geometry';
import { buildingsFromFeatures, type Building } from '../../data/buildings';
import { RESPONSE_ALBI_CENTRE, ZONE_ALBI_CENTRE } from '../../data/buildings/batiment.fixtures';
import { createLocalFrame, type LocalFrame } from '../../geo/localFrame';
import type { LocalPoint } from '../../geo/types';
import { makeBuilding, rect } from '../buildings/buildings.fixtures';
import { FEATURES_BERBIE_SALVI } from './albi/albi.fixtures';
import { SAINTE_CECILE_BALDAQUIN_ID, SAINTE_CECILE_ID } from './albi/sainteCecile';

export const ALBI_FRAME: LocalFrame = createLocalFrame(ZONE_ALBI_CENTRE);

/** Les dix bâtiments enregistrés, dont la cathédrale. */
export function albiBuildings(): Building[] {
  return buildingsFromFeatures(RESPONSE_ALBI_CENTRE.features, ALBI_FRAME).buildings;
}

/**
 * Les dix bâtiments enregistrés, plus ceux du palais de la Berbie, de la collégiale
 * Saint-Salvi et de leurs voisins (`FEATURES_BERBIE_SALVI`), sans doublon.
 */
export function albiMonumentsBuildings(): Building[] {
  const ids = new Set(RESPONSE_ALBI_CENTRE.features.map((f) => f.properties.cleabs));
  const extra = FEATURES_BERBIE_SALVI.filter((f) => !ids.has(f.properties.cleabs));
  return buildingsFromFeatures([...RESPONSE_ALBI_CENTRE.features, ...extra], ALBI_FRAME).buildings;
}

/** Bâtiment d'identifiant `id` (il doit exister). */
export function byId(buildings: readonly Building[], id: string): Building {
  const building = buildings.find((b) => b.id === id);
  if (!building) throw new Error(`Bâtiment ${id} absent.`);
  return building;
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

/**
 * Recouvrement de deux emprises, par échantillonnage tous les `step` m : part de
 * `reference` couverte par `model`, et part de `model` qui tombe dans `reference`.
 */
export function overlap(
  model: readonly (readonly LocalPoint[])[],
  reference: readonly (readonly LocalPoint[])[],
  step = 0.5,
): { covered: number; inside: number } {
  const all = [...model, ...reference].flat();
  const minX = Math.min(...all.map((p) => p.x));
  const maxX = Math.max(...all.map((p) => p.x));
  const minY = Math.min(...all.map((p) => p.y));
  const maxY = Math.max(...all.map((p) => p.y));
  let inReference = 0;
  let inModel = 0;
  let both = 0;
  for (let x = minX; x <= maxX; x += step) {
    for (let y = minY; y <= maxY; y += step) {
      const p = { x, y };
      const inR = reference.some((ring) => pointInRing(p, ring));
      const inM = model.some((ring) => pointInRing(p, ring));
      if (inR) inReference++;
      if (inM) inModel++;
      if (inR && inM) both++;
    }
  }
  return { covered: both / inReference, inside: both / inModel };
}
