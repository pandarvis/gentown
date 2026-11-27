/**
 * Contours d'une union de triangles plans : les triangles d'une facette (sommets soudés,
 * numérotés) deviennent un ou plusieurs anneaux fermés, sans les arêtes intérieures.
 *
 * Méthode : chaque triangle est orienté (sens trigonométrique vu de devant) ; une arête
 * a → b qui a sa jumelle b → a est intérieure et disparaît. Les arêtes restantes forment
 * des cycles (autant d'entrées que de sorties en chaque sommet). Pour les suivre, en un
 * sommet où plusieurs arêtes partent (deux morceaux qui se touchent par un sommet, une
 * cour qui touche le contour), on prend la première arête rencontrée en tournant dans le
 * sens horaire depuis l'arête d'arrivée : chaque anneau reste simple, la surface est
 * toujours à gauche. Contours extérieurs dans le sens trigonométrique, trous dans le sens
 * horaire.
 *
 * Module pur, sans three.js.
 */

/** Point du plan de la facette. */
export interface Point2 {
  readonly x: number;
  readonly y: number;
}

const TWO_PI = 2 * Math.PI;

/**
 * Anneaux du bord d'une union de triangles orientés. `triangles` : numéros de sommets,
 * trois par triangle ; `point(id)` : position du sommet dans le plan de la facette.
 * Renvoie `null` si le bord n'est pas propre (triangles superposés, arête parcourue deux
 * fois dans le même sens, cycle qui ne se ferme pas).
 */
export function boundaryRings(triangles: ArrayLike<number>, point: (id: number) => Point2): number[][] | null {
  // Numéros locaux : clés d'arête compactes (a × n + b).
  const local = new Map<number, number>();
  const ids: number[] = [];
  const corners = new Array<number>(triangles.length);
  for (let i = 0; i < triangles.length; i++) {
    const id = triangles[i]!;
    let l = local.get(id);
    if (l === undefined) {
      l = ids.length;
      local.set(id, l);
      ids.push(id);
    }
    corners[i] = l;
  }
  const n = ids.length;
  const edges = new Set<number>();
  for (let t = 0; t < corners.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = corners[t + k]!;
      const b = corners[t + ((k + 1) % 3)]!;
      if (a === b) return null;
      const twin = b * n + a;
      if (edges.has(twin)) edges.delete(twin);
      else {
        const key = a * n + b;
        if (edges.has(key)) return null; // deux triangles superposés
        edges.add(key);
      }
    }
  }
  if (edges.size === 0) return [];

  const outgoing: number[][] = Array.from({ length: n }, () => []);
  for (const key of edges) outgoing[Math.floor(key / n)]!.push(key % n);
  const used = new Set<number>();

  const nextFrom = (prev: number, cur: number): number => {
    const out = outgoing[cur]!;
    if (out.length === 1) return out[0]!;
    const c = point(ids[cur]!);
    const p = point(ids[prev]!);
    const back = Math.atan2(p.y - c.y, p.x - c.x);
    let best = -1;
    let bestAngle = Infinity;
    for (const w of out) {
      const q = point(ids[w]!);
      // Angle dans le sens horaire, de la direction « retour » à l'arête candidate, dans ]0, 2π].
      let angle = back - Math.atan2(q.y - c.y, q.x - c.x);
      while (angle <= 0) angle += TWO_PI;
      while (angle > TWO_PI) angle -= TWO_PI;
      if (angle < bestAngle) {
        bestAngle = angle;
        best = w;
      }
    }
    return best;
  };

  const rings: number[][] = [];
  for (const startKey of edges) {
    if (used.has(startKey)) continue;
    const start = Math.floor(startKey / n);
    const ring = [start];
    used.add(startKey);
    let prev = start;
    let cur = startKey % n;
    for (let guard = 0; ; guard++) {
      if (guard > edges.size) return null;
      const next = nextFrom(prev, cur);
      const key = cur * n + next;
      if (key === startKey) break;
      if (used.has(key)) return null;
      used.add(key);
      ring.push(cur);
      prev = cur;
      cur = next;
    }
    rings.push(ring.map((l) => ids[l]!));
  }
  return rings;
}

/** Aire signée d'un anneau (positive dans le sens trigonométrique). */
export function ringArea(ring: readonly Point2[]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j]!.x - ring[i]!.x) * (ring[j]!.y + ring[i]!.y);
  }
  return sum / 2;
}

/** Vrai si `p` est strictement à l'intérieur de l'anneau (règle pair-impair). */
export function insideRing(p: Point2, ring: readonly Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Retire d'un anneau les sommets confondus et ceux alignés avec leurs voisins
 * (écart à la droite des voisins sous `tolerance`, même unité que les points). Renvoie
 * `null` si l'anneau fait un aller-retour (pointe d'épaisseur nulle) : polygone
 * dégénéré.
 */
export function simplifyRing<T>(ring: readonly T[], point: (v: T) => Point2, tolerance: number): T[] | null {
  let current = [...ring];
  for (let pass = 0; pass < 4; pass++) {
    const out: T[] = [];
    let changed = false;
    const count = current.length;
    for (let i = 0; i < count; i++) {
      const prev = point(out.length > 0 ? out[out.length - 1]! : current[(i - 1 + count) % count]!);
      const cur = point(current[i]!);
      const next = point(current[(i + 1) % count]!);
      const ax = cur.x - prev.x;
      const ay = cur.y - prev.y;
      const bx = next.x - cur.x;
      const by = next.y - cur.y;
      const la = Math.hypot(ax, ay);
      const lb = Math.hypot(bx, by);
      if (la <= tolerance) {
        changed = true; // sommet confondu avec le précédent
        continue;
      }
      if (lb <= tolerance) {
        out.push(current[i]!);
        continue;
      }
      const cross = ax * by - ay * bx;
      // Distance de `cur` à la droite prev → next, rapportée à la plus longue des deux arêtes.
      if (Math.abs(cross) <= tolerance * Math.max(la, lb)) {
        if (ax * bx + ay * by < 0) return null; // aller-retour
        changed = true;
        continue;
      }
      out.push(current[i]!);
    }
    current = out;
    if (current.length < 3) return current;
    if (!changed) break;
  }
  return current;
}
