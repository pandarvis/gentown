/**
 * Pose des bâtiments sur le relief : altitude du sol (référence de la hauteur) et
 * altitude de la base des murs, sous le point le plus bas du terrain sous l'emprise.
 *
 * Module pur, sans three.js.
 */
import { pointInRing } from '../../data/buildings/geometry';
import type { Building, FootprintPolygon } from '../../data/buildings';
import type { Heightmap } from '../../data/terrain';

/** D'où vient l'altitude du sol d'un bâtiment. */
export type GroundSource =
  /** `altitude_minimale_sol` IGN, cohérente avec le relief. */
  | 'ign'
  /** Point le plus bas du relief sous l'emprise (`Heightmap.heightAt`). */
  | 'relief'
  /** Ni relief ni altitude IGN utilisable : altitude par défaut (0 sans relief). */
  | 'defaut';

export interface BuildingGround {
  /** Altitude du sol (m) : la hauteur du bâtiment se compte à partir d'ici. */
  readonly ground: number;
  /** Altitude de la base des murs (m), sous le terrain : `min(ground, relief) − baseDepth`. */
  readonly base: number;
  readonly source: GroundSource;
}

export interface GroundOptions {
  readonly baseDepth: number;
  readonly groundTolerance: number;
}

/**
 * Altitude minimale du relief sous l'emprise, `NaN` si le relief n'a aucune donnée là.
 *
 * Échantillonne les sommets des anneaux, des points le long des côtés (tous les
 * demi-pas de grille) et les nœuds de la grille à l'intérieur des contours : le minimum
 * d'une interpolation bilinéaire est sur les bords ou en un nœud, jamais au milieu d'une maille.
 */
export function terrainMinUnder(polygons: readonly FootprintPolygon[], heightmap: Heightmap): number {
  let min = Infinity;
  const sample = (x: number, y: number): void => {
    const h = heightmap.heightAt(x, y);
    if (h < min) min = h; // NaN n'est jamais plus petit : ignoré.
  };
  const spacing = heightmap.step / 2;

  for (const { outer, holes } of polygons) {
    for (const ring of [outer, ...holes]) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        const segments = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / spacing));
        for (let s = 0; s < segments; s++) {
          const t = s / segments;
          sample(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
        }
      }
    }

    // Nœuds de la grille à l'intérieur du contour (cours comprises : on reste prudent).
    const { bounds, step } = heightmap;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const { x, y } of outer) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const c0 = Math.max(0, Math.ceil((minX - bounds.minX) / step));
    const c1 = Math.min(heightmap.columns - 1, Math.floor((maxX - bounds.minX) / step));
    const r0 = Math.max(0, Math.ceil((bounds.maxY - maxY) / step));
    const r1 = Math.min(heightmap.rows - 1, Math.floor((bounds.maxY - minY) / step));
    for (let r = r0; r <= r1; r++) {
      const y = bounds.maxY - r * step;
      for (let c = c0; c <= c1; c++) {
        const x = bounds.minX + c * step;
        if (pointInRing({ x, y }, outer)) sample(x, y);
      }
    }
  }
  return Number.isFinite(min) ? min : NaN;
}

/**
 * Altitudes du sol et de la base d'un bâtiment.
 *
 * - Avec du relief sous l'emprise : le sol est `altitudes.groundMin` (IGN) s'il est connu
 *   et à moins de `groundTolerance` m du point le plus bas du relief, sinon ce point.
 *   La base descend sous le plus bas des deux, de `baseDepth` m : aucun mur ne flotte.
 * - Sans donnée de relief sous l'emprise : `groundMin` IGN s'il est connu, sinon
 *   l'altitude minimale du relief, sinon 0.
 * - Sans relief du tout (`heightmap` nul) : sol plat à l'altitude 0, comme le sol par
 *   défaut de la scène.
 */
export function buildingGround(
  building: Building,
  polygons: readonly FootprintPolygon[],
  heightmap: Heightmap | null,
  options: GroundOptions,
): BuildingGround {
  const { baseDepth, groundTolerance } = options;
  const ign = building.altitudes.groundMin;
  const ignKnown = ign !== null && Number.isFinite(ign);

  if (!heightmap) {
    return { ground: 0, base: -baseDepth, source: 'defaut' };
  }

  const terrain = terrainMinUnder(polygons, heightmap);
  if (Number.isFinite(terrain)) {
    if (ignKnown && Math.abs(ign - terrain) <= groundTolerance) {
      return { ground: ign, base: Math.min(ign, terrain) - baseDepth, source: 'ign' };
    }
    return { ground: terrain, base: terrain - baseDepth, source: 'relief' };
  }

  if (ignKnown) {
    return { ground: ign, base: ign - baseDepth, source: 'ign' };
  }
  const fallback = Number.isFinite(heightmap.minElevation) ? heightmap.minElevation : 0;
  return { ground: fallback, base: fallback - baseDepth, source: 'defaut' };
}
