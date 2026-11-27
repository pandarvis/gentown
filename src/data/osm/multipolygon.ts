/**
 * Assemblage des anneaux d'une relation multipolygone OSM.
 *
 * Dans OSM, une grande surface (le Tarn, un bois) est une relation `type=multipolygon`
 * dont les membres sont des chemins : chaque anneau, extérieur ou intérieur (îlot, trou),
 * peut être découpé en plusieurs chemins, dans n'importe quel ordre et n'importe quel sens.
 * On les recoud bout à bout par leurs nœuds communs jusqu'à refermer chaque anneau.
 *
 * Les rôles `outer` / `inner` ne servent pas ici : ils sont souvent faux ou absents.
 * L'orientation de chaque anneau est déduite plus tard de son imbrication
 * (voir `orientByNesting`), comme le fait le rendu d'openstreetmap.org.
 */
import type { LocalPoint } from '../../geo/types';
import { orientRing, ringInside } from './geometry';

/** Chemin membre, réduit à la suite de ses identifiants de nœuds. */
export interface MemberWay {
  readonly id: number;
  readonly nodes: readonly number[];
}

export interface AssembledRings {
  /** Anneaux fermés, en identifiants de nœuds (le premier est répété à la fin). */
  readonly rings: number[][];
  /** Pour chaque anneau de `rings`, les chemins qui le composent. */
  readonly ringWays: number[][];
  /** Chemins qui n'ont pas pu être refermés en anneau (membre manquant, erreur de saisie). */
  readonly unclosedWays: number[];
}

/**
 * Recoud les chemins en anneaux fermés. Un chemin déjà fermé est un anneau à lui seul ;
 * les autres sont raccordés par leurs extrémités, retournés au besoin.
 */
export function assembleRings(ways: readonly MemberWay[]): AssembledRings {
  const pool = ways.filter((w) => w.nodes.length >= 2).map((w) => ({ id: w.id, nodes: [...w.nodes] }));
  const rings: number[][] = [];
  const ringWays: number[][] = [];
  const unclosedWays: number[] = [];

  while (pool.length > 0) {
    const first = pool.shift()!;
    const ring = first.nodes;
    const members = [first.id];
    while (ring[0] !== ring[ring.length - 1]) {
      const tail = ring[ring.length - 1];
      const index = pool.findIndex((w) => w.nodes[0] === tail || w.nodes[w.nodes.length - 1] === tail);
      if (index < 0) break;
      const [next] = pool.splice(index, 1);
      const nodes = next!.nodes[0] === tail ? next!.nodes : [...next!.nodes].reverse();
      ring.push(...nodes.slice(1));
      members.push(next!.id);
    }
    if (ring.length >= 4 && ring[0] === ring[ring.length - 1]) {
      rings.push(ring);
      ringWays.push(members);
    } else {
      unclosedWays.push(...members);
    }
  }
  return { rings, ringWays, unclosedWays };
}

/**
 * Oriente des anneaux selon leur profondeur d'imbrication : profondeur paire
 * (extérieur, îlot dans un trou) dans le sens trigonométrique, impaire (trou) dans le
 * sens horaire. Anneaux ouverts en entrée comme en sortie.
 */
export function orientByNesting(rings: readonly (readonly LocalPoint[])[]): LocalPoint[][] {
  const depths = nestingDepths(rings);
  return rings.map((ring, i) => orientRing(ring, depths[i]! % 2 === 0));
}

/** Profondeur d'imbrication de chaque anneau : nombre d'autres anneaux qui le contiennent. */
export function nestingDepths(rings: readonly (readonly LocalPoint[])[]): number[] {
  return rings.map((ring, i) => {
    let depth = 0;
    rings.forEach((other, j) => {
      if (j !== i && ringInside(ring, other)) depth++;
    });
    return depth;
  });
}
