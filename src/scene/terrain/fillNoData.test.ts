import { describe, expect, it } from 'vitest';
import { fillNoData, TERRAIN_NO_DATA_ELEVATION } from './fillNoData';

/** Grille `columns × rows` remplie par `f(c, r)`. */
function grid(columns: number, rows: number, f: (c: number, r: number) => number) {
  const heights = new Float32Array(columns * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) heights[r * columns + c] = f(c, r);
  return { columns, rows, heights };
}

describe('fillNoData', () => {
  it('rend une copie identique quand rien ne manque', () => {
    const map = grid(3, 2, (c, r) => c + 10 * r);
    const out = fillNoData(map);
    expect(out).toEqual(map.heights);
    expect(out).not.toBe(map.heights);
  });

  it('retrouve la pente pour un trou isolé', () => {
    const map = grid(5, 5, (c, r) => (c === 2 && r === 2 ? NaN : 100 + 2 * c - 3 * r));
    const out = fillNoData(map);
    expect(out[2 * 5 + 2]).toBeCloseTo(100 + 4 - 6, 5);
    expect(Number.isNaN(map.heights[2 * 5 + 2]!)).toBe(true); // l'entrée n'est pas modifiée
  });

  it('comble un grand trou sans trou ni pic', () => {
    // 20 × 20 nœuds, un bloc de 8 × 6 sans donnée et un bord entier sans donnée.
    const map = grid(20, 20, (c, r) => {
      if (c >= 6 && c < 14 && r >= 4 && r < 10) return NaN;
      if (r === 19) return NaN;
      return 150 + 10 * Math.sin(c / 3) + 0.5 * r;
    });
    const valid = [...map.heights].filter((h) => !Number.isNaN(h));
    const min = Math.min(...valid);
    const max = Math.max(...valid);

    const out = fillNoData(map);
    for (const h of out) {
      expect(Number.isNaN(h)).toBe(false);
      expect(h).toBeGreaterThanOrEqual(min - 1e-4);
      expect(h).toBeLessThanOrEqual(max + 1e-4);
    }
    // Dans le bloc, les valeurs restent entre celles de son pourtour connu.
    const ring: number[] = [];
    for (let r = 3; r <= 10; r++) {
      for (let c = 5; c <= 14; c++) {
        if (r === 3 || r === 10 || c === 5 || c === 14) ring.push(map.heights[r * 20 + c]!);
      }
    }
    for (let r = 4; r < 10; r++) {
      for (let c = 6; c < 14; c++) {
        expect(out[r * 20 + c]).toBeGreaterThanOrEqual(Math.min(...ring) - 1e-4);
        expect(out[r * 20 + c]).toBeLessThanOrEqual(Math.max(...ring) + 1e-4);
      }
    }
  });

  it('ne dépend pas du sens de parcours (trou symétrique, comblement symétrique)', () => {
    const map = grid(9, 1, (c) => (c >= 2 && c <= 6 ? NaN : c < 2 ? 0 : 10));
    const out = fillNoData(map);
    expect(out[4]).toBeCloseTo(5, 5);
    expect(out[3]! + out[5]!).toBeCloseTo(10, 5);
  });

  it('met toute la grille à l’altitude par défaut si aucun nœud n’a de donnée', () => {
    const map = grid(3, 3, () => NaN);
    expect([...fillNoData(map)]).toEqual(new Array(9).fill(TERRAIN_NO_DATA_ELEVATION));
    expect([...fillNoData(map, 42)]).toEqual(new Array(9).fill(42));
  });
});
