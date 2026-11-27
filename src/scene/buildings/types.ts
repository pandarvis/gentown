/**
 * Types et constantes partagés des bâtiments 3D.
 *
 * Convention commune à tous les objets 3D de gentown : chaque mesh porte
 * `userData.category` et `userData.source`, avec un `MeshStandardMaterial`
 * en `flatShading` et une couleur provisoire par catégorie.
 */
import type { Building, BuildingCategory, FootprintPolygon } from '../../data/buildings';
import type { ZoneSource } from '../../data/zone';

/** Catégorie d'un bâtiment dans la scène (et plus tard dans l'export SVG). */
export type BuildingSceneCategory = 'maison' | 'immeuble' | 'monument';

/** Ordre stable des catégories (ordre des meshes dans le groupe). */
export const BUILDING_SCENE_CATEGORIES: readonly BuildingSceneCategory[] = ['maison', 'immeuble', 'monument'];

/**
 * Catégorie de scène de chaque catégorie de données. `autre` (serres, silos, abris,
 * constructions légères…) est rattachée à `immeuble` : ce sont des volumes utilitaires,
 * plus proches d'un bâtiment d'activité que d'une maison ou d'un monument.
 */
export const SCENE_CATEGORY_OF: Readonly<Record<BuildingCategory, BuildingSceneCategory>> = {
  maison: 'maison',
  immeuble: 'immeuble',
  monument: 'monument',
  autre: 'immeuble',
};

/**
 * Couleurs provisoires par catégorie (la palette sera centralisée plus tard).
 * Tons de bois clair à foncé, lisibles sous l'éclairage de `createScene`.
 */
export const BUILDING_COLORS: Readonly<Record<BuildingSceneCategory, number>> = {
  maison: 0xe8d5b0,
  immeuble: 0xc9a77c,
  monument: 0x9c6b43,
};

/** Source des données des bâtiments (`userData.source`), celle du chargement de la zone. */
export const BUILDINGS_SOURCE = 'batiments' satisfies ZoneSource;

/** Point du repère local avec son altitude (m) : `x` est, `y` nord, `z` haut. */
export interface LocalPoint3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Facette plane : triangles (3 sommets chacun) d'un même plan, dans le sens
 * trigonométrique vu de l'extérieur du bâtiment. Une facette deviendra un polygone
 * fermé à l'export SVG.
 */
export interface Facet {
  readonly triangles: readonly LocalPoint3[];
}

/** Réglages de `buildBuildings`. */
export interface BuildBuildingsOptions {
  /** Tolérance de Douglas-Peucker sur les emprises (m). Défaut : `DEFAULT_SIMPLIFY_TOLERANCE_M`. 0 = pas de simplification. */
  readonly simplifyTolerance?: number;
  /**
   * Surface minimale (m²) d'un bâtiment, d'une partie d'emprise ou d'une cour : en dessous,
   * le bâtiment ou la partie est ignoré, la cour est bouchée. Défaut : `DEFAULT_MIN_AREA_M2`.
   */
  readonly minArea?: number;
  /** Profondeur (m) de la base sous le point le plus bas du terrain. Défaut : `DEFAULT_BASE_DEPTH_M`. */
  readonly baseDepth?: number;
  /**
   * Écart maximal (m) entre l'altitude sol IGN (`altitudes.groundMin`) et le relief sous
   * l'emprise pour que l'altitude IGN soit jugée cohérente. Défaut : `DEFAULT_GROUND_TOLERANCE_M`.
   */
  readonly groundTolerance?: number;
  /**
   * Altitude (m) soustraite à toutes les altitudes avant le passage dans la scène.
   * Défaut 0 : la scène est en altitudes NGF réelles, comme `Heightmap.heightAt`.
   */
  readonly altitudeOffset?: number;
  /** Fonction de toit, appelée pour chaque bâtiment. Défaut : `flatRoof`. */
  readonly roof?: RoofBuilder;
  /** Catégorie de scène d'un bâtiment. Défaut : `SCENE_CATEGORY_OF[building.category]`. */
  readonly categoryOf?: (building: Building) => BuildingSceneCategory;
}

/** Ce qu'une fonction de toit reçoit pour un bâtiment. */
export interface RoofInput {
  readonly building: Building;
  /** Emprise simplifiée (contours trigonométriques, trous horaires), celle des murs. */
  readonly polygons: readonly FootprintPolygon[];
  /** Altitude du haut des murs (gouttière), en m (avant `altitudeOffset`). */
  readonly eaveAltitude: number;
  /** Altitude de la base des murs, en m (avant `altitudeOffset`). */
  readonly baseAltitude: number;
}

/**
 * Fonction de toit : construit les facettes du toit d'un bâtiment, posées sur le haut
 * des murs (`eaveAltitude`). Point d'extension pour les toits à pans et les monuments :
 * elle peut aiguiller selon `input.building` (catégorie, nature, identifiant…).
 */
export type RoofBuilder = (input: RoofInput) => readonly Facet[];

/** Tolérance par défaut de la simplification des emprises (m). */
export const DEFAULT_SIMPLIFY_TOLERANCE_M = 0.75;

/** Surface minimale par défaut d'un bâtiment, d'une partie ou d'une cour (m²). */
export const DEFAULT_MIN_AREA_M2 = 4;

/** Profondeur par défaut de la base sous le point le plus bas du terrain (m). */
export const DEFAULT_BASE_DEPTH_M = 1;

/** Écart maximal par défaut entre altitude sol IGN et relief (m). */
export const DEFAULT_GROUND_TOLERANCE_M = 3;
