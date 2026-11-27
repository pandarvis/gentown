/**
 * Types du registre des monuments : comment reconnaître un bâtiment connu et construire
 * son modèle low poly détaillé.
 */
import type { BuildingSceneCategory } from '../buildings/types';
import type { Solid } from './lowpoly';

/**
 * Comment reconnaître le bâtiment BD TOPO d'un monument.
 *
 * 1. **Identifiants** (`ids`) : identifiants IGN `cleabs`, stables d'une édition de la
 *    BD TOPO à l'autre. Le premier présent l'emporte.
 * 2. **Repli par position** (`near`), si aucun identifiant n'est présent : le bâtiment le
 *    plus proche du point (centre de son rectangle englobant à moins de `radius` m), qui
 *    a l'une des `natures` IGN (sans accents ni casse) et au moins `minArea` m². Le repli
 *    exige `natures` ou `minArea` : un point seul prendrait n'importe quelle maison voisine.
 */
export interface MonumentIdentification {
  readonly ids?: readonly string[];
  readonly near?: { readonly lon: number; readonly lat: number; readonly radius: number };
  readonly natures?: readonly string[];
  readonly minArea?: number;
}

/** Ce que reçoit le constructeur d'un modèle. */
export interface MonumentBuildContext {
  /**
   * Hauteur (m, négative) du bas des volumes posés au sol, par rapport au sol (`z = 0`) :
   * la base du bâtiment, sous le point le plus bas du relief sous l'emprise.
   */
  readonly bottom: number;
  /**
   * Altitude NGF (m) du sol du modèle (`z = 0`), quand le modèle est construit dans la
   * scène ; absente quand seule l'emprise compte. Elle sert aux monuments à flanc de
   * pente (palais de la Berbie, entre la place et le Tarn), décrits par des altitudes
   * réelles : voir `modelLevels` (`levels.ts`).
   */
  readonly ground?: number;
}

/** Un monument du registre. */
export interface MonumentDefinition {
  /** Clé stable (« albi-sainte-cecile »). */
  readonly key: string;
  /** Nom affiché et exporté (« Cathédrale Sainte-Cécile d'Albi »). */
  readonly name: string;
  readonly identify: MonumentIdentification;
  /**
   * Cap approximatif (degrés depuis le nord, sens horaire) de l'axe `x` du modèle : 90 si
   * l'axe va vers l'est. Il lève seulement l'ambiguïté de sens du grand côté de l'emprise,
   * dont vient l'orientation réelle.
   */
  readonly axisBearing: number;
  /**
   * Autres bâtiments BD TOPO que le modèle remplace (porche, annexe modélisés avec lui).
   * S'y ajoutent les bâtiments dont le centre tombe dans l'emprise du modèle.
   */
  readonly absorbIds?: readonly string[];
  /** Catégorie de scène du modèle. Défaut : `monument`. */
  readonly category?: BuildingSceneCategory;
  /**
   * Construit le modèle dans son repère (`x` le long de l'axe, `y` à gauche, `z` hauteur
   * au-dessus du sol), **centré** sur le centre du rectangle orienté de l'emprise BD TOPO :
   * le modèle est posé avec son origine au centre de ce rectangle.
   */
  build(context: MonumentBuildContext): readonly Solid[];
}
