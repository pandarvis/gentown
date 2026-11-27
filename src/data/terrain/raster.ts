/**
 * Raster source en Lambert-93 : grille de pixels telle que le WMS la renvoie,
 * découpage en tuiles, recollage, échantillonnage bilinéaire.
 *
 * Convention (celle de WMS) : l'emprise demandée borde les pixels. Le pixel de
 * colonne `i` (vers l'est) et de ligne `j` (vers le sud) a pour centre
 * `(minX + (i + ½)·pas, maxY − (j + ½)·pas)`. La ligne 0 est au nord.
 */
import type { Lambert93BBox, Lambert93Point } from '../../geo/types';

/** Grille de pixels carrés en Lambert-93, ligne 0 au nord. */
export interface Lambert93Grid {
  /** Bord ouest de la grille (m). */
  readonly minX: number;
  /** Bord nord de la grille (m). */
  readonly maxY: number;
  /** Côté d'un pixel (m). */
  readonly step: number;
  readonly columns: number;
  readonly rows: number;
}

/** Grille et ses valeurs (ligne par ligne, du nord au sud ; `NaN` = pas de donnée). */
export interface Lambert93Raster extends Lambert93Grid {
  readonly values: Float32Array;
}

/** Une tuile : un bloc de pixels de la grille, à demander en une seule requête. */
export interface RasterTile {
  /** Première colonne de la tuile dans la grille. */
  readonly column: number;
  /** Première ligne de la tuile dans la grille (0 = nord). */
  readonly row: number;
  readonly columns: number;
  readonly rows: number;
  /** Emprise Lambert-93 de la tuile (bords des pixels), pour le paramètre BBOX. */
  readonly bbox: Lambert93BBox;
}

/** Arrondit au millimètre, pour des BBOX lisibles et sans bruit flottant. */
function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Emprise de la grille (bords des pixels). */
export function gridBBox(grid: Lambert93Grid): Lambert93BBox {
  return {
    minX: grid.minX,
    minY: roundMm(grid.maxY - grid.rows * grid.step),
    maxX: roundMm(grid.minX + grid.columns * grid.step),
    maxY: grid.maxY,
  };
}

/**
 * Grille de pas `step` dont les CENTRES de pixels encadrent toute l'emprise `bbox`
 * (marge d'un pixel), bords calés sur les multiples de `step` : deux zones voisines
 * tombent sur les mêmes pixels.
 */
export function gridCovering(bbox: Lambert93BBox, step: number): Lambert93Grid {
  if (!(step > 0) || !Number.isFinite(step)) {
    throw new RangeError(`Pas de grille invalide : ${step}.`);
  }
  const minX = roundMm(Math.floor((bbox.minX - step) / step) * step);
  const minY = roundMm(Math.floor((bbox.minY - step) / step) * step);
  const maxX = roundMm(Math.ceil((bbox.maxX + step) / step) * step);
  const maxY = roundMm(Math.ceil((bbox.maxY + step) / step) * step);
  return {
    minX,
    maxY,
    step,
    columns: Math.round((maxX - minX) / step),
    rows: Math.round((maxY - minY) / step),
  };
}

/** Découpe `count` en morceaux d'au plus `max`, de tailles aussi égales que possible. */
function split(count: number, max: number): { start: number; size: number }[] {
  const parts = Math.ceil(count / max);
  const base = Math.floor(count / parts);
  const extra = count % parts;
  const pieces: { start: number; size: number }[] = [];
  let start = 0;
  for (let p = 0; p < parts; p++) {
    const size = base + (p < extra ? 1 : 0);
    pieces.push({ start, size });
    start += size;
  }
  return pieces;
}

/**
 * Découpe la grille en tuiles d'au plus `maxSize` pixels de côté, du nord-ouest
 * au sud-est. Les tuiles se touchent exactement : leurs BBOX sont calées sur les
 * bords des pixels de la grille, sans recouvrement ni trou.
 */
