import { describe, expect, it } from 'vitest';
import { createHeightmap, nodeGridCovering, nodePosition } from './heightmap';

describe('createHeightmap', () => {
  // 3 colonnes × 3 lignes, pas de 10 m, de (−10, −10) à (10, 10). Ligne 0 au nord.
  const bounds = { minX: -10, minY: -10, maxX: 10, maxY: 10 };
  const plane = (x: number, y: number): number => 100 + 0.3 * x + 2 * y;
  const heights = new Float32Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) heights[r * 3 + c] = plane(-10 + 10 * c, 10 - 10 * r);
  }
  const map = createHeightmap({ bounds, columns: 3, rows: 3, step: 10, heights });

  it('calcule les altitudes extrêmes', () => {
    expect(map.minElevation).toBeCloseTo(plane(-10, -10), 5);
    expect(map.maxElevation).toBeCloseTo(plane(10, 10), 5);
    expect(map.noDataCount).toBe(0);
  });

  it('place la ligne 0 au nord et la colonne 0 à l’ouest', () => {
    expect(nodePosition(map, 0, 0)).toEqual({ x: -10, y: 10 });
    expect(nodePosition(map, 2, 2)).toEqual({ x: 10, y: -10 });
    expect(map.heightAt(-10, 10)).toBeCloseTo(heights[0]!, 5);
    expect(map.heightAt(10, -10)).toBeCloseTo(heights[8]!, 5);
    expect(map.heightAt(0, 10)).toBeGreaterThan(map.heightAt(0, -10));
  });

  it('interpole un plan exactement, entre les nœuds', () => {
    for (const [x, y] of [
      [0, 0],
      [3.5, -7.25],
      [-9.9, 9.9],
      [6, 2],
    ] as const) {
      expect(map.heightAt(x, y)).toBeCloseTo(plane(x, y), 4);
    }
  });

  it('interpole bilinéairement une selle', () => {
    const saddle = createHeightmap({
      bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
      columns: 2,
      rows: 2,
      step: 1,
      // nord-ouest, nord-est, sud-ouest, sud-est
      heights: new Float32Array([0, 1, 1, 0]),
    });
    expect(saddle.heightAt(0.5, 0.5)).toBeCloseTo(0.5, 6);
    expect(saddle.heightAt(0.25, 0.75)).toBeCloseTo(0.375, 6);
    expect(saddle.heightAt(1, 1)).toBe(1);
    expect(saddle.heightAt(0, 0)).toBe(1);
  });

  it('ramène les points extérieurs sur le bord', () => {
    expect(map.heightAt(-50, 0)).toBeCloseTo(plane(-10, 0), 4);
    expect(map.heightAt(0, 50)).toBeCloseTo(plane(0, 10), 4);
  });

  it('gère les nœuds sans donnée', () => {
    const holes = createHeightmap({
      bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
      columns: 2,
      rows: 2,
      step: 10,
      heights: new Float32Array([NaN, 20, 30, 40]),
    });
    expect(holes.noDataCount).toBe(1);
    expect(holes.minElevation).toBe(20);
    expect(holes.maxElevation).toBe(40);
    expect(Number.isNaN(holes.heightAt(0, 10))).toBe(true);
    expect(holes.heightAt(5, 5)).toBeCloseTo(30, 5);

    const empty = createHeightmap({
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      columns: 1,
      rows: 1,
      step: 5,
      heights: new Float32Array([NaN]),
    });
    expect(Number.isNaN(empty.minElevation)).toBe(true);
    expect(Number.isNaN(empty.heightAt(0, 0))).toBe(true);
  });

  it('refuse des données incohérentes', () => {
    expect(() => createHeightmap({ bounds, columns: 3, rows: 3, step: 10, heights: new Float32Array(8) })).toThrow(
      RangeError,
    );
    expect(() => createHeightmap({ bounds, columns: 3, rows: 3, step: 0, heights })).toThrow(RangeError);
  });
});

describe('nodeGridCovering', () => {
  it('couvre l’emprise avec des nœuds calés sur les multiples du pas', () => {
    const grid = nodeGridCovering({ minX: -501.2, minY: -499.8, maxX: 498.7, maxY: 500.4 }, 5);
    expect(grid.bounds).toEqual({ minX: -505, minY: -500, maxX: 500, maxY: 505 });
    expect(grid.columns).toBe(202);
    expect(grid.rows).toBe(202);
  });
});
