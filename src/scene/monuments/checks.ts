/**
 * Contrôles géométriques des volumes low poly (tests des monuments) : volume fermé,
 * normales vers l'extérieur (volume positif), facettes planes.
 *
 * Module pur : ni DOM ni WebGL.
 */
import type { Facet, LocalPoint3 } from '../buildings/types';

/** Tolérance (m) pour confondre deux sommets. */
const KEY_PRECISION_M = 1e-6;

function key(p: LocalPoint3): string {
  const r = (v: number): number => Math.round(v / KEY_PRECISION_M);
  return `${r(p.x)},${r(p.y)},${r(p.z)}`;
}

function* triangles(facets: readonly Facet[]): Generator<[LocalPoint3, LocalPoint3, LocalPoint3]> {
  for (const { triangles: t } of facets) {
    for (let i = 0; i + 2 < t.length; i += 3) yield [t[i]!, t[i + 1]!, t[i + 2]!];
  }
}

/**
 * Arêtes orientées sans arête opposée : vide si le volume est fermé et bien orienté
 * (chaque arête a → b d'un triangle est parcourue b → a par exactement un autre).
 */
export function openEdges(facets: readonly Facet[]): string[] {
  const count = new Map<string, number>();
  for (const tri of triangles(facets)) {
    for (let i = 0; i < 3; i++) {
      const edge = `${key(tri[i]!)}>${key(tri[(i + 1) % 3]!)}`;
      count.set(edge, (count.get(edge) ?? 0) + 1);
    }
  }
  const open: string[] = [];
  for (const [edge, n] of count) {
    const [a, b] = edge.split('>');
    if ((count.get(`${b}>${a}`) ?? 0) !== n) open.push(edge);
  }
  return open;
}

/** Vrai si les facettes forment un volume fermé, bien orienté. */
export function isClosed(facets: readonly Facet[]): boolean {
  return openEdges(facets).length === 0;
}

/** Volume signé (m³, théorème de la divergence) : positif si les normales regardent dehors. */
export function signedVolume(facets: readonly Facet[]): number {
  let six = 0;
  for (const [a, b, c] of triangles(facets)) {
    six += a.x * (b.y * c.z - b.z * c.y) - a.y * (b.x * c.z - b.z * c.x) + a.z * (b.x * c.y - b.y * c.x);
  }
  return six / 6;
}

/** Plus grand écart (m) d'un sommet d'une facette au plan de son premier triangle. */
export function facetPlanarityError(facet: Facet): number {
  const t = facet.triangles;
  if (t.length < 3) return 0;
  const [a, b, c] = [t[0]!, t[1]!, t[2]!];
  const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
  const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz);
  if (length === 0) return Infinity;
  let worst = 0;
  for (const p of t) {
    const d = Math.abs((p.x - a.x) * nx + (p.y - a.y) * ny + (p.z - a.z) * nz) / length;
    if (d > worst) worst = d;
  }
  return worst;
}
