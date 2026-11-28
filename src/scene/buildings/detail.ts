/**
 * Niveau de détail des bâtiments, réglage global de la ville (« Simple » / « Détaillé »)
 * et point d'extension de l'epic « Bâtiments détaillés » : toits, façades, petits volumes
 * (cheminées, lucarnes, balcons, devantures). Voir « Niveau de détail » dans `README.md`.
 */
import { createDetailedRoof, type RoofStats } from './detailedRoof';
import { createExtrasBuilder, type ExtrasBuilder, type ExtrasStats } from './extras';
import { createFacadeBuilder, type FacadeBuilder } from './facade';
import type { FacadeContext, FacadeStats } from './facadePlan';
import { flatRoof } from './roof';
import type { RoofBuilder } from './types';

/**
 * - `simple` : le rendu d'origine, murs extrudés et toits plats (le plus léger) ;
 * - `detaille` : toits à pans réels ou plausibles, acrotères, façades (fenêtres, portes,
 *   soubassements, corniches), petits volumes (cheminées, lucarnes, balcons, devantures).
 */
export type BuildingDetail = 'simple' | 'detaille';

export const BUILDING_DETAILS: readonly BuildingDetail[] = ['simple', 'detaille'];

/** Niveau par défaut de `buildBuildings` : le rendu d'origine. */
export const DEFAULT_BUILDING_DETAIL: BuildingDetail = 'simple';

export function isBuildingDetail(value: unknown): value is BuildingDetail {
  return value === 'simple' || value === 'detaille';
}

/**
 * Ce qu'un niveau de détail construit, en plus des murs extrudés : un constructeur par
 * famille de détails, appelés par `buildBuildings`.
 */
export interface DetailBuilders {
  /** Toit de chaque bâtiment extrudé (`options.roof` l'emporte s'il est donné). */
  readonly roof: RoofBuilder;
  /** Comptes des toits (mode Détaillé), remplis pendant la construction ; `null` sinon. */
  readonly roofStats: RoofStats | null;
  /**
   * Façades (mode Détaillé) : plan par bâtiment, puis facettes de chaque mur, à la place
   * du mur extrudé. `null` en Simple (murs extrudés, le rendu d'origine) ou sans contexte.
   */
  readonly facade: FacadeBuilder | null;
  /**
   * Petits volumes (mode Détaillé) : une fois par bâtiment extrudé, après le plan des
   * façades et avant les murs (il peut modifier ce plan : vitrines, portes-fenêtres) ; ses
   * facettes s'ajoutent après le toit. `null` en Simple ou sans contexte.
   */
  readonly extras: ExtrasBuilder | null;
}

/** Réglages de `detailBuilders` au-delà du niveau. */
export interface DetailBuildersOptions {
  /** Comptes des toits détaillés, remplis pendant la construction. */
  readonly roofStats?: RoofStats | null;
  /** Ville des façades (voisins, rues, zone) ; sans lui, pas de façades. */
  readonly facades?: FacadeContext | null;
  /** Comptes des façades, remplis pendant la construction. */
  readonly facadeStats?: FacadeStats | null;
  /** Ville des petits volumes (le même objet que `facades` : index partagé) ; sans lui, pas de petits volumes. */
  readonly extras?: FacadeContext | null;
  /** Comptes des petits volumes, remplis pendant la construction. */
  readonly extrasStats?: ExtrasStats | null;
  /** `false` : ni cheminées ni lucarnes (toit fourni par `options.roof`, inconnu). Défaut : oui. */
  readonly roofExtras?: boolean;
}

/** Constructeurs d'un niveau de détail. */
export function detailBuilders(detail: BuildingDetail, options: DetailBuildersOptions = {}): DetailBuilders {
  if (detail === 'detaille') {
    const roofStats = options.roofStats ?? null;
    return {
      roof: createDetailedRoof(roofStats ?? undefined),
      roofStats,
      facade: options.facades ? createFacadeBuilder(options.facades, options.facadeStats ?? null) : null,
      extras: options.extras ? createExtrasBuilder(options.extras, options.extrasStats ?? null, { roofs: options.roofExtras !== false }) : null,
    };
  }
  return { roof: flatRoof, roofStats: null, facade: null, extras: null };
}
