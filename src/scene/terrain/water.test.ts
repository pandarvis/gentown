import { describe, expect, it } from 'vitest';
import { createHeightmap, type Heightmap } from '../../data/terrain';
import type { LocalPoint } from '../../geo/types';
import { buildTerrain, type TerrainMesh, type TerrainMeshOptions } from './buildTerrain';
import { segmentTouchesTriangle, TERRAIN_WATER_DEPTH_M, type TerrainWaterSurface } from './water';

const BOUNDS = { minX: -160, minY: -160, maxX: 160, maxY: 160 };
const LEVEL = 100;
const FLOOR = LEVEL - TERRAIN_WATER_DEPTH_M;

/** Relief au pas de 5 m, altitude `f(x, y)` en chaque nœud. */
function heightmap(f: (x: number, y: number) => number, step = 5): Heightmap {
  const columns = Math.round((BOUNDS.maxX - BOUNDS.minX) / step) + 1;
  const rows = Math.round((BOUNDS.maxY - BOUNDS.minY) / step) + 1;
  const heights = new Float32Array(columns * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) heights[r * columns + c] = f(BOUNDS.minX + c * step, BOUNDS.maxY - r * step);
  }
  return createHeightmap({ bounds: BOUNDS, columns, rows, step, heights });
}

/**
 * Rivière en biais, contour hors de la grille, avec une île : de l'ouest au sud-est,
 * environ 40 m de large.
 */
const RIVER: TerrainWaterSurface['polygon'] = {
  outer: [
    { x: -163, y: 41.3 },
    { x: -61.7, y: 22.9 },
    { x: 12.4, y: -17.2 },
    { x: 87.1, y: -68.6 },
    { x: 163, y: -101.8 },
    { x: 163, y: -147.3 },
    { x: 71.6, y: -108.1 },
    { x: -3.3, y: -57.9 },
    { x: -77.2, y: -18.4 },
    { x: -163, y: -1.7 },
  ],
  holes: [
    [
      { x: -40.2, y: -10.6 },
      { x: -21.9, y: -19.7 },
      { x: -28.8, y: -25.1 },
      { x: -47.4, y: -16.3 },
    ],
  ],
};

function insideRing(p: LocalPoint, ring: readonly LocalPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const inRiver = (p: LocalPoint): boolean => insideRing(p, RIVER.outer) && !RIVER.holes.some((h) => insideRing(p, h));

function distanceToRiver(p: LocalPoint): number {
  let d = Infinity;
  for (const ring of [RIVER.outer, ...RIVER.holes]) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
      d = Math.min(d, Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y));
    }
  }
  return d;
}

/**
 * Vallée : fond de rivière bruité à 99,5–100,5 m, chaussée en biais qui monte à 103 m au
 * milieu du lit, berges qui montent de 8 m sur 15 m, île à 104 m, coteaux au-delà.
 */
const valley = (x: number, y: number): number => {
  const p = { x, y };
  const d = distanceToRiver(p);
  const noise = 0.5 * Math.sin(x * 1.7) * Math.cos(y * 2.3);
  if (RIVER.holes.some((h) => insideRing(p, h))) return 104;
  if (inRiver(p)) return (Math.abs(x - y - 10) < 6 ? 103 : 100) + noise;
  return 100 + Math.min(8, (d * 8) / 15) + 0.02 * (x + y) + noise;
};

type Vertex = { x: number; y: number; h: number };

function triangles(mesh: TerrainMesh): [Vertex, Vertex, Vertex][] {
  const position = mesh.geometry.getAttribute('position');
  const vertex = (i: number): Vertex => ({ x: position.getX(i), y: -position.getZ(i), h: position.getY(i) });
  const result: [Vertex, Vertex, Vertex][] = [];
  for (let i = 0; i < position.count; i += 3) result.push([vertex(i), vertex(i + 1), vertex(i + 2)]);
  return result;
}

const signedArea = ([a, b, c]: readonly Vertex[]): number =>
  ((b!.x - a!.x) * (c!.y - a!.y) - (b!.y - a!.y) * (c!.x - a!.x)) / 2;

