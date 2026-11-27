/**
 * Types géographiques partagés par toute l'application.
 *
 * Trois systèmes de coordonnées coexistent :
 * - WGS84 (EPSG:4326) en degrés décimaux : OpenStreetMap, géocodage, choix de la zone ;
 * - Lambert-93 (EPSG:2154) en mètres : BD TOPO et RGE ALTI de l'IGN ;
 * - le repère local en mètres, centré sur la zone : tout ce qui est construit ou mesuré.
 *
 * Les noms de champs disent le système, pour ne jamais confondre degrés et mètres.
 */

/** Position WGS84 en degrés décimaux. Longitude positive vers l'est, latitude vers le nord. */
export interface LonLat {
  readonly lon: number;
  readonly lat: number;
}

/** Emprise rectangulaire en WGS84 (degrés décimaux). Exige `west < east` et `south < north`. */
export interface GeoBBox {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/** Position en Lambert-93 (EPSG:2154), en mètres : `x` = abscisse (est), `y` = ordonnée (nord). */
export interface Lambert93Point {
  readonly x: number;
  readonly y: number;
}

/** Emprise rectangulaire en Lambert-93 (mètres), telle qu'attendue par les services IGN. */
export interface Lambert93BBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/**
 * Position dans le repère local de la zone, en mètres réels au sol.
 * Origine : centre de la zone. `x` vers l'est vrai, `y` vers le nord vrai.
 */
export interface LocalPoint {
  readonly x: number;
  readonly y: number;
}

/** Emprise rectangulaire dans le repère local (mètres). */
export interface LocalBBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Dimensions réelles d'une zone, en mètres et mètres carrés. */
export interface ZoneSize {
  /** Largeur est-ouest, mesurée sur le parallèle qui passe par le centre (m). */
  readonly width: number;
  /** Hauteur sud-nord, mesurée sur le méridien qui passe par le centre (m). */
  readonly height: number;
  /** Surface au sol de la zone (m²). */
  readonly area: number;
}
