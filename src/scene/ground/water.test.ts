import type { Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { gridRelief, planArea, square, triangles, vertices, waterArea, waterLine } from './ground.fixtures';
import { DEFAULT_GROUND_OFFSETS } from './options';
import { buildWater, waterPlanes, type WaterLevel } from './water';

const OFFSET = DEFAULT_GROUND_OFFSETS.eau;
const inSquare = (x: number, y: number, h: number) => Math.abs(x) <= h && Math.abs(y) <= h;

describe('buildWater : surfaces', () => {
  it('pose la surface à plat, au minimum du relief sur la surface (plus la surélévation)', () => {
    const bowl = gridRelief((x, y) => (inSquare(x, y, 30) ? 100 : 110));
    const group = buildWater([waterArea({ outer: square(30), holes: [] })], bowl);
    const v = vertices(group.getObjectByName('eau-surfaces'));

    expect(v.length).toBeGreaterThan(0);
    for (const p of v) expect(p.altitude).toBeCloseTo(100 + OFFSET, 4);
    const levels = group.userData.waterLevels as WaterLevel[];
    expect(levels).toHaveLength(1);
    expect(levels[0]).toMatchObject({ osmId: 'way/2', minimum: 100 });
    expect(levels[0]!.level).toBeCloseTo(100 + OFFSET);
  });

  it('ne laisse pas les berges comprises dans la surface relever le plan d’eau', () => {
    // Nœuds du bord de la surface (x ou y = ±30) sur la berge à 110 m, eau à 100 m.
    const banks = gridRelief((x, y) => (inSquare(x, y, 25) ? 100 : 110));
    const group = buildWater([waterArea({ outer: square(30), holes: [] })], banks);
    for (const p of vertices(group.children[0])) expect(p.altitude).toBeCloseTo(100 + OFFSET, 4);
  });

  it('monte pour recouvrir une bosse intérieure, dans la limite de maxWaterRise', () => {
    const level = (bump: number, maxWaterRise?: number) => {
      const relief = gridRelief((x, y) => (x === 0 && y === 0 ? 100 + bump : inSquare(x, y, 30) ? 100 : 110));
      const options = maxWaterRise === undefined ? {} : { maxWaterRise };
      const group = buildWater([waterArea({ outer: square(30), holes: [] })], relief, options);
      const altitudes = new Set(vertices(group.children[0]).map((p) => p.altitude.toFixed(4)));
      expect(altitudes.size).toBe(1); // toujours plat
      return Number([...altitudes][0]);
    };
    expect(level(0.5)).toBeCloseTo(100.5 + OFFSET, 3);
    expect(level(5)).toBeCloseTo(101 + OFFSET, 3); // maxWaterRise = 1 m par défaut
    expect(level(0.5, 0)).toBeCloseTo(100 + OFFSET, 3);
  });

  it('triangule un multipolygone avec un trou : l’île reste à sec', () => {
    const flat = gridRelief(() => 150);
    const polygon = { outer: square(50), holes: [square(10, 0, 0, false)] };
    const group = buildWater([waterArea(polygon)], flat);
    const tris = triangles(group.children[0]);

    const area = tris.reduce((sum, t) => sum + planArea(t), 0);
    expect(area).toBeCloseTo(100 * 100 - 20 * 20, 3);
    for (const t of tris) {
      const cx = (t[0].x + t[1].x + t[2].x) / 3;
      const cy = (t[0].y + t[1].y + t[2].y) / 3;
      expect(inSquare(cx, cy, 10)).toBe(false);
    }
  });

  it('oriente la surface vers le haut et la fusionne en un seul mesh', () => {
    const flat = gridRelief(() => 0);
    const group = buildWater(
      [waterArea({ outer: square(10, -50), holes: [] }), waterArea({ outer: square(10, 50), holes: [] }, 'way/9')],
      flat,
    );
    expect(group.children).toHaveLength(1);
    const normal = (group.children[0] as Mesh).geometry.getAttribute('normal');
    for (let i = 0; i < normal.count; i++) expect(normal.getY(i)).toBeCloseTo(1);
    expect(group.children[0]!.userData).toMatchObject({ category: 'eau', featureCount: 2 });
  });

  it('ignore une surface qui s’effondre à la simplification', () => {
    const sliver = [
      { x: 0, y: 0 },
      { x: 50, y: 0.1 },
      { x: 100, y: 0 },
    ];
    const group = buildWater([waterArea({ outer: sliver, holes: [] })], null);
    expect(group.children).toHaveLength(0);
    expect(group.userData.skipped).toBe(1);
  });
});

describe('buildWater : cours d’eau linéaires', () => {
  it('transforme un cours d’eau sans surface en ruban horizontal en travers', () => {
    const slope = gridRelief((x, y) => 200 + 0.1 * x + 0.3 * y);
    const group = buildWater([waterLine([{ x: -50, y: 0 }, { x: 50, y: 0 }], { width: 4 })], slope);
    const mesh = group.getObjectByName('eau-cours-d-eau');
    const v = vertices(mesh);

    expect(v.length).toBeGreaterThan(0);
    for (const p of v) {
      expect(Math.abs(p.y)).toBeCloseTo(2); // demi-largeur
      // Au niveau du bord le plus haut (nord, y = +2), jamais sous le relief.
      expect(p.altitude).toBeCloseTo(200 + 0.1 * p.x + 0.3 * 2 + OFFSET, 3);
    }
  });

  it('ne double pas un cours d’eau déjà dessiné en surface, ni un cours d’eau enterré', () => {
    const flat = gridRelief(() => 100);
    const group = buildWater(
      [
        waterArea({ outer: square(100), holes: [] }),
        waterLine([{ x: -100, y: 0 }, { x: 100, y: 0 }], { type: 'river' }),
        waterLine([{ x: -100, y: 150 }, { x: 100, y: 150 }], { tunnel: true }),
      ],
      flat,
    );
    expect(group.getObjectByName('eau-cours-d-eau')).toBeUndefined();
    expect(group.userData).toMatchObject({ surfaces: 1, lines: 0, skipped: 2 });
  });
});

describe('waterPlanes : règle unique du plan d’eau', () => {
  it('donne les mêmes plans que l’eau dessinée (surélévation en plus), contour simplifié compris', () => {
    const relief = gridRelief((x, y) => (x === 0 && y === 0 ? 100.4 : inSquare(x, y, 30) ? 100 + (x + y) / 200 : 110));
    const areas = [waterArea({ outer: square(30), holes: [] }), waterArea({ outer: square(10, 80, 80), holes: [] }, 'way/3')];
    const options = { baseAltitude: 50 };
    const planes = waterPlanes(areas, relief, options);
    const group = buildWater(areas, relief, options);
    const levels = group.userData.waterLevels as WaterLevel[];

    expect(planes.map((p) => p.osmId)).toEqual(levels.map((l) => l.osmId));
    planes.forEach((plane, i) => {
      expect(levels[i]!.level).toBeCloseTo(plane.level + OFFSET, 9);
      expect(plane.altitude).toBeCloseTo(plane.level + 50, 9); // repère du relief (NGF)
      expect(plane.polygon.outer.length).toBeGreaterThanOrEqual(3);
    });
  });

  it('pose chaque surface parfaitement à plat, même sur un fond en pente', () => {
    const relief = gridRelief((x, y) => (inSquare(x, y, 40) ? 100 + (x - y) / 40 : 112));
    const group = buildWater([waterArea({ outer: square(40), holes: [] })], relief);
    const altitudes = new Set(vertices(group.getObjectByName('eau-surfaces')).map((p) => p.altitude));
    expect(altitudes.size).toBe(1);
  });

  it('ignore les cours d’eau linéaires', () => {
    expect(waterPlanes([waterLine([{ x: 0, y: 0 }, { x: 50, y: 0 }])], gridRelief(() => 100))).toEqual([]);
  });
});
