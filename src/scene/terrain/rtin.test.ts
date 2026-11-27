import { describe, expect, it } from 'vitest';
import { triangulateGrid, type FineGrid } from './rtin';

function fineGrid(cellsX: number, cellsY: number, levels: number, f: (c: number, r: number) => number): FineGrid {
  const size = 1 << levels;
  const columns = cellsX * size + 1;
  const rows = cellsY * size + 1;
  const heights = new Float32Array(columns * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) heights[r * columns + c] = f(c, r);
  return { columns, rows, heights };
}

/** Générateur pseudo-aléatoire reproductible. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/**
 * Vérifie que la triangulation pave exactement la grille, sans fissure : chaque arête
 * intérieure est partagée par deux triangles, chaque arête de bord appartient à un seul.
 */
function expectWatertight(grid: FineGrid, triangles: Uint32Array): void {
  const { columns, rows } = grid;
  const cr = (i: number) => [i % columns, Math.floor(i / columns)] as const;
  const edges = new Map<string, number>();
  let area = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t]!, triangles[t + 1]!, triangles[t + 2]!];
    const [ax, ay] = cr(a);
    const [bx, by] = cr(b);
    const [cx, cy] = cr(c);
    const signed = ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
    expect(signed).toBeLessThan(0); // sens direct vu du dessus, nord en haut
    area += -signed;
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const key = `${Math.min(p, q)}-${Math.max(p, q)}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  expect(area).toBeCloseTo((columns - 1) * (rows - 1), 9);
  for (const [key, count] of edges) {
    const [p, q] = key.split('-').map(Number) as [number, number];
    const [px, py] = cr(p);
    const [qx, qy] = cr(q);
    const onBorder =
      (px === qx && (px === 0 || px === columns - 1)) || (py === qy && (py === 0 || py === rows - 1));
    expect(count, `arête ${key}`).toBe(onBorder ? 1 : 2);
  }
}

describe('triangulateGrid', () => {
  it('donne deux triangles par cellule sans affinage (niveau 0)', () => {
    const grid = fineGrid(4, 3, 0, (c, r) => c * r);
    const triangles = triangulateGrid(grid, 0, 0);
    expect(triangles.length / 3).toBe(2 * 4 * 3);
    expectWatertight(grid, triangles);
  });

  it('n’affine pas un plan', () => {
    const grid = fineGrid(5, 4, 3, (c, r) => 100 + 0.5 * c - 0.25 * r);
    const triangles = triangulateGrid(grid, 3, 0.01);
    expect(triangles.length / 3).toBe(2 * 5 * 4);
    // Seuls les coins des cellules servent.
    for (const node of triangles) {
      expect((node % grid.columns) % 8).toBe(0);
      expect(Math.floor(node / grid.columns) % 8).toBe(0);
    }
  });

  it('affine jusqu’au pas fin quand l’écart toléré est nul', () => {
    const next = random(7);
    const grid = fineGrid(3, 2, 2, () => next() * 10);
    const triangles = triangulateGrid(grid, 2, 0);
    expect(triangles.length / 3).toBe(2 * (grid.columns - 1) * (grid.rows - 1));
    expectWatertight(grid, triangles);
  });

  it('affine là où la pente change, et seulement là', () => {
    // Fond de vallée plat à l'ouest, berge en pente à partir de la colonne 37.
    const grid = fineGrid(12, 4, 2, (c) => (c < 37 ? 150 : 150 + 2 * (c - 37)));
    const triangles = triangulateGrid(grid, 2, 0.5);
    expect(triangles.length / 3).toBeGreaterThan(2 * 12 * 4);
    expectWatertight(grid, triangles);
    // Loin de la cassure (colonnes < 28 ou > 44), le maillage reste celui de base.
    for (let t = 0; t < triangles.length; t += 3) {
      const cols = [0, 1, 2].map((k) => triangles[t + k]! % grid.columns);
      const span = Math.max(...cols) - Math.min(...cols);
      if (Math.max(...cols) <= 28 || Math.min(...cols) >= 44) expect(span).toBe(4);
    }
  });

  it.each([1, 2, 3, 4])('reste sans fissure sur un relief accidenté (%i niveaux)', (levels) => {
    const next = random(levels);
    const grid = fineGrid(5, 3, levels, (c, r) => 20 * Math.sin(c / 3) * Math.cos(r / 5) + next() * 2);
    for (const maxError of [0.5, 2, 5]) {
      expectWatertight(grid, triangulateGrid(grid, levels, maxError));
    }
  });

  it('donne moins de triangles quand l’écart toléré augmente', () => {
    const next = random(3);
    const grid = fineGrid(6, 6, 3, (c, r) => 10 * Math.sin(c / 4 + r / 7) + next());
    const counts = [0, 0.5, 2, 8, Infinity].map((e) => triangulateGrid(grid, 3, e).length);
    for (let k = 1; k < counts.length; k++) expect(counts[k]).toBeLessThanOrEqual(counts[k - 1]!);
    expect(counts.at(-1)).toBe(3 * 2 * 36);
  });

  it('refuse des paramètres incohérents', () => {
    const grid = fineGrid(2, 2, 1, () => 0);
    expect(() => triangulateGrid(grid, 3, 1)).toThrow(RangeError);
    expect(() => triangulateGrid(grid, -1, 1)).toThrow(RangeError);
    expect(() => triangulateGrid(grid, 1, Number.NaN)).toThrow(RangeError);
    expect(() => triangulateGrid({ ...grid, heights: new Float32Array(3) }, 1, 1)).toThrow(RangeError);
  });
});
