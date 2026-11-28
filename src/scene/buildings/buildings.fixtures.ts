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

/**
 * Arêtes du maillage d'un mesh de bâtiments qui ne sont bordées que d'un côté, bâtiment
 * par bâtiment, hors du dessous (à l'altitude `baseY` de la scène, jamais construit) :
 * 0 pour des volumes fermés. Une jonction en T (un sommet posé au milieu de l'arête d'en
 * face, géométriquement sans fente) n'est pas une ouverture. Sommets comparés au dixième
 * de millimètre.
 */
export function openEdgeCount(
  mesh: { geometry: { getAttribute(name: string): { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number } }; userData: { triangleStarts?: Uint32Array } },
  baseY: number,
): number {
  const position = mesh.geometry.getAttribute('position');
  const starts = mesh.userData.triangleStarts ?? Uint32Array.from([0, position.count / 3]);
  const q = (v: number): number => Math.round(v * 1e4);
  type P = readonly [number, number, number];
  const keyOf = (p: P): string => p.join(',');
  let open = 0;
  for (let b = 0; b + 1 < starts.length; b++) {
    const edges = new Map<string, { a: P; b: P; n: number }>();
    const addEdge = (a: P, c: P): void => {
      const backward = `${keyOf(c)}>${keyOf(a)}`;
      const back = edges.get(backward);
      if (back && back.n > 0) {
        back.n--;
        return;
      }
      const forward = `${keyOf(a)}>${keyOf(c)}`;
      const entry = edges.get(forward);
      if (entry) entry.n++;
      else edges.set(forward, { a, b: c, n: 1 });
    };
    for (let t = starts[b]! * 3; t < starts[b + 1]! * 3; t += 3) {
      for (let k = 0; k < 3; k++) {
        const i = t + k;
        const j = t + ((k + 1) % 3);
        const a: P = [q(position.getX(i)), q(position.getY(i)), q(position.getZ(i))];
        const c: P = [q(position.getX(j)), q(position.getY(j)), q(position.getZ(j))];
        if (Math.abs(position.getY(i) - baseY) < 1e-3 && Math.abs(position.getY(j) - baseY) < 1e-3) continue;
        if (keyOf(a) === keyOf(c)) continue;
        addEdge(a, c);
      }
    }
    // Jonctions en T : chaque arête restée seule est coupée aux sommets posés dessus, puis on recompte.
    const loose = [...edges.values()].filter((e) => e.n > 0);
    if (loose.length === 0) continue;
    const vertices = new Map<string, P>();
    for (const e of loose) {
      vertices.set(keyOf(e.a), e.a);
      vertices.set(keyOf(e.b), e.b);
    }
    edges.clear();
    for (const e of loose) {
      const d = [e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2]] as const;
      const length2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
      const cuts: { r: number; p: P }[] = [];
      for (const p of vertices.values()) {
        const w = [p[0] - e.a[0], p[1] - e.a[1], p[2] - e.a[2]] as const;
        const r = (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / length2;
        if (r <= 1e-9 || r >= 1 - 1e-9) continue;
        const off = Math.hypot(w[0] - r * d[0], w[1] - r * d[1], w[2] - r * d[2]);
        if (off < 2) cuts.push({ r, p }); // à 0,2 mm près
      }
      cuts.sort((u, v) => u.r - v.r);
      const chain = [e.a, ...cuts.map((c) => c.p), e.b];
      for (let n = 0; n < e.n; n++) for (let k = 0; k + 1 < chain.length; k++) addEdge(chain[k]!, chain[k + 1]!);
    }
    for (const e of edges.values()) open += e.n;
  }
  return open;
}
