import { describe, expect, it } from 'vitest';
import { bilinear, gridBBox, gridCovering, mosaic, planTiles, sampleRaster, type Lambert93Grid } from './raster';

/** Valeurs d'une grille, ligne 0 au nord, calculées au centre de chaque pixel. */
function fill(grid: Lambert93Grid, f: (x: number, y: number) => number): Float32Array {
  const values = new Float32Array(grid.columns * grid.rows);
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.columns; c++) {
      values[r * grid.columns + c] = f(grid.minX + (c + 0.5) * grid.step, grid.maxY - (r + 0.5) * grid.step);
    }
  }
  return values;
}

describe('gridCovering', () => {
  it('cale la grille sur les multiples du pas, avec un pixel de marge', () => {
    const grid = gridCovering({ minX: 631_002, minY: 6_314_003, maxX: 631_998, maxY: 6_314_996 }, 5);
    expect(grid).toEqual({ minX: 630_995, maxY: 6_315_005, step: 5, columns: 202, rows: 202 });
    const bbox = gridBBox(grid);
    expect(bbox.minX).toBeLessThanOrEqual(631_002 - 2.5);
    expect(bbox.maxX).toBeGreaterThanOrEqual(631_998 + 2.5);
    expect(bbox.minY).toBeLessThanOrEqual(6_314_003 - 2.5);
    expect(bbox.maxY).toBeGreaterThanOrEqual(6_314_996 + 2.5);
  });
});

describe('planTiles', () => {
  const grid: Lambert93Grid = { minX: 1000, maxY: 9000, step: 5, columns: 650, rows: 610 };

  it('garde une seule tuile quand la grille tient dans une image', () => {
    const tiles = planTiles(grid, 2048);
    expect(tiles).toHaveLength(1);
    expect(tiles[0]!.bbox).toEqual(gridBBox(grid));
  });

  it('découpe en tuiles jointives, sans trou ni recouvrement, sous la taille maximale', () => {
    const tiles = planTiles(grid, 256);
    expect(tiles).toHaveLength(3 * 3);
    const covered = new Uint8Array(grid.columns * grid.rows);
    for (const t of tiles) {
      expect(t.columns).toBeLessThanOrEqual(256);
      expect(t.rows).toBeLessThanOrEqual(256);
      // L'emprise de la tuile borde exactement ses pixels.
      expect(t.bbox.maxX - t.bbox.minX).toBeCloseTo(t.columns * grid.step, 6);
      expect(t.bbox.maxY - t.bbox.minY).toBeCloseTo(t.rows * grid.step, 6);
      expect(t.bbox.minX).toBeCloseTo(grid.minX + t.column * grid.step, 6);
      expect(t.bbox.maxY).toBeCloseTo(grid.maxY - t.row * grid.step, 6);
      for (let r = t.row; r < t.row + t.rows; r++) {
        for (let c = t.column; c < t.column + t.columns; c++) covered[r * grid.columns + c]! += 1;
      }
    }
    expect(covered.every((n) => n === 1)).toBe(true);
  });

  it('refuse une taille de tuile nulle', () => {
    expect(() => planTiles(grid, 0)).toThrow(RangeError);
  });
});

describe('mosaic', () => {
  it('recolle les tuiles à leur place : même résultat que la grille entière', () => {
    const grid: Lambert93Grid = { minX: 0, maxY: 100, step: 2, columns: 11, rows: 7 };
    const f = (x: number, y: number): number => 3 * x + 1000 * y;
    const whole = fill(grid, f);
    const tiles = planTiles(grid, 4).map((tile) => ({
      tile,
      values: fill({ minX: tile.bbox.minX, maxY: tile.bbox.maxY, step: grid.step, columns: tile.columns, rows: tile.rows }, f),
    }));
    expect(tiles.length).toBeGreaterThan(4);
    const raster = mosaic(grid, tiles);
    expect(Array.from(raster.values)).toEqual(Array.from(whole));
  });

  it("laisse sans donnée ce qu'aucune tuile ne couvre", () => {
    const grid: Lambert93Grid = { minX: 0, maxY: 4, step: 1, columns: 4, rows: 4 };
    const [first] = planTiles(grid, 2);
    const raster = mosaic(grid, [{ tile: first!, values: new Float32Array([1, 2, 3, 4]) }]);
    expect(Array.from(raster.values.subarray(0, 2))).toEqual([1, 2]);
    expect(Array.from(raster.values.subarray(4, 6))).toEqual([3, 4]);
    expect(Number.isNaN(raster.values[2])).toBe(true);
    expect(Number.isNaN(raster.values[15])).toBe(true);
  });

  it('refuse une tuile de mauvaise taille', () => {
    const grid: Lambert93Grid = { minX: 0, maxY: 4, step: 1, columns: 4, rows: 4 };
    const [first] = planTiles(grid, 2);
    expect(() => mosaic(grid, [{ tile: first!, values: new Float32Array(3) }])).toThrow(RangeError);
  });
});

describe('bilinear', () => {
  // 3 colonnes × 2 lignes.
  const values = new Float32Array([0, 10, 20, 100, 110, 120]);

  it('rend la valeur exacte aux nœuds et interpole entre eux', () => {
    expect(bilinear(values, 3, 2, 0, 0)).toBe(0);
    expect(bilinear(values, 3, 2, 2, 1)).toBe(120);
    expect(bilinear(values, 3, 2, 0.5, 0)).toBe(5);
    expect(bilinear(values, 3, 2, 1.5, 0.5)).toBeCloseTo(65, 6);
  });

  it('borne les positions hors de la grille au bord le plus proche', () => {
    expect(bilinear(values, 3, 2, -5, -5)).toBe(0);
    expect(bilinear(values, 3, 2, 10, 10)).toBe(120);
    expect(bilinear(values, 3, 2, 1, -3)).toBe(10);
  });

  it('ignore les voisins sans donnée et renvoie NaN si tous en manquent', () => {
    const holes = new Float32Array([NaN, 10, 100, 110]);
    expect(bilinear(holes, 2, 2, 0.5, 0.5)).toBeCloseTo((10 + 100 + 110) / 3, 5);
    expect(Number.isNaN(bilinear(holes, 2, 2, 0, 0))).toBe(true);
    expect(Number.isNaN(bilinear(new Float32Array([NaN, NaN, NaN, NaN]), 2, 2, 0.3, 0.6))).toBe(true);
  });

  it('accepte une grille d’une seule colonne ou ligne', () => {
    expect(bilinear(new Float32Array([4, 8]), 1, 2, 0, 0.25)).toBe(5);
    expect(bilinear(new Float32Array([4, 8]), 2, 1, 0.75, 0)).toBe(7);
  });
});

describe('sampleRaster', () => {
  it('échantillonne aux centres des pixels, ligne 0 au nord', () => {
    const grid: Lambert93Grid = { minX: 600_000, maxY: 6_300_100, step: 10, columns: 10, rows: 10 };
    const f = (x: number, y: number): number => 0.5 * (x - 600_000) + 2 * (y - 6_300_000);
    const raster = { ...grid, values: fill(grid, f) };
    for (const p of [
      { x: 600_005, y: 6_300_095 },
      { x: 600_042.5, y: 6_300_031 },
      { x: 600_073, y: 6_300_017.25 },
    ]) {
      expect(sampleRaster(raster, p)).toBeCloseTo(f(p.x, p.y), 3);
    }
    // Plus haut au nord : la première ligne est bien la plus au nord.
    expect(raster.values[0]!).toBeGreaterThan(raster.values[90]!);
  });
});
