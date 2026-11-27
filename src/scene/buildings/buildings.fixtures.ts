/**
 * Bâtiments et reliefs fabriqués pour les tests de la 3D, sans réseau.
 */
import { footprintArea, footprintBounds } from '../../data/buildings/geometry';
import type { Building, FootprintPolygon, Ring } from '../../data/buildings';
import { createHeightmap, type Heightmap } from '../../data/terrain';
import type { LocalBBox, LocalPoint } from '../../geo/types';

/** Rectangle dans le sens trigonométrique (contour), ou horaire avec `clockwise`. */
export function rect(minX: number, minY: number, maxX: number, maxY: number, clockwise = false): Ring {
  const ring: LocalPoint[] = [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
  return clockwise ? ring.reverse() : ring;
}

/** Bâtiment minimal : emprise donnée, 10 m de haut, catégorie maison, sans altitudes IGN. */
export function makeBuilding(
  footprint: readonly FootprintPolygon[],
  overrides: Partial<Omit<Building, 'footprint'>> = {},
): Building {
  return {
    id: 'BATIMENT_TEST',
    footprint,
    bounds: footprintBounds(footprint),
    area: footprintArea(footprint),
    height: 10,
    heightEstimated: false,
    heightSource: 'bdtopo',
    altitudes: { groundMin: null, groundMax: null, roofMin: null, roofMax: null },
    floors: null,
    nature: null,
    usage1: null,
    usage2: null,
    lightweight: false,
    category: 'maison',
    ...overrides,
  };
}

/** Relief défini par une fonction `altitude(x, y)`, échantillonnée au pas `step` sur `bounds`. */
export function heightmapFrom(bounds: LocalBBox, step: number, altitude: (x: number, y: number) => number): Heightmap {
  const columns = Math.round((bounds.maxX - bounds.minX) / step) + 1;
  const rows = Math.round((bounds.maxY - bounds.minY) / step) + 1;
  const heights = new Float32Array(columns * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      heights[r * columns + c] = altitude(bounds.minX + c * step, bounds.maxY - r * step);
    }
  }
  return createHeightmap({
    bounds: { minX: bounds.minX, minY: bounds.minY, maxX: bounds.minX + (columns - 1) * step, maxY: bounds.maxY },
    columns,
    rows,
    step,
    heights,
  });
}

/** Relief plat à l'altitude `altitude`, de -2 km à +2 km. */
export function flatHeightmap(altitude: number): Heightmap {
  return heightmapFrom({ minX: -2000, minY: -2000, maxX: 2000, maxY: 2000 }, 500, () => altitude);
}

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Ville synthétique de `count` bâtiments sur un carré de `size` m de côté : îlots de
 * maisons et d'immeubles aux contours bruités (sommets en trop, comme la BD TOPO),
 * quelques cours intérieures, quelques monuments.
 */
export function syntheticCity(count: number, size: number, seed = 1): Building[] {
  const rand = random(seed);
  const buildings: Building[] = [];
  const side = Math.ceil(Math.sqrt(count));
  const cell = size / side;
  for (let i = 0; i < count; i++) {
    const cx = -size / 2 + ((i % side) + 0.5) * cell;
    const cy = -size / 2 + (Math.floor(i / side) + 0.5) * cell;
    const w = cell * (0.4 + rand() * 0.45);
    const h = cell * (0.4 + rand() * 0.45);
    const angle = rand() * Math.PI;
    const courtyard = i % 40 === 0;
    const outer = noisyRect(cx, cy, w, h, angle, rand, false);
    const holes = courtyard ? [noisyRect(cx, cy, w * 0.4, h * 0.4, angle, rand, true)] : [];
    const kind = i % 97 === 0 ? 'monument' : i % 3 === 0 ? 'immeuble' : i % 11 === 0 ? 'autre' : 'maison';
    buildings.push(
      makeBuilding([{ outer, holes }], {
        id: `BATIMENT${String(i).padStart(16, '0')}`,
        category: kind,
        height: kind === 'maison' ? 4 + rand() * 4 : 8 + rand() * 20,
      }),
    );
  }
  return buildings;
}

/** Rectangle tourné dont chaque côté porte des sommets presque alignés (bruit < 0,3 m). */
function noisyRect(
  cx: number,
  cy: number,
  w: number,
  h: number,
  angle: number,
  rand: () => number,
  clockwise: boolean,
): Ring {
  const corners = [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ] as const;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const ring: LocalPoint[] = [];
  for (let k = 0; k < 4; k++) {
    const [ax, ay] = corners[k]!;
    const [bx, by] = corners[(k + 1) % 4]!;
    const steps = 1 + Math.floor(rand() * 5);
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      // Bruit vers l'intérieur seulement, pour rester simple.
      const n = s === 0 ? 0 : rand() * 0.3;
      const nx = -(by - ay);
      const ny = bx - ax;
      const len = Math.hypot(nx, ny);
      const x = ax + (bx - ax) * t + (nx / len) * n;
      const y = ay + (by - ay) * t + (ny / len) * n;
      ring.push({ x: cx + x * cos - y * sin, y: cy + x * sin + y * cos });
    }
  }
  return clockwise ? ring.reverse() : ring;
}
