import { describe, expect, it } from 'vitest';
import type { LocalPoint } from '../../geo/types';
import { signedArea } from './geometry';
import { assembleRings, orientByNesting } from './multipolygon';

describe('assembleRings', () => {
  it('garde un chemin déjà fermé', () => {
    expect(assembleRings([{ id: 1, nodes: [1, 2, 3, 1] }])).toEqual({
      rings: [[1, 2, 3, 1]],
      ringWays: [[1]],
      unclosedWays: [],
    });
  });

  it('recoud des morceaux dans le désordre et à l’envers', () => {
    const { rings, ringWays, unclosedWays } = assembleRings([
      { id: 10, nodes: [1, 2, 3] },
      { id: 11, nodes: [1, 6, 5] }, // à l'envers (5 → 6 → 1 dans l'anneau)
      { id: 12, nodes: [3, 4, 5] },
    ]);
    expect(unclosedWays).toEqual([]);
    expect(rings).toEqual([[1, 2, 3, 4, 5, 6, 1]]);
    expect(ringWays).toEqual([[10, 12, 11]]);
  });

  it('sépare plusieurs anneaux', () => {
    const { rings } = assembleRings([
      { id: 1, nodes: [1, 2, 3] },
      { id: 2, nodes: [10, 11, 12, 10] },
      { id: 3, nodes: [3, 4, 1] },
    ]);
    expect(rings).toHaveLength(2);
  });

  it('signale les chemins qui ne se referment pas', () => {
    const { rings, unclosedWays } = assembleRings([
      { id: 1, nodes: [1, 2, 3] },
      { id: 2, nodes: [3, 4, 5] },
      { id: 3, nodes: [7, 8, 9, 7] },
    ]);
    expect(rings).toEqual([[7, 8, 9, 7]]);
    expect(unclosedWays).toEqual([1, 2]);
  });
});

describe('orientByNesting', () => {
  const sq = (a: number, b: number): LocalPoint[] => [
    { x: a, y: a },
    { x: b, y: a },
    { x: b, y: b },
    { x: a, y: b },
  ];

  it('oriente extérieur, trou et îlot selon leur imbrication, quel que soit leur sens', () => {
    const [outer, hole, island] = orientByNesting([
      [...sq(0, 10)].reverse(),
      sq(2, 8),
      [...sq(4, 6)].reverse(),
    ]);
    expect(signedArea(outer!)).toBeGreaterThan(0);
    expect(signedArea(hole!)).toBeLessThan(0);
    expect(signedArea(island!)).toBeGreaterThan(0);
  });
});
