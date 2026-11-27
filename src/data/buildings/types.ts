/**
 * Bâtiment normalisé, tel que gentown l'utilise, construit à partir de la couche
 * `BDTOPO_V3:batiment` de l'IGN. Toutes les coordonnées sont dans le repère local
 * de la zone (mètres, `x` vers l'est vrai, `y` vers le nord vrai : voir `src/geo/localFrame.ts`).
 */
import type { LocalBBox, LocalPoint } from '../../geo/types';

/**
 * Catégorie préliminaire, déduite des attributs IGN (règle dans `category.ts`).
 * Elle sera affinée plus tard (surface, voisinage, données OpenStreetMap…).
 */
export type BuildingCategory = 'maison' | 'immeuble' | 'monument' | 'autre';

/**
 * Anneau d'une emprise : points du contour, sans répéter le premier à la fin
 * (l'anneau est implicitement fermé), sans doublons consécutifs.
 */
export type Ring = readonly LocalPoint[];

/**
 * Polygone d'emprise au sol : un contour extérieur et d'éventuels trous (cours intérieures).
 * Orientation imposée, quelle que soit celle de la source :
 * contour extérieur dans le sens trigonométrique (aire signée positive),
 * trous dans le sens horaire (aire signée négative), comme en GeoJSON (RFC 7946).
 */
export interface FootprintPolygon {
  readonly outer: Ring;
  readonly holes: readonly Ring[];
}

/**
 * D'où vient la hauteur `height` :
 * - `bdtopo` : attribut `hauteur` de la BD TOPO, mesuré (sol → gouttière) ;
 * - `etages` : estimée à partir du nombre d'étages (`FLOOR_HEIGHT_M` par étage) ;
 * - `defaut` : ni hauteur ni étages, valeur par défaut `DEFAULT_HEIGHT_M`.
 */
export type HeightSource = 'bdtopo' | 'etages' | 'defaut';

/** Altitudes IGN (mètres, NGF-IGN69), `null` quand la BD TOPO ne les fournit pas. */
export interface BuildingAltitudes {
  /** `altitude_minimale_sol` : point le plus bas du sol au pied du bâtiment. */
  readonly groundMin: number | null;
  /** `altitude_maximale_sol` : point le plus haut du sol au pied du bâtiment. */
  readonly groundMax: number | null;
  /** `altitude_minimale_toit` : bas du toit (gouttière). `hauteur` ≈ `roofMin − groundMin`. */
  readonly roofMin: number | null;
  /** `altitude_maximale_toit` : haut du toit (faîtage, sommet). */
  readonly roofMax: number | null;
}

export interface Building {
  /** Identifiant IGN (`cleabs`), stable d'une édition à l'autre : « BATIMENT0000000339387174 ». */
  readonly id: string;
  /**
   * Emprise au sol en coordonnées locales. Un `MultiPolygon` IGN devient une liste plate
   * de polygones (au moins un), chacun avec ses trous.
   */
  readonly footprint: readonly FootprintPolygon[];
  /** Rectangle englobant de l'emprise, en coordonnées locales. */
  readonly bounds: LocalBBox;
  /** Surface au sol en m² (contours extérieurs moins trous). */
  readonly area: number;
  /** Hauteur du bâtiment en mètres, toujours > 0 (voir `heightSource`). */
  readonly height: number;
  /** Vrai quand `height` n'est pas la hauteur mesurée par l'IGN (`heightSource` ≠ `bdtopo`). */
  readonly heightEstimated: boolean;
  readonly heightSource: HeightSource;
  readonly altitudes: BuildingAltitudes;
  /** `nombre_d_etages` : nombre total d'étages, ou `null` s'il est inconnu. */
  readonly floors: number | null;
  /** `nature` IGN : « Indifférenciée », « Eglise », « Château », « Tour, donjon »… */
  readonly nature: string | null;
  /** `usage_1` IGN : « Résidentiel », « Commercial et services », « Annexe »… */
  readonly usage1: string | null;
  /** `usage_2` IGN : usage secondaire, souvent absent. */
  readonly usage2: string | null;
  /** `construction_legere` IGN : abri, hangar ouvert, auvent… */
  readonly lightweight: boolean;
  readonly category: BuildingCategory;
}
