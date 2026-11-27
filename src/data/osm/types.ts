/**
 * Types normalisés des données OpenStreetMap de gentown : routes, eau, végétation.
 *
 * Toutes les coordonnées sont dans le repère local de la zone (mètres, `x` vers l'est,
 * `y` vers le nord, origine au centre de la zone : voir `src/geo/localFrame.ts`), déjà
 * découpées à la limite de la zone.
 *
 * Un objet OSM coupé en plusieurs morceaux par la limite de zone (une route qui sort puis
 * rentre, une rivière en méandres) donne un objet normalisé par morceau : ils partagent
 * le même `osmId`.
 */
import type { LocalBBox, LocalPoint } from '../../geo/types';

/** Catégorie SVG portée par chaque objet OSM (les autres catégories viennent d'ailleurs). */
export type OsmCategory = 'route' | 'eau' | 'vegetation';

/** Étiquettes OSM brutes de l'objet (clé → valeur). */
export type OsmTags = Readonly<Record<string, string>>;

/**
 * Surface dans le repère local. Anneaux ouverts (le dernier point n'est pas répété) :
 * extérieur dans le sens trigonométrique, trous dans le sens horaire.
 */
export interface LocalPolygon {
  readonly outer: readonly LocalPoint[];
  readonly holes: readonly (readonly LocalPoint[])[];
}

/** Origine de la largeur d'une route ou d'un cours d'eau. */
export type WidthSource = 'width' | 'lanes' | 'type';

/** Champs communs à tous les objets OSM normalisés. */
interface OsmFeatureBase {
  readonly category: OsmCategory;
  /** Identifiant OSM lisible : « way/94088009 », « relation/1364862 », « node/123 ». */
  readonly osmId: string;
  /** Nom (`name`), s'il existe. */
  readonly name?: string;
  /** Étiquettes OSM brutes de l'objet. */
  readonly tags: OsmTags;
}

/** Route, rue ou chemin (`highway=*`), en ligne. */
export interface OsmRoad extends OsmFeatureBase {
  readonly category: 'route';
  readonly shape: 'ligne';
  /** Type OSM : valeur de `highway` (« primary », « residential », « footway », « steps »…). */
  readonly type: string;
  /** Largeur totale estimée, en mètres (voir `estimateRoadWidth`). */
  readonly width: number;
  /** D'où vient la largeur : étiquette `width`, nombre de voies `lanes`, ou type de voie. */
  readonly widthSource: WidthSource;
  /** Pont (`bridge=*` autre que `no`). */
  readonly bridge: boolean;
  /** Tunnel ou passage couvert (`tunnel=*` autre que `no`). */
  readonly tunnel: boolean;
  /** Escalier (`highway=steps`). */
  readonly steps: boolean;
  /** Niveau relatif OSM (`layer`), 0 par défaut. */
  readonly layer: number;
  /** Axe de la voie, au moins deux points. */
  readonly line: readonly LocalPoint[];
}

/** Plan d'eau, rivière en surface, bassin… */
export interface OsmWaterArea extends OsmFeatureBase {
  readonly category: 'eau';
  readonly shape: 'surface';
  /**
   * Type : valeur de `water` si présente (« river », « pond », « canal »…), sinon
   * « riverbank » pour `waterway=riverbank`, sinon « water ».
   */
  readonly type: string;
  readonly polygon: LocalPolygon;
}

/** Cours d'eau linéaire (`waterway=river|stream|canal`). */
export interface OsmWaterLine extends OsmFeatureBase {
  readonly category: 'eau';
  readonly shape: 'ligne';
  /** Valeur de `waterway` : « river », « stream » ou « canal ». */
  readonly type: string;
  /** Largeur estimée, en mètres (voir `estimateWaterwayWidth`). */
  readonly width: number;
  readonly widthSource: WidthSource;
  /** Cours d'eau enterré ou couvert (`tunnel=*` autre que `no`). */
  readonly tunnel: boolean;
  /** Axe du cours d'eau, dans le sens du courant. */
  readonly line: readonly LocalPoint[];
}

export type OsmWater = OsmWaterArea | OsmWaterLine;

/** Type de végétation : la valeur OSM qui l'a classée. */
export type VegetationType =
  | 'grass'
  | 'forest'
  | 'meadow'
  | 'park'
  | 'garden'
  | 'wood'
  | 'scrub'
  | 'grassland'
  | 'tree';

/** Surface végétale : pelouse, bois, parc, jardin… */
export interface OsmVegetationArea extends OsmFeatureBase {
  readonly category: 'vegetation';
  readonly shape: 'surface';
  readonly type: Exclude<VegetationType, 'tree'>;
  readonly polygon: LocalPolygon;
}

/** Arbre isolé (`natural=tree`). */
export interface OsmTree extends OsmFeatureBase {
  readonly category: 'vegetation';
  readonly shape: 'point';
  readonly type: 'tree';
  readonly position: LocalPoint;
  /** Hauteur en mètres (`height`), si renseignée. */
  readonly height?: number;
}

export type OsmVegetation = OsmVegetationArea | OsmTree;

export type OsmFeature = OsmRoad | OsmWater | OsmVegetation;

/** Données OSM d'une zone, prêtes à construire. */
export interface OsmData {
  readonly roads: readonly OsmRoad[];
  readonly water: readonly OsmWater[];
  readonly vegetation: readonly OsmVegetation[];
  /** Rectangle de découpe, dans le repère local (mètres). */
  readonly clip: LocalBBox;
  /**
   * Anomalies non bloquantes, en français : multipolygone incomplet, chemin manquant…
   * L'objet concerné est ignoré, le reste est utilisable.
   */
  readonly warnings: readonly string[];
}
