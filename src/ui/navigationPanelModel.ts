/**
 * Textes et état d'affichage du panneau de navigation (vue du ciel, vue piéton,
 * « Recentrer », « Plus vite », nord, aide). Logique pure, testée sans DOM.
 */
import { cardinalOf, northArrowRotation } from '../scene/navigation/compass';
import type { NavigationMode, NavigationState } from '../scene/navigation/settings';
import type { BuildingDetail } from '../scene/buildings/detail';

export const NAVIGATION_TEXTS = {
  panel: 'Navigation dans la ville',
  modes: 'Façon de se déplacer',
  sky: 'Vue du ciel',
  walk: 'Vue piéton',
  walkTitle: 'Se poser à hauteur de piéton au centre de l’écran (ou double-cliquer sur le sol)',
  walkUnavailable: 'Disponible quand la ville est construite',
  skyTitle: 'Remonter dans le ciel au-dessus de l’endroit où vous marchez (Échap)',
  recenter: 'Recentrer',
  recenterTitle: 'Revenir à la vue d’ensemble de la zone',
  fast: 'Plus vite',
  fastTitle: 'Se déplacer plus vite (ou maintenir la touche Maj)',
  help: 'Aide',
  helpShow: 'Afficher l’aide des commandes',
  helpHide: 'Masquer l’aide',
  northTitle: 'Le nord. Cliquer pour regarder vers le nord.',
  northAction: 'Cliquer pour regarder vers le nord.',
  turns: 'Tourner la vue d’un quart de tour',
  turnLeft: '↺',
  turnLeftTitle: 'Tourner la vue d’un quart de tour vers la gauche (flèche ←)',
  turnRight: '↻',
  turnRightTitle: 'Tourner la vue d’un quart de tour vers la droite (flèche →)',
  detail: 'Bâtiments',
  detailGroup: 'Niveau de détail des bâtiments',
  detailSimple: 'Simple',
  detailSimpleTitle: 'Bâtiments simples : murs et toits plats (le plus léger)',
  detailDetailed: 'Détaillé',
  detailDetailedTitle: 'Bâtiments détaillés : toits à pans d’après l’IGN, acrotères',
} as const;

/** Une ligne de l'aide : ce qu'on veut faire, et comment. */
export interface HelpLine {
  readonly action: string;
  readonly how: string;
}

/**
 * Aide des commandes, selon le mode. `quarterTurns` : la vue du ciel tourne par quarts
 * de tour (option `SKY.quarterTurns`).
 */
export function helpLines(mode: NavigationMode, quarterTurns = false): readonly HelpLine[] {
  if (mode === 'ciel') {
    const turning: readonly HelpLine[] = quarterTurns
      ? [
          { action: 'Tourner d’un quart de tour', how: 'boutons ↺ ↻, ou flèches ← →' },
          { action: 'Incliner la vue', how: 'glisser vers le haut ou le bas avec le clic gauche' },
        ]
      : [{ action: 'Tourner, incliner', how: 'glisser avec le clic gauche, ou flèches ← →' }];
    return [
      ...turning,
      { action: 'Se déplacer', how: 'glisser avec le clic droit (ou Maj + clic gauche), ou Z Q S D / W A S D, flèches ↑ ↓' },
      { action: 'Zoomer', how: 'molette, vers le point visé ; la vue s’incline en s’approchant' },
      { action: 'Marcher dans la ville', how: 'double-clic sur le sol, ou « Vue piéton » (centre de l’écran)' },
      { action: 'Vue d’ensemble', how: '« Recentrer »' },
    ];
  }
  return [
    { action: 'Avancer, reculer', how: 'flèches ↑ ↓, ou Z S (W S en QWERTY)' },
    { action: 'Pas de côté', how: 'Q D (A D en QWERTY)' },
    { action: 'Tourner', how: 'flèches ← →, ou glisser avec la souris' },
    { action: 'Lever, baisser les yeux', how: 'glisser vers le haut ou le bas' },
    { action: 'Aller plus vite', how: 'maintenir Maj, ou cocher « Plus vite »' },
    { action: 'Aller à un endroit', how: 'double-clic sur le sol' },
    { action: 'Remonter dans le ciel', how: 'Échap, ou « Vue du ciel »' },
  ];
}

