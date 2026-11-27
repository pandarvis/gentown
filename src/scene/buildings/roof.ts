/**
 * Toits. Dans ce premier temps, tous les toits sont plats (`flatRoof`). Le type
 * `RoofBuilder` (voir `types.ts`) est le point d'extension pour les toits à pans et les
 * monuments : une fonction appelée pour chaque bâtiment, qui renvoie ses facettes de toit.
 */
import { ShapeUtils, Vector2 } from 'three';
import type { FootprintPolygon } from '../../data/buildings';
import type { LocalPoint } from '../../geo/types';
import type { Facet, LocalPoint3, RoofBuilder } from './types';

/**
 * Triangule un polygone (contour et trous) avec l'earcut intégré à three.js.
 * Renvoie une liste plate de sommets, 3 par triangle, chaque triangle dans le sens
 * trigonométrique (vu de dessus).
 */
export function triangulatePolygon(polygon: FootprintPolygon): LocalPoint[] {
  // `triangulateShape` attend des `Vector2` et modifie ses tableaux (retrait du point de
  // fermeture) : on lui passe des copies. Les indices renvoyés suivent contour puis trous.
  const toVectors = (ring: readonly LocalPoint[]): Vector2[] => ring.map((p) => new Vector2(p.x, p.y));
  const contour = toVectors(polygon.outer);
  const holes = polygon.holes.map(toVectors);
  const all: readonly LocalPoint[] = [polygon.outer, ...polygon.holes].flat();
  const triangles: LocalPoint[] = [];
  for (const [i, j, k] of ShapeUtils.triangulateShape(contour, holes)) {
    const a = all[i!]!;
    let b = all[j!]!;
    let c = all[k!]!;
    const twiceArea = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (twiceArea === 0) continue; // triangle plat, invisible
    if (twiceArea < 0) [b, c] = [c, b];
    triangles.push(a, b, c);
  }
  return triangles;
}

/** Toit plat : une facette horizontale par partie d'emprise, à la hauteur de la gouttière. */
export const flatRoof: RoofBuilder = ({ polygons, eaveAltitude }) =>
  polygons.map((polygon): Facet => ({
    triangles: triangulatePolygon(polygon).map((p): LocalPoint3 => ({ x: p.x, y: p.y, z: eaveAltitude })),
  }));