/** Altitude du maillage aux points d'une grille de `spacing` m (barycentrique dans chaque triangle). */
function sampleMesh(mesh: TerrainMesh, spacing: number): Map<string, { p: LocalPoint; h: number }> {
  const samples = new Map<string, { p: LocalPoint; h: number }>();
  for (const [a, b, c] of triangles(mesh)) {
    const d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    if (Math.abs(d) < 1e-9) continue;
    const x0 = Math.ceil(Math.min(a.x, b.x, c.x) / spacing);
    const x1 = Math.floor(Math.max(a.x, b.x, c.x) / spacing);
    const y0 = Math.ceil(Math.min(a.y, b.y, c.y) / spacing);
    const y1 = Math.floor(Math.max(a.y, b.y, c.y) / spacing);
    for (let i = x0; i <= x1; i++) {
      for (let j = y0; j <= y1; j++) {
        const x = i * spacing;
        const y = j * spacing;
        const l1 = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / d;
        const l2 = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / d;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
        samples.set(`${i},${j}`, { p: { x, y }, h: l1 * a.h + l2 * b.h + l3 * c.h });
      }
    }
  }
  return samples;
}

const relief = heightmap(valley);
const water: TerrainWaterSurface[] = [{ polygon: RIVER, level: LEVEL }];
const build = (options: TerrainMeshOptions = {}): TerrainMesh => buildTerrain(relief, { water, ...options });

