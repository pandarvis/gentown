import { describe, expect, it } from 'vitest';
import { gridRelief, planArea, square, tree, triangles, vegetationArea, vertices } from './ground.fixtures';
import { DEFAULT_GROUND_OFFSETS, MAX_TREES } from './options';
import { buildVegetation, pickEvenly, TREE_HEIGHT_RANGE } from './vegetation';

const OFFSET = DEFAULT_GROUND_OFFSETS.vegetation;
const height = (x: number, y: number) => 120 + 0.15 * x + 0.05 * y;
const slope = gridRelief(height);

describe('buildVegetation : surfaces', () => {
  it('drape la surface sur le relief, légèrement surélevée', () => {
    const group = buildVegetation([vegetationArea({ outer: square(40, 3, -7), holes: [] })], slope);
    const mesh = group.getObjectByName('vegetation-surfaces');
    const tris = triangles(mesh);

    for (const p of vertices(mesh)) expect(p.altitude).toBeCloseTo(height(p.x, p.y) + OFFSET, 3);
    expect(tris.reduce((sum, t) => sum + planArea(t), 0)).toBeCloseTo(80 * 80, 2);
  });

  it('découpe les triangles par la grille du relief (pas de 5 m), sans traverser une ligne', () => {
    const group = buildVegetation([vegetationArea({ outer: square(23, 1, 2), holes: [] })], slope);
    const cell = (v: number) => Math.floor((v + 200) / 5 + 1e-6);
    for (const t of triangles(group.children[0])) {
      const xs = t.map((p) => p.x);
      const ys = t.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      expect(cell(maxX - 1e-4)).toBe(cell(minX + 1e-4) );
      expect(cell(maxY - 1e-4)).toBe(cell(minY + 1e-4));
    }
  });

  it('respecte les trous', () => {
    const group = buildVegetation(
      [vegetationArea({ outer: square(30), holes: [square(10, 0, 0, false)] })],
      gridRelief(() => 0),
    );
    const area = triangles(group.children[0]).reduce((sum, t) => sum + planArea(t), 0);
    expect(area).toBeCloseTo(60 * 60 - 20 * 20, 2);
  });
});

describe('buildVegetation : arbres isolés', () => {
  it('pose un arbre low poly (feuillage et tronc) sur le relief, à sa hauteur', () => {
    const group = buildVegetation([tree(10, 20, 12)], slope);
    const crown = vertices(group.getObjectByName('vegetation-arbres'));
    const trunk = vertices(group.getObjectByName('vegetation-troncs'));
    const ground = height(10, 20);

    expect(Math.max(...crown.map((p) => p.altitude))).toBeCloseTo(ground + 12, 3);
    expect(Math.min(...trunk.map((p) => p.altitude))).toBeLessThan(ground); // le tronc entre dans le sol
    expect(Math.min(...trunk.map((p) => p.altitude))).toBeGreaterThan(ground - 1);
    // Très simple : quelques dizaines de facettes au plus.
    expect(crown.length / 3 + trunk.length / 3).toBeLessThanOrEqual(30);
  });

  it('borne la hauteur des arbres', () => {
    const group = buildVegetation([tree(0, 0, 500)], gridRelief(() => 0));
    const crown = vertices(group.getObjectByName('vegetation-arbres'));
    expect(Math.max(...crown.map((p) => p.altitude))).toBeCloseTo(TREE_HEIGHT_RANGE.max, 3);
  });

  it('limite le nombre d’arbres et fusionne leurs géométries', () => {
    const one = triangles(buildVegetation([tree(0, 0)], null).getObjectByName('vegetation-arbres')).length;
    const many = Array.from({ length: 200 }, (_, i) => tree(i, 0));
    const group = buildVegetation(many, null, { maxTrees: 50 });

    expect(group.userData).toMatchObject({ trees: 50, treesSkipped: 150 });
    expect(triangles(group.getObjectByName('vegetation-arbres'))).toHaveLength(50 * one);
    expect(group.children.map((c) => c.name)).toEqual(['vegetation-arbres', 'vegetation-troncs']);
  });

  it(`ne construit pas plus de MAX_TREES (${MAX_TREES}) arbres par défaut`, () => {
    const many = Array.from({ length: MAX_TREES + 321 }, (_, i) => tree(i % 100, Math.floor(i / 100)));
    const group = buildVegetation(many, null);
    expect(group.userData.trees).toBe(MAX_TREES);
  });

  it('garde les arbres régulièrement répartis', () => {
    const kept = pickEvenly(
      Array.from({ length: 10 }, (_, i) => i),
      4,
    );
    expect(kept).toEqual([0, 2, 5, 7]);
    expect(pickEvenly([1, 2], 5)).toEqual([1, 2]);
  });
});
