/**
 * Comblement des nœuds « sans donnée » (`NaN`) d'une grille d'altitudes.
 *
 * Le trou est rempli de proche en proche depuis ses bords : à chaque passe, chaque nœud
 * sans donnée qui touche un nœud connu (8 voisins) prend la moyenne de ses voisins connus.
 * Une moyenne reste entre le minimum et le maximum de ses voisins : le comblement ne crée
 * ni trou ni pic, et un trou isolé dans une pente régulière retrouve la pente.
 */
import type { HeightmapData } from '../../data/terrain';

/** Altitude donnée à toute la grille quand aucun nœud n'a de donnée (m). */
export const TERRAIN_NO_DATA_ELEVATION = 0;

/** Décalages (colonne, ligne) des 8 voisins d'un nœud. */
const NEIGHBOURS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];

/**
 * Copie des altitudes de `map` où chaque `NaN` est comblé. Si aucun nœud n'a de donnée,
 * toute la grille vaut `fallback`. Ne modifie pas `map`.
 */
export function fillNoData(
  map: Pick<HeightmapData, 'columns' | 'rows' | 'heights'>,
  fallback: number = TERRAIN_NO_DATA_ELEVATION,
): Float32Array {
  const { columns, rows } = map;
  const out = Float32Array.from(map.heights);

  let missing = 0;
  for (const h of out) if (Number.isNaN(h)) missing++;
  if (missing === 0) return out;
  if (missing === out.length) return out.fill(fallback);

  /** Appelle `visit` pour chaque voisin (dans la grille) du nœud `index`. */
  const forEachNeighbour = (index: number, visit: (neighbour: number) => void): void => {
    const c = index % columns;
    const r = (index - c) / columns;
    for (const [dc, dr] of NEIGHBOURS) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc >= 0 && nc < columns && nr >= 0 && nr < rows) visit(nr * columns + nc);
    }
  };

  // Front de départ : nœuds sans donnée qui touchent un nœud connu.
  const queued = new Uint8Array(out.length);
  let front: number[] = [];
  for (let i = 0; i < out.length; i++) {
    if (!Number.isNaN(out[i]!)) continue;
    let touchesData = false;
    forEachNeighbour(i, (n) => {
      if (!Number.isNaN(out[n]!)) touchesData = true;
    });
    if (touchesData) {
      front.push(i);
      queued[i] = 1;
    }
  }

  while (front.length > 0) {
    // Toutes les valeurs d'une passe sont calculées avant d'être écrites : le résultat
    // ne dépend pas de l'ordre de parcours (pas de dérive vers un côté du trou).
    const values = front.map((i) => {
      let sum = 0;
      let count = 0;
      forEachNeighbour(i, (n) => {
        const h = out[n]!;
        if (!Number.isNaN(h)) {
          sum += h;
          count++;
        }
      });
      return sum / count;
    });
    front.forEach((i, k) => {
      out[i] = values[k]!;
    });

    const next: number[] = [];
    for (const i of front) {
      forEachNeighbour(i, (n) => {
        if (queued[n] === 0 && Number.isNaN(out[n]!)) {
          queued[n] = 1;
          next.push(n);
        }
      });
    }
    front = next;
  }
  return out;
}