/** Ce que le panneau affiche. */
export interface NavigationPanelView {
  readonly skyPressed: boolean;
  readonly walkPressed: boolean;
  /** Boutons inactifs pendant une transition. */
  readonly busy: boolean;
  readonly walkDisabled: boolean;
  readonly walkTitle: string;
  readonly showFast: boolean;
  readonly fast: boolean;
  /** Boutons « quart de tour » : vue du ciel, avec l'option `quarterTurns`. */
  readonly showQuarterTurns: boolean;
  readonly helpTitle: string;
}

export function navigationPanelView(state: NavigationState, quarterTurns = false): NavigationPanelView {
  const walking = state.mode === 'pieton';
  return {
    skyPressed: !walking,
    walkPressed: walking,
    busy: state.transition,
    walkDisabled: !state.canWalk,
    walkTitle: state.canWalk ? NAVIGATION_TEXTS.walkTitle : NAVIGATION_TEXTS.walkUnavailable,
    showFast: walking,
    fast: state.fast,
    showQuarterTurns: quarterTurns && !walking,
    helpTitle: walking ? 'Commandes de la vue piéton' : 'Commandes de la vue du ciel',
  };
}

/** Flèche du nord : rotation CSS et libellé accessible (« La vue regarde vers l'est »). */
export function compassView(headingDeg: number): { readonly rotation: string; readonly label: string } {
  const cardinal = cardinalOf(headingDeg);
  // « vers l’est », « vers l’ouest », mais « vers le nord », « vers le sud-est ».
  const article = /^[aeiou]/.test(cardinal) ? 'l’' : 'le ';
  return {
    rotation: `rotate(${northArrowRotation(headingDeg).toFixed(1)}deg)`,
    label: `La vue regarde vers ${article}${cardinal}.`,
  };
}

/** Clé de stockage local : l'aide masquée reste masquée d'une visite à l'autre. */
export const HELP_STORAGE_KEY = 'gentown.aide-navigation';

/** Vrai si l'aide doit être masquée (lecture tolérante : stockage absent ou refusé). */
export function readHelpHidden(storage: Pick<Storage, 'getItem'> | null): boolean {
  try {
    return storage?.getItem(HELP_STORAGE_KEY) === 'masquee';
  } catch {
    return false;
  }
}

/** Retient que l'aide est masquée (ou affichée). Ignore un stockage refusé. */
export function writeHelpHidden(storage: Pick<Storage, 'setItem' | 'removeItem'> | null, hidden: boolean): void {
  try {
    if (hidden) storage?.setItem(HELP_STORAGE_KEY, 'masquee');
    else storage?.removeItem(HELP_STORAGE_KEY);
  } catch {
    // Stockage refusé (navigation privée) : l'aide sera de nouveau affichée la prochaine fois.
  }
}

/** Clé de stockage local : le niveau de détail des bâtiments est retenu d'une visite à l'autre. */
export const DETAIL_STORAGE_KEY = 'gentown.detail-batiments';

/** Niveau de détail retenu (`simple` par défaut, ou si le stockage est absent, refusé ou abîmé). */
export function readBuildingDetail(storage: Pick<Storage, 'getItem'> | null): BuildingDetail {
  try {
    return storage?.getItem(DETAIL_STORAGE_KEY) === 'detaille' ? 'detaille' : 'simple';
  } catch {
    return 'simple';
  }
}

/** Retient le niveau de détail. Ignore un stockage refusé. */
export function writeBuildingDetail(storage: Pick<Storage, 'setItem'> | null, detail: BuildingDetail): void {
  try {
    storage?.setItem(DETAIL_STORAGE_KEY, detail);
  } catch {
    // Stockage refusé (navigation privée) : le réglage vaudra pour cette visite seulement.
  }
}

/** Boutons « Simple » / « Détaillé » : lequel est enfoncé. */
export function buildingDetailView(detail: BuildingDetail): { readonly simplePressed: boolean; readonly detailedPressed: boolean } {
  return { simplePressed: detail === 'simple', detailedPressed: detail === 'detaille' };
}
