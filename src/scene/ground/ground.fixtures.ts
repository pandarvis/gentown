/**
 * Objets OSM et reliefs factices pour les tests du sol (sans réseau ni WebGL).
 */
import type { BufferGeometry, Mesh, Object3D } from 'three';
import { createHeightmap, type Heightmap } from '../../data/terrain';
import type {
  LocalPolygon,
  OsmRoad,
  OsmTree,
  OsmVegetationArea,
  OsmWaterArea,
  OsmWaterLine,
} from '../../data/osm/types';
import { sceneToLocal } from '../../geo/sceneAxes';
import type { LocalPoint } from '../../geo/types';

export function road(line: LocalPoint[], extra: Partial<OsmRoad> = {}): OsmRoad {
  return {
    category: 'route',
    shape: 'ligne',
    osmId: 'way/1',
    tags: { highway: 'residential' },
    type: 'residential',
    width: 6,
    widthSource: 'type',
    bridge: false,
    tunnel: false,
    steps: false,
    layer: 0,
    line,
    ...extra,
  };
}

export function waterArea(polygon: LocalPolygon, osmId = 'way/2'): OsmWaterArea {
  return { category: 'eau', shape: 'surface', osmId, tags: { natural: 'water' }, type: 'river', polygon };
}

export function waterLine(line: LocalPoint[], extra: Partial<OsmWaterLine> = {}): OsmWaterLine {
  return {
    category: 'eau',
    shape: 'ligne',
    osmId: 'way/3',
    tags: { waterway: 'stream' },
    type: 'stream',
    width: 3,
    widthSource: 'type',
    tunnel: false,
    line,
    ...extra,
  };
}

export function vegetationArea(polygon: LocalPolygon): OsmVegetationArea {
  return { category: 'vegetation', shape: 'surface', osmId: 'way/4', tags: { leisure: 'park' }, type: 'park', polygon };
}

export function tree(x: number, y: number, height?: number): OsmTree {
  return {
    category: 'vegetation',
    shape: 'point',
    osmId: `node/${x}_${y}`,
    tags: { natural: 'tree' },
    type: 'tree',
    position: { x, y },
    ...(height === undefined ? {} : { height }),
  };
}

/** Carré centré sur l'origine, de demi-côté `h`, dans le sens demandé. */
export function square(h: number, cx = 0, cy = 0, counterClockwise = true): LocalPoint[] {
  const ring = [
    { x: cx - h, y: cy - h },
    { x: cx + h, y: cy - h },
    { x: cx + h, y: cy + h },
    { x: cx - h, y: cy + h },
  ];
  return counterClockwise ? ring : ring.reverse();
}

/** Grille d'altitudes de 400 m × 400 m au pas de 5 m, centrée sur l'origine. */
export function gridRelief(height: (x: number, y: number) => number, half = 200, step = 5): Heightmap {
  const columns = (2 * half) / step + 1;
  const heights = new Float32Array(columns * columns);
  for (let r = 0; r < columns; r++) {
    for (let c = 0; c < columns; c++) {
      heights[r * columns + c] = height(-half + c * step, half - r * step);
    }
  }
  return createHeightmap({
    bounds: { minX: -half, minY: -half, maxX: half, maxY: half },
    columns,
    rows: columns,
    step,
    heights,
  });
}

/** Sommet d'un mesh, dans le repère local, avec son altitude de scène. */
export interface Vertex {
  readonly x: number;
  readonly y: number;
  readonly altitude: number;
}

export function vertices(mesh: Object3D | undefined): Vertex[] {
  if (!mesh) throw new Error('Mesh absent.');
  const geometry = (mesh as Mesh<BufferGeometry>).geometry;
  const position = geometry.getAttribute('position');
  const out: Vertex[] = [];
  for (let i = 0; i < position.count; i++) {
    const { point, altitude } = sceneToLocal({ x: position.getX(i), y: position.getY(i), z: position.getZ(i) });
    out.push({ x: point.x, y: point.y, altitude });
  }
  return out;
}

/** Triangles d'un mesh (trois sommets chacun). */
export function triangles(mesh: Object3D | undefined): [Vertex, Vertex, Vertex][] {
  const v = vertices(mesh);
  const out: [Vertex, Vertex, Vertex][] = [];
  for (let i = 0; i + 2 < v.length; i += 3) out.push([v[i]!, v[i + 1]!, v[i + 2]!]);
  return out;
}

/** Aire au sol (projetée) d'un triangle, en m². */
export function planArea([a, b, c]: readonly [Vertex, Vertex, Vertex]): number {
  return Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
}