export function planTiles(grid: Lambert93Grid, maxSize: number): RasterTile[] {
  if (!Number.isInteger(maxSize) || maxSize < 1) {
    throw new RangeError(`Taille de tuile invalide : ${maxSize}.`);
  }
  const tiles: RasterTile[] = [];
  for (const r of split(grid.rows, maxSize)) {
    for (const c of split(grid.columns, maxSize)) {
      tiles.push({
        column: c.start,
        row: r.start,
        columns: c.size,
        rows: r.size,
        bbox: {
          minX: roundMm(grid.minX + c.start * grid.step),
          minY: roundMm(grid.maxY - (r.start + r.size) * grid.step),
          maxX: roundMm(grid.minX + (c.start + c.size) * grid.step),
          maxY: roundMm(grid.maxY - r.start * grid.step),
        },
      });
    }
  }
  return tiles;
}

/**
 * Recolle des tuiles décodées dans une seule grille. Chaque tuile est rangée ligne
 * par ligne, du nord au sud, comme la grille. Les pixels qu'aucune tuile ne couvre
 * restent sans donnée (`NaN`).
 */
export function mosaic(
  grid: Lambert93Grid,
  tiles: readonly { tile: RasterTile; values: Float32Array }[],
): Lambert93Raster {
  const values = new Float32Array(grid.columns * grid.rows).fill(NaN);
  for (const { tile, values: tileValues } of tiles) {
    if (tileValues.length !== tile.columns * tile.rows) {
      throw new RangeError(
        `Tuile (${tile.column}, ${tile.row}) : ${tileValues.length} valeurs pour ${tile.columns} × ${tile.rows}.`,
      );
    }
    if (tile.column + tile.columns > grid.columns || tile.row + tile.rows > grid.rows) {
      throw new RangeError(`Tuile (${tile.column}, ${tile.row}) hors de la grille.`);
    }
    for (let r = 0; r < tile.rows; r++) {
      const source = tileValues.subarray(r * tile.columns, (r + 1) * tile.columns);
      values.set(source, (tile.row + r) * grid.columns + tile.column);
    }
  }
  return { ...grid, values };
}

/**
 * Interpolation bilinéaire sur une grille de valeurs (ligne par ligne), à la position
 * fractionnaire (`u` colonne, `v` ligne), bornée aux bords de la grille.
 * Les voisins sans donnée (`NaN`) sont ignorés et les poids des autres renormalisés ;
 * renvoie `NaN` si aucun des quatre voisins n'a de donnée.
 */
export function bilinear(values: Float32Array, columns: number, rows: number, u: number, v: number): number {
  const cu = Math.min(Math.max(u, 0), columns - 1);
  const cv = Math.min(Math.max(v, 0), rows - 1);
  const c0 = Math.min(Math.floor(cu), Math.max(columns - 2, 0));
  const r0 = Math.min(Math.floor(cv), Math.max(rows - 2, 0));
  const c1 = Math.min(c0 + 1, columns - 1);
  const r1 = Math.min(r0 + 1, rows - 1);
  const fu = cu - c0;
  const fv = cv - r0;

  const h00 = values[r0 * columns + c0]!;
  const h10 = values[r0 * columns + c1]!;
  const h01 = values[r1 * columns + c0]!;
  const h11 = values[r1 * columns + c1]!;
  const w00 = (1 - fu) * (1 - fv);
  const w10 = fu * (1 - fv);
  const w01 = (1 - fu) * fv;
  const w11 = fu * fv;

  if (!Number.isNaN(h00) && !Number.isNaN(h10) && !Number.isNaN(h01) && !Number.isNaN(h11)) {
    return h00 * w00 + h10 * w10 + h01 * w01 + h11 * w11;
  }
  let sum = 0;
  let weight = 0;
  for (const [h, w] of [
    [h00, w00],
    [h10, w10],
    [h01, w01],
    [h11, w11],
  ] as const) {
    if (!Number.isNaN(h) && w > 0) {
      sum += h * w;
      weight += w;
    }
  }
  return weight > 0 ? sum / weight : NaN;
}

/** Altitude interpolée du raster en un point Lambert-93 (centres de pixels). */
export function sampleRaster(raster: Lambert93Raster, p: Lambert93Point): number {
  const u = (p.x - raster.minX) / raster.step - 0.5;
  const v = (raster.maxY - p.y) / raster.step - 0.5;
  return bilinear(raster.values, raster.columns, raster.rows, u, v);
}
