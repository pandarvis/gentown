/**
 * Textes et état d'affichage du panneau de navigation (vue du ciel, vue piéton,
 * « Recentrer », « Plus vite », nord, aide). Logique pure, testée sans DOM.
 */
import { cardinalOf, northArrowRotation } from '../scene/navigation/compass';
import type { NavigationMode, NavigationState } from '../scene/navigation/settings';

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
} as const;

/** Une ligne de l'aide : ce qu'on veut faire, et comment. */
export interface HelpLine {
  readonly action: string;
  readonly how: string;
}

/** Aide des commandes, selon le mode. */
export function helpLines(mode: NavigationMode): readonly HelpLine[] {
  if (mode === 'ciel') {
    return [
      { action: 'Tourner autour', how: 'glisser avec le clic gauche, ou flèches ← →' },
      { action: 'Se déplacer', how: 'glisser avec le clic droit (ou Maj + clic gauche), ou Z Q S D / W A S D, flèches ↑ ↓' },
      { action: 'Zoomer', how: 'molette, vers le point visé' },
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
  readonly helpTitle: string;
}

export function navigationPanelView(state: NavigationState): NavigationPanelView {
  const walking = state.mode === 'pieton';
  return {
    skyPressed: !walking,
    walkPressed: walking,
    busy: state.transition,
    walkDisabled: !state.canWalk,
    walkTitle: state.canWalk ? NAVIGATION_TEXTS.walkTitle : NAVIGATION_TEXTS.walkUnavailable,
    showFast: walking,
    fast: state.fast,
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
