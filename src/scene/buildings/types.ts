/**
 * Types et constantes partagés des bâtiments 3D.
 *
 * Convention commune à tous les objets 3D de gentown : chaque mesh porte
 * `userData.category` et `userData.source`, avec un `MeshStandardMaterial`
 * en `flatShading` et une couleur par catégorie (palette centralisée, `src/scene/palette.ts`).
 */
import type { Building, BuildingCategory, FootprintPolygon } from '../../data/buildings';
import type { ZoneSource } from '../../data/zone';
import type { LocalBBox, LocalPoint } from '../../geo/types';
import { PALETTE } from '../palette';
import type { BuildingDetail } from './detail';
import type { FacadeContext } from './facadePlan';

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
 * Couleurs par défaut par catégorie, tirées de la palette centralisée
 * (`src/scene/palette.ts`) : tons de bois clair à foncé.
 */
export const BUILDING_COLORS: Readonly<Record<BuildingSceneCategory, number>> = {
  maison: PALETTE.maison,
  immeuble: PALETTE.immeuble,
  monument: PALETTE.monument,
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
  /**
   * Sous-partie, attribut à part de la catégorie (qui reste celle du bâtiment), mode
   * Détaillé : `ouverture` pour le fond et les tableaux d'une fenêtre, d'une porte, d'une
   * vitrine ou de la fenêtre d'une lucarne ; `cheminee`, `lucarne`, `balcon`, `devanture`
   * (bandeau d'enseigne) pour les petits volumes (`extras.ts`). Absente pour tout le reste
   * (murs, toits). Dans le mesh : `userData.facetParts`.
   */
  readonly part?: FacetPart;
}

/** Sous-parties d'une facette (`Facet.part`), sans effet sur sa catégorie. */
export type FacetPart = 'ouverture' | 'cheminee' | 'lucarne' | 'balcon' | 'devanture';

/** Codes de `userData.facetParts` (indice = code ; 0 : aucune sous-partie). */
export const FACET_PARTS: readonly (FacetPart | null)[] = [null, 'ouverture', 'cheminee', 'lucarne', 'balcon', 'devanture'];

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
  /**
   * Niveau de détail (`detail.ts`) : `'simple'` (défaut, toits plats, le rendu d'origine)
   * ou `'detaille'` (toits à pans, acrotères ; puis façades et petits volumes).
   */
  readonly detail?: BuildingDetail;
  /** Fonction de toit, appelée pour chaque bâtiment. Défaut : celle du niveau `detail` (`flatRoof` en Simple). */
  readonly roof?: RoofBuilder;
  /** Catégorie de scène d'un bâtiment. Défaut : `SCENE_CATEGORY_OF[building.category]`. */
  readonly categoryOf?: (building: Building) => BuildingSceneCategory;
  /**
   * Rectangle de la zone dans le repère local (m). Les emprises sont découpées net sur ce
   * rectangle (sauf `clipToZone: false`) : rien ne dépasse du bloc. Sans rectangle (défaut),
   * pas de découpe. `buildCity` y passe l'emprise de la zone, celle du terrain.
   */
  readonly zoneBounds?: LocalBBox | null;
  /** `false` désactive la découpe par `zoneBounds` (bâtiments entiers). Défaut : `true`. */
  readonly clipToZone?: boolean;
  /**
   * Modèles détaillés qui remplacent certains bâtiments (monuments connus), appelé une
   * fois avec tous les bâtiments. Défaut : aucun (`null`). `buildCity` y passe le registre
   * des monuments (`src/scene/monuments/`).
   */
  readonly models?: BuildingModelProvider | null;
  /**
   * Axes des rues (repère local), pour placer les portes du mode Détaillé sur le mur qui
   * regarde la rue la plus proche. Défaut : aucune (porte sur le plus long mur libre).
   * `buildCity` y passe les routes OpenStreetMap.
   */
  readonly streets?: readonly (readonly LocalPoint[])[] | null;
  /**
   * `false` : murs extrudés (sans fenêtres ni bandes) même en mode Détaillé. Défaut : façades
   * en mode Détaillé (`facade.ts`), jamais en Simple.
   */
  readonly facades?: boolean;
  /**
   * Petits volumes du mode Détaillé (`extras.ts` : cheminées, lucarnes, balcons,
   * devantures). Défaut : la valeur de `facades` (oui en Détaillé, sauf `facades: false`) ;
   * jamais en Simple. Avec `options.roof`, ni cheminées ni lucarnes (le toit n'est pas connu).
   */
  readonly extras?: boolean;
  /**
   * Point de vue (repère local) des façades du mode Détaillé : seuls les bâtiments à moins
   * de `FACADE_SETTINGS.maxDistanceM` en ont (budget des grandes zones). Défaut `null` :
   * tous. La ville (`buildCity`) ne s'en sert plus : elle a le détail par proximité
   * (`src/scene/city/detailTiles.ts`), par tuiles autour du point visé.
   */
  readonly facadeFocus?: LocalPoint | null;
  /**
   * Ville des façades et petits volumes (voisins, rues, zone, point de vue), partagée entre
   * plusieurs constructions : ses index (emprises, rues) ne sont calculés qu'une fois. Les
   * tuiles de détail de la ville (`src/scene/city/detailTiles.ts`) construisent chacune une
   * partie des bâtiments avec, pour voisins, tous ceux de la zone. Quand il est donné, il
   * remplace `streets` et `facadeFocus` (et `zoneBounds` pour les murs coupés).
   */
  readonly facadeContext?: FacadeContext;
}

/** Ce que reçoit `BuildingModel.build`. */
export interface BuildingModelInput {
  readonly building: Building;
  /** Altitude du sol (m, avant `altitudeOffset`) : le zéro des hauteurs du modèle. */
  readonly ground: number;
  /** Altitude de la base (m, avant `altitudeOffset`), sous le relief : le bas des volumes posés au sol. */
  readonly base: number;
}

/**
 * Modèle détaillé qui remplace l'extrusion d'un bâtiment (un monument connu). Il est
 * construit dans le mesh de sa catégorie, sous l'identifiant du bâtiment remplacé : la
 * correspondance face → bâtiment marche comme pour les autres.
 */
export interface BuildingModel {
  /** Nom du modèle (« Cathédrale Sainte-Cécile d'Albi ») : `userData.modelNames` du mesh. */
  readonly name: string;
  /** Catégorie de scène du modèle. Défaut : celle du bâtiment (`categoryOf`). */
  readonly category?: BuildingSceneCategory;
  /**
   * Emprise au sol du modèle (repère local, contours trigonométriques) : le relief est
   * cherché dessous, et un modèle dont l'emprise sort de la zone n'est pas construit (le
   * bâtiment garde alors l'extrusion découpée).
   */
  readonly footprint: readonly FootprintPolygon[];
  /** Autres bâtiments (identifiants IGN) que le modèle remplace aussi : ils ne sont pas construits. */
  readonly absorbs?: readonly string[];
  /** Facettes du modèle, en repère local, `z` en altitude réelle (avant `altitudeOffset`). */
  build(input: BuildingModelInput): readonly Facet[];
}

/** Donne, parmi les bâtiments, ceux à remplacer par un modèle (identifiant IGN → modèle). */
export type BuildingModelProvider = (buildings: readonly Building[]) => ReadonlyMap<string, BuildingModel>;

/** Ce qu'une fonction de toit reçoit pour un bâtiment. */
export interface RoofInput {
  readonly building: Building;
  /**
   * Emprise simplifiée, découpée par la zone (contours trigonométriques, trous horaires),
   * celle des murs. `building.footprint` reste l'emprise entière d'origine.
   */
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
