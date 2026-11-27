/**
 * Triangulation adaptative d'une grille d'altitudes en triangles rectangles emboîtés
 * (RTIN, « right-triangulated irregular network »), sans fissure.
 *
 * La grille fine est découpée en cellules carrées de `2^levels` pas. Chaque cellule donne
 * au moins deux triangles (maillage régulier de base). Un triangle est coupé en deux par
 * le milieu de son hypoténuse quand, en ce milieu, le relief s'écarte de plus de
 * `maxError` mètres de la droite qui joint les extrémités : là où la pente change
 * (berges, talus), le maillage s'affine jusqu'au pas de la grille fine ; ailleurs il reste
 * à la résolution de base.
 *
 * Sans fissure (pas de « T ») : l'erreur d'un sommet est le maximum de son propre écart
 * et des erreurs des sommets qu'il commande, calculé niveau par niveau sur toute la grille
 * à la fois ; deux triangles qui partagent une hypoténuse sont donc coupés ensemble, et
 * avec eux tous leurs ancêtres.
 *
 * Indices : ligne 0 au nord, colonne 0 à l'ouest, nœud `r · columns + c` (comme `Heightmap`).
 */

/** Grille fine d'altitudes (sans `NaN`), ligne 0 au nord. */
export interface FineGrid {
  /** Nombre de nœuds d'ouest en est : `cellsX · 2^levels + 1`. */
  readonly columns: number;
  /** Nombre de nœuds du nord au sud : `cellsY · 2^levels + 1`. */
  readonly rows: number;
  readonly heights: Float32Array;
}

/** Nombre maximal de niveaux d'affinage (au-delà, la cellule de base est 128 fois le pas fin). */
export const RTIN_MAX_LEVELS = 6;

type Visit = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, depth: number) => void;

/**
 * Triangule `grid` : renvoie les indices des nœuds, trois par triangle. Les triangles
 * tournent dans le sens direct vu du dessus, nord en haut (normale vers le haut).
 *
 * @param levels nombre de niveaux d'affinage : la cellule de base fait `2^levels` pas fins ;
 *   `0` donne le maillage régulier de la grille.
 * @param maxError écart toléré (m) entre le maillage et la grille fine ; `Infinity` : jamais
 *   d'affinage.
 * @param forced nœuds marqués (`1`) autour desquels le maillage descend jusqu'au pas fin
 *   quel que soit le relief (contours de l'eau, voir `water.ts`) ; sans effet si
 *   `maxError` vaut `Infinity`.
 */
export function triangulateGrid(
  grid: FineGrid,
  levels: number,
  maxError: number,
  forced?: Uint8Array,
): Uint32Array {
  const { columns, rows, heights } = grid;
  if (!Number.isInteger(levels) || levels < 0 || levels > RTIN_MAX_LEVELS) {
    throw new RangeError(`Niveaux d'affinage invalides : ${levels} (de 0 à ${RTIN_MAX_LEVELS}).`);
  }
  if (!(maxError >= 0)) {
    throw new RangeError(`Écart toléré invalide : ${maxError}.`);
  }
  const size = 1 << levels;
  const cellsX = (columns - 1) / size;
  const cellsY = (rows - 1) / size;
  if (!Number.isInteger(cellsX) || !Number.isInteger(cellsY) || cellsX < 1 || cellsY < 1) {
    throw new RangeError(`Grille ${columns} × ${rows} incompatible avec des cellules de ${size} pas.`);
  }
  if (heights.length !== columns * rows) {
    throw new RangeError(`Grille fine : ${heights.length} valeurs pour ${columns} × ${rows} nœuds.`);
  }
  if (forced && forced.length !== columns * rows) {
    throw new RangeError(`Nœuds forcés : ${forced.length} valeurs pour ${columns} × ${rows} nœuds.`);
  }

  // Profondeur 0 : les deux moitiés d'une cellule (hypoténuse = diagonale de la cellule).
  // Les triangles de profondeur `maxDepth` ont des côtés d'un pas fin : on ne les coupe plus.
  const maxDepth = 2 * levels;

  /** Parcourt les deux triangles de chaque cellule ; `descend` décide de la suite. */
  const forEachCellTriangle = (visit: Visit): void => {
    for (let j = 0; j < cellsY; j++) {
      for (let i = 0; i < cellsX; i++) {
        const x0 = i * size;
        const y0 = j * size;
        const x1 = x0 + size;
        const y1 = y0 + size;
        // Diagonales alternées en damier : pas de direction privilégiée dans le maillage.
        if ((i + j) % 2 === 0) {
          visit(x0, y0, x1, y1, x1, y0, 0);
          visit(x1, y1, x0, y0, x0, y1, 0);
        } else {
          visit(x1, y0, x0, y1, x0, y0, 0);
          visit(x0, y1, x1, y0, x1, y1, 0);
        }
      }
    }
  };

  /**
   * Triangle (a, b, c) : hypoténuse a–b, angle droit en c. Ses enfants ont pour sommet
   * d'angle droit le milieu m de a–b : (a, c, m) et (c, b, m).
   */
  const errors = new Float32Array(columns * rows);
  // Un nœud forcé a une erreur infinie : tout triangle dont il est le milieu d'hypoténuse
  // est coupé, avec ses ancêtres et ses voisins (propagation ci-dessous : pas de fissure).
  if (forced) for (let i = 0; i < forced.length; i++) if (forced[i]) errors[i] = Infinity;
  const index = (x: number, y: number): number => y * columns + x;

  // 1. Erreurs, des plus petits triangles aux plus grands, sur toute la grille par niveau.
  for (let target = maxDepth - 1; target >= 0; target--) {
    const atDepth: Visit = (ax, ay, bx, by, cx, cy, depth) => {
      const mx = (ax + bx) >> 1;
      const my = (ay + by) >> 1;
      if (depth < target) {
        atDepth(ax, ay, cx, cy, mx, my, depth + 1);
        atDepth(cx, cy, bx, by, mx, my, depth + 1);
        return;
      }
      const m = index(mx, my);
      const interpolated = (heights[index(ax, ay)]! + heights[index(bx, by)]!) / 2;
      let error = Math.max(errors[m]!, Math.abs(heights[m]! - interpolated));
      if (depth + 1 < maxDepth) {
        error = Math.max(
          error,
          errors[index((ax + cx) >> 1, (ay + cy) >> 1)]!,
          errors[index((cx + bx) >> 1, (cy + by) >> 1)]!,
        );
      }
      errors[m] = error;
    };
    forEachCellTriangle(atDepth);
  }

  // 2. Extraction : on coupe tant que l'erreur du milieu de l'hypoténuse dépasse le seuil.
  const triangles: number[] = [];
  const emit: Visit = (ax, ay, bx, by, cx, cy, depth) => {
    if (depth < maxDepth) {
      const mx = (ax + bx) >> 1;
      const my = (ay + by) >> 1;
      if (errors[index(mx, my)]! > maxError) {
        emit(ax, ay, cx, cy, mx, my, depth + 1);
        emit(cx, cy, bx, by, mx, my, depth + 1);
        return;
      }
    }
    // Sens direct vu du dessus, nord en haut. Les lignes croissent vers le sud : en indices
    // (colonne, ligne), cela correspond à une aire signée négative.
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area < 0) triangles.push(index(ax, ay), index(bx, by), index(cx, cy));
    else triangles.push(index(ax, ay), index(cx, cy), index(bx, by));
  };
  forEachCellTriangle(emit);

  return Uint32Array.from(triangles);
}
