/**
 * Lecture du relief pour le drapage : altitude de scène en un point local, et grille
 * d'échantillonnage calée sur les nœuds de la grille d'altitudes.
 */
import type { LocalPoint } from '../../geo/types';
import type { LocalPolygon } from '../../data/osm/types';
import type { GroundRelief, ResolvedGroundOptions } from './options';

/** Grille d'échantillonnage : lignes `x = originX + i·spacing` et `y = originY + j·spacing`. */
export interface SampleGrid {
  readonly originX: number;
  readonly originY: number;
  readonly spacing: number;
}

/** Relief prêt à interroger : altitudes de scène (m), jamais `NaN`. */
export interface GroundSampler {
  /** Altitude de scène (`y` three.js) du relief au point local, sans surélévation. */
  readonly groundY: (x: number, y: number) => number;
  /** Altitude du relief brute (m), `NaN` si inconnue. */
  readonly rawHeight: (x: number, y: number) => number;
  readonly grid: SampleGrid;
  readonly options: ResolvedGroundOptions;
}

/**
 * Prépare la lecture du relief. Sans relief (`null`), le sol est plat à
 * `fallbackAltitude`. La grille d'échantillonnage part du coin nord-ouest de la grille
 * d'altitudes (s'il est connu) : avec `drapeSpacing` égal au pas du relief, les
 * échantillons tombent sur ses nœuds.
 */
export function createGroundSampler(relief: GroundRelief | null, options: ResolvedGroundOptions): GroundSampler {
  const { baseAltitude, fallbackAltitude, drapeSpacing } = options;
  const rawHeight = relief ? (x: number, y: number) => relief.heightAt(x, y) : () => NaN;
  const groundY = (x: number, y: number): number => {
    const h = rawHeight(x, y);
    return (Number.isFinite(h) ? h : fallbackAltitude) - baseAltitude;
  };
  return {
    groundY,
    rawHeight,
    grid: {
      originX: relief?.bounds?.minX ?? 0,
      originY: relief?.bounds?.maxY ?? 0,
      spacing: drapeSpacing,
    },
    options,
  };
}

/** Point de la grille d'échantillonnage situé dans une surface. */
export interface GridSample {
  readonly x: number;
  readonly y: number;
  /** Vrai si les quatre voisins de grille sont aussi dans la surface (loin du bord). */
  readonly interior: boolean;
}

/** Intervalles `[x0, x1]` de la ligne horizontale `y` à l'intérieur de la surface (pair-impair). */
function spansAt(rings: readonly (readonly LocalPoint[])[], y: number): number[] {
  const xs: number[] = [];
  for (const ring of rings) {
    for (let i = 0, n = ring.length; i < n; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % n]!;
      if (a.y > y !== b.y > y) {
        xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
    }
  }
  return xs.sort((p, q) => p - q);
}

/**
 * Points de la grille situés dans la surface (trous exclus), par balayage ligne à
 * ligne : coût proportionnel au nombre de lignes × arêtes, pas au nombre de nœuds × arêtes.
 */
export function gridSamplesInPolygon(polygon: LocalPolygon, grid: SampleGrid): GridSample[] {
  const rings = [polygon.outer, ...polygon.holes];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of polygon.outer) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const { originX, originY, spacing } = grid;
  const j0 = Math.ceil((minY - originY) / spacing);
  const j1 = Math.floor((maxY - originY) / spacing);
  if (!(j1 >= j0)) return [];

  // Colonnes « dedans » de chaque ligne, pour savoir si les voisins le sont aussi.
  const inside = new Map<number, Set<number>>();
  for (let j = j0 - 1; j <= j1 + 1; j++) {
    const y = originY + j * spacing;
    const xs = spansAt(rings, y);
    const columns = new Set<number>();
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.ceil((xs[k]! - originX) / spacing);
      const i1 = Math.floor((xs[k + 1]! - originX) / spacing);
      for (let i = i0; i <= i1; i++) columns.add(i);
    }
    inside.set(j, columns);
  }

  const samples: GridSample[] = [];
  for (let j = j0; j <= j1; j++) {
    const row = inside.get(j)!;
    const above = inside.get(j - 1)!;
    const below = inside.get(j + 1)!;
    for (const i of [...row].sort((a, b) => a - b)) {
      samples.push({
        x: originX + i * spacing,
        y: originY + j * spacing,
        interior: row.has(i - 1) && row.has(i + 1) && above.has(i) && below.has(i),
      });
    }
  }
  return samples;
}
