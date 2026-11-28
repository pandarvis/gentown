/**
 * Niveau de détail des bâtiments, réglage global de la ville (« Simple » / « Détaillé »)
 * et point d'extension de l'epic « Bâtiments détaillés » : toits (ce module), puis
 * façades et petits volumes. Voir « Niveau de détail » dans `README.md`.
 */
import { createDetailedRoof, type RoofStats } from './detailedRoof';
import { flatRoof } from './roof';
import type { RoofBuilder } from './types';

/**
 * - `simple` : le rendu d'origine, murs extrudés et toits plats (le plus léger) ;
 * - `detaille` : toits à pans réels ou plausibles, acrotères (puis façades, petits volumes).
 */
export type BuildingDetail = 'simple' | 'detaille';

export const BUILDING_DETAILS: readonly BuildingDetail[] = ['simple', 'detaille'];

/** Niveau par défaut de `buildBuildings` : le rendu d'origine. */
export const DEFAULT_BUILDING_DETAIL: BuildingDetail = 'simple';

export function isBuildingDetail(value: unknown): value is BuildingDetail {
  return value === 'simple' || value === 'detaille';
}

/**
 * Ce qu'un niveau de détail construit, en plus des murs extrudés. Les tickets suivants de
 * l'epic y ajoutent leurs constructeurs (façades : fenêtres, portes, corniches ; petits
 * volumes : cheminées, lucarnes, balcons), appelés par `buildBuildings` comme `roof`.
 */
export interface DetailBuilders {
  /** Toit de chaque bâtiment extrudé (`options.roof` l'emporte s'il est donné). */
  readonly roof: RoofBuilder;
  /** Comptes des toits (mode Détaillé), remplis pendant la construction ; `null` sinon. */
  readonly roofStats: RoofStats | null;
}

/** Constructeurs d'un niveau de détail ; `stats` reçoit les comptes des toits détaillés. */
export function detailBuilders(detail: BuildingDetail, stats: RoofStats | null = null): DetailBuilders {
  if (detail === 'detaille') return { roof: createDetailedRoof(stats ?? undefined), roofStats: stats };
  return { roof: flatRoof, roofStats: null };
}
