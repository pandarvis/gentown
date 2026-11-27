/**
 * Hauteur d'un bâtiment, avec une valeur de repli quand la BD TOPO ne la donne pas.
 *
 * Règle :
 * 1. `hauteur` IGN si elle est connue et > 0 → source `bdtopo` (hauteur mesurée,
 *    du sol à la gouttière, ou au sommet pour un toit plat) ;
 * 2. sinon `nombre_d_etages × FLOOR_HEIGHT_M` si le nombre d'étages est connu → `etages` ;
 * 3. sinon `DEFAULT_HEIGHT_M` → `defaut`.
 *
 * Dans les cas 2 et 3, `heightEstimated` vaut `true`. Au centre d'Albi, environ 1 % des
 * bâtiments n'ont pas de hauteur (28 sur 2 598), presque tous petits et sans étages connus.
 */
import type { HeightSource } from './types';

/** Hauteur d'un étage pour l'estimation (m) : 2,5 m sous plafond + plancher, arrondi. */
export const FLOOR_HEIGHT_M = 3;

/** Hauteur par défaut (m) quand ni la hauteur ni les étages ne sont connus : un R+1. */
export const DEFAULT_HEIGHT_M = 6;

export interface ResolvedHeight {
  readonly height: number;
  readonly source: HeightSource;
}

/** Choisit la hauteur d'un bâtiment (voir la règle en tête de fichier). */
export function resolveHeight(hauteur: number | null, floors: number | null): ResolvedHeight {
  if (hauteur !== null && hauteur > 0) {
    return { height: hauteur, source: 'bdtopo' };
  }
  if (floors !== null && floors > 0) {
    return { height: floors * FLOOR_HEIGHT_M, source: 'etages' };
  }
  return { height: DEFAULT_HEIGHT_M, source: 'defaut' };
}
