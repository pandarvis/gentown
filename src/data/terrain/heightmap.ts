/**
 * Grille d'altitudes dans le repère local de la zone (mètres, `x` vers l'est vrai,
 * `y` vers le nord vrai, origine au centre de la zone).
 *
 * ## Convention
 *
 * La grille est une grille de NŒUDS (sommets), pas de cellules : c'est directement
 * le maillage du sol.
 * - Le nœud de colonne `c` et de ligne `r` est en `x = bounds.minX + c·step`,
 *   `y = bounds.maxY − r·step`.
 * - La ligne 0 est au NORD (`y = bounds.maxY`), la colonne 0 à l'OUEST : même ordre
 *   qu'une image, nord en haut.
 * - `heights[r · columns + c]` est l'altitude du nœud, en mètres (NGF-IGN69 pour le RGE ALTI).
 * - Un nœud sans donnée vaut `NaN` (mer, hors de France) : tester avec `Number.isNaN`.
 */
import type { LocalBBox } from '../../geo/types';
import { bilinear } from './raster';

/** Données d'une grille d'altitudes, sans méthode : sérialisable (cache à venir). */
export interface HeightmapData {
  /** Emprise des nœuds dans le repère local (m). `maxX = minX + (columns − 1)·step`. */
  readonly bounds: LocalBBox;
  /** Nombre de nœuds d'ouest en est. */
  readonly columns: number;
  /** Nombre de nœuds du nord au sud. */
  readonly rows: number;
  /** Distance entre deux nœuds voisins (m). */
  readonly step: number;
  /** Altitudes (m), ligne par ligne du nord au sud ; `NaN` = pas de donnée. */
  readonly heights: Float32Array;
}

/** Grille d'altitudes prête à l'emploi. */
export interface Heightmap extends HeightmapData {
  /** Altitude minimale des nœuds avec donnée (m) ; `NaN` si aucun. */
  readonly minElevation: number;
  /** Altitude maximale des nœuds avec donnée (m) ; `NaN` si aucun. */
  readonly maxElevation: number;
  /** Nombre de nœuds sans donnée. */
  readonly noDataCount: number;
  /**
   * Altitude au point local (`x`, `y`), par interpolation bilinéaire entre les quatre
   * nœuds voisins. Hors de la grille, le point est ramené sur le bord le plus proche.
   * Les voisins sans donnée sont ignorés ; `NaN` si aucun des quatre n'a de donnée.
   */
  heightAt(x: number, y: number): number;
}

/** Valeur « pas de donnée » des altitudes d'une `Heightmap`. */
export const HEIGHTMAP_NO_DATA = NaN;

/**
 * Construit une `Heightmap` à partir de ses données (vérifiées) : calcule les
 * altitudes extrêmes et le nombre de nœuds sans donnée, ajoute `heightAt`.
 */
export function createHeightmap(data: HeightmapData): Heightmap {
  const { bounds, columns, rows, step, heights } = data;
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 1 || rows < 1) {
    throw new RangeError(`Grille d'altitudes invalide : ${columns} × ${rows} nœuds.`);
  }
  if (!(step > 0) || !Number.isFinite(step)) {
    throw new RangeError(`Pas de grille invalide : ${step}.`);
  }
  if (heights.length !== columns * rows) {
    throw new RangeError(`Grille d'altitudes : ${heights.length} valeurs pour ${columns} × ${rows} nœuds.`);
  }

  let minElevation = Infinity;
  let maxElevation = -Infinity;
  let noDataCount = 0;
  for (const h of heights) {
    if (Number.isNaN(h)) {
      noDataCount++;
    } else {
      if (h < minElevation) minElevation = h;
      if (h > maxElevation) maxElevation = h;
    }
  }
  if (noDataCount === heights.length) {
    minElevation = NaN;
    maxElevation = NaN;
  }

  return {
    bounds: { ...bounds },
    columns,
    rows,
    step,
    heights,
    minElevation,
    maxElevation,
    noDataCount,
    heightAt: (x, y) =>
      bilinear(heights, columns, rows, (x - bounds.minX) / step, (bounds.maxY - y) / step),
  };
}

/** Position locale du nœud (`column`, `row`). */
export function nodePosition(map: HeightmapData, column: number, row: number): { x: number; y: number } {
  return { x: map.bounds.minX + column * map.step, y: map.bounds.maxY - row * map.step };
}

/**
 * Grille de nœuds de pas `step` qui couvre toute l'emprise locale `bounds`, calée sur
 * les multiples de `step` depuis l'origine du repère (centre de la zone).
 */
export function nodeGridCovering(
  bounds: LocalBBox,
  step: number,
): { bounds: LocalBBox; columns: number; rows: number } {
  if (!(step > 0) || !Number.isFinite(step)) {
    throw new RangeError(`Pas de grille invalide : ${step}.`);
  }
  const c0 = Math.floor(bounds.minX / step);
  const c1 = Math.ceil(bounds.maxX / step);
  const r0 = Math.floor(bounds.minY / step);
  const r1 = Math.ceil(bounds.maxY / step);
  return {
    bounds: { minX: c0 * step, minY: r0 * step, maxX: c1 * step, maxY: r1 * step },
    columns: c1 - c0 + 1,
    rows: r1 - r0 + 1,
  };
}