describe('buildTerrain : terrain creusé sous l’eau', () => {
  it('sans creusement, le relief de la vallée perce bien le plan d’eau (chaussée, bruit)', () => {
    const plain = buildTerrain(relief);
    const above = [...sampleMesh(plain, 1).values()].filter((s) => inRiver(s.p) && s.h > LEVEL);
    expect(above.length).toBeGreaterThan(500);
  });

  it('aucun sommet du terrain dans la surface n’est au-dessus de `level − depth`', () => {
    const vertices = triangles(build()).flat();
    const inside = vertices.filter((v) => inRiver(v));
    expect(inside.length).toBeGreaterThan(100);
    for (const v of inside) expect(v.h).toBeLessThanOrEqual(FLOOR + 1e-4);
  });

  it('aucun point du terrain dans la surface ne dépasse le plan d’eau (échantillons au mètre)', () => {
    let count = 0;
    for (const { p, h } of sampleMesh(build(), 1).values()) {
      if (!inRiver(p)) continue;
      count++;
      expect(h).toBeLessThanOrEqual(FLOOR + 1e-3);
    }
    expect(count).toBeGreaterThan(10_000);
  });

  it('garde l’île à sec et le fond plus bas que le plancher', () => {
    const samples = [...sampleMesh(build(), 1).values()];
    const island = samples.filter((s) => insideRing(s.p, RIVER.holes[0]!) && distanceToRiver(s.p) > 3);
    expect(island.length).toBeGreaterThan(0);
    for (const s of island) expect(s.h).toBeGreaterThan(LEVEL);
    expect(Math.min(...samples.map((s) => s.h))).toBeLessThan(FLOOR - 0.2);
  });

  it('ne touche pas au terrain loin de l’eau', () => {
    const key = (t: readonly Vertex[]) =>
      t
        .map((v) => `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.h.toFixed(3)}`)
        .sort()
        .join(' ');
    // La cellule de base fait 20 m : l'affinage le long du contour peut s'étendre d'une
    // cellule voisine au-delà de la bande, d'où 50 m.
    const far = (t: readonly Vertex[]) => t.every((v) => distanceToRiver(v) > 50);
    const before = new Set(triangles(buildTerrain(relief)).filter(far).map(key));
    const after = new Set(triangles(build()).filter(far).map(key));
    expect(before.size).toBeGreaterThan(200);
    expect(after).toEqual(before);
  });

  it('hors de l’eau, les nœuds du maillage gardent l’altitude du relief', () => {
    for (const v of triangles(build()).flat()) {
      if (inRiver(v) || distanceToRiver(v) < 1e-6) continue;
      const onNode = Math.abs(v.x / 5 - Math.round(v.x / 5)) < 1e-6 && Math.abs(v.y / 5 - Math.round(v.y / 5)) < 1e-6;
      if (onNode) expect(v.h).toBeCloseTo(relief.heightAt(v.x, v.y), 3);
    }
  });

  it('pose des sommets sur le contour : aucun triangle n’est à cheval sur la berge', () => {
    // Chaque triangle qui touche une arête du contour est tout entier d'un côté de sa droite.
    let touching = 0;
    for (const t of triangles(build())) {
      for (const ring of [RIVER.outer, ...RIVER.holes]) {
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length]!;
          if (!segmentTouchesTriangle(a, b, t)) return;
          touching++;
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          const sides = t.map((v) => ((b.x - a.x) * (v.y - a.y) - (b.y - a.y) * (v.x - a.x)) / len);
          expect(Math.min(...sides) >= -1e-3 || Math.max(...sides) <= 1e-3).toBe(true);
        });
      }
    }
    expect(touching).toBeGreaterThan(100);
  });

  it('couvre l’emprise sans trou ni recouvrement, normales vers le haut', () => {
    const tris = triangles(build());
    let area = 0;
    for (const t of tris) {
      const s = signedArea(t);
      expect(s).toBeGreaterThan(0); // sens direct vu du dessus
      area += s;
    }
    expect(area).toBeCloseTo((BOUNDS.maxX - BOUNDS.minX) * (BOUNDS.maxY - BOUNDS.minY), 3);
  });

  it('n’a pas de fissure : chaque point du contour d’un triangle a la même altitude des deux côtés', () => {
    // Pour chaque côté d'un triangle, l'altitude en son milieu est la même pour le maillage
    // (pris au point légèrement à gauche et à droite) : pas de marche verticale.
    const samples = (mesh: TerrainMesh) => {
      const tris = triangles(mesh);
      const at = (p: LocalPoint): number | null => {
        for (const [a, b, c] of tris) {
          const d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
          const l1 = ((b.y - c.y) * (p.x - c.x) + (c.x - b.x) * (p.y - c.y)) / d;
          const l2 = ((c.y - a.y) * (p.x - c.x) + (a.x - c.x) * (p.y - c.y)) / d;
          const l3 = 1 - l1 - l2;
          if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) return l1 * a.h + l2 * b.h + l3 * c.h;
        }
        return null;
      };
      return { tris, at };
    };
    const { tris, at } = samples(build());
    let checked = 0;
    for (const t of tris) {
      if (distanceToRiver(t[0]) > 10) continue;
      for (let i = 0; i < 3; i++) {
        const a = t[i]!;
        const b = t[(i + 1) % 3]!;
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 0.05) continue;
        const nx = -(b.y - a.y) / len;
        const ny = (b.x - a.x) / len;
        const left = at({ x: m.x + nx * 1e-4, y: m.y + ny * 1e-4 });
        const right = at({ x: m.x - nx * 1e-4, y: m.y - ny * 1e-4 });
        if (left === null || right === null) continue; // bord de l'emprise
        expect(Math.abs(left - right)).toBeLessThan(1e-2);
        checked++;
      }
      if (checked > 600) break;
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('affine le maillage le long du contour, sans exploser le nombre de triangles', () => {
    const everywhere = triangles(buildTerrain(relief, { maxError: 0 })).length; // tout au pas fin
    const coarse = triangles(build({ refineAlongWater: false })).length;
    const fine = build();
    const fineTris = triangles(fine);
    expect(fineTris.length).toBeGreaterThan(coarse);
    expect(fineTris.length).toBeLessThan(everywhere / 2);
    // Près du contour, plus aucun grand triangle : au plus un triangle fin (5 m de côté).
    for (const t of fineTris) {
      const touches = [RIVER.outer, ...RIVER.holes].some((ring) =>
        ring.some((p, i) => segmentTouchesTriangle(p, ring[(i + 1) % ring.length]!, t)),
      );
      if (!touches) continue;
      for (let i = 0; i < 3; i++) {
        const a = t[i]!;
        const b = t[(i + 1) % 3]!;
        expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThanOrEqual(5 * Math.SQRT2 + 1e-6);
      }
    }
  });

  it('respecte une profondeur choisie et refuse une profondeur invalide', () => {
    for (const v of triangles(build({ waterDepth: 2 })).flat()) {
      if (inRiver(v)) expect(v.h).toBeLessThanOrEqual(LEVEL - 2 + 1e-4);
    }
    expect(() => build({ waterDepth: -1 })).toThrow(RangeError);
  });

  it('applique l’exagération verticale après le creusement', () => {
    for (const v of triangles(build({ verticalExaggeration: 2 })).flat()) {
      if (inRiver(v)) expect(v.h).toBeLessThanOrEqual(2 * FLOOR + 1e-3);
    }
  });
});

describe('segmentTouchesTriangle', () => {
  const t = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 0, y: 10 },
  ] as const;
  it('détecte un segment qui traverse, qui part de l’intérieur ou qui touche un côté', () => {
    expect(segmentTouchesTriangle({ x: -5, y: 2 }, { x: 15, y: 2 }, t)).toBe(true);
    expect(segmentTouchesTriangle({ x: 1, y: 1 }, { x: 2, y: 2 }, t)).toBe(true);
    expect(segmentTouchesTriangle({ x: 5, y: -5 }, { x: 5, y: 0 }, t)).toBe(true);
    expect(segmentTouchesTriangle({ x: 20, y: 20 }, { x: 30, y: 20 }, t)).toBe(false);
    expect(segmentTouchesTriangle({ x: 6, y: 6 }, { x: 20, y: 0 }, t)).toBe(false);
  });
});
