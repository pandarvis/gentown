/**
 * Ce que le panneau de la carte affiche à propos de la zone en cours de tracé :
 * dimensions, message, possibilité de valider. Logique pure, sans DOM ni Leaflet.
 */
import {
  ZONE_LIMITS,
  adjustmentMessage,
  checkZone,
  formatArea,
  formatLength,
  formatMeters,
  largeZoneNotice,
  type ZoneAdjustment,
  type ZoneLimits,
} from '../geo/zone';
import type { GeoBBox } from '../geo/types';

export interface ZonePanelState {
  /** Dimensions affichées, ou `null` si la zone n'est pas mesurable. */
  readonly dimensions: { readonly width: string; readonly height: string; readonly area: string } | null;
  /** Message à afficher sous les dimensions, ou `null`. */
  readonly message: string | null;
  /** `error` : la zone ne peut pas être validée ; `warning` : le tracé a été corrigé. */
  readonly messageKind: 'error' | 'warning' | 'info';
  /** Vrai si le bouton « Valider la zone » est actif. */
  readonly canValidate: boolean;
  /** Avertissement en plus du message (grande zone : premier chargement plus long), ou `null`. */
  readonly notice: string | null;
}

export const ZONE_PANEL_TEXTS = {
  title: 'Choisissez la zone à modéliser',
  help:
    'Faites glisser le cadre orange pour le déplacer. Tirez sur ses coins pour changer sa taille. ' +
    'Pour repartir de zéro, cliquez sur « Tracer une autre zone », puis faites glisser sur la carte.',
  drawing: 'Faites glisser sur la carte pour tracer la zone (Échap pour annuler).',
  noZone: 'Aucune zone pour le moment : cliquez sur « Tracer une autre zone », puis faites glisser sur la carte.',
  validate: 'Valider la zone',
  draw: 'Tracer une autre zone',
  cancelDraw: 'Annuler le tracé',
  reset: 'Revenir à la zone proposée',
  close: 'Fermer sans changer',
  edit: 'Modifier la zone',
  choose: 'Choisir la zone',
  summaryLabel: 'Zone à modéliser',
  summaryMissing: 'Aucune zone choisie',
  width: 'Largeur (ouest → est)',
  height: 'Hauteur (sud → nord)',
  area: 'Surface',
  mapLabel: 'Carte de la commune',
} as const;

/** Rappel des limites : « Taille permise : de 100 m à 6 km de côté. » */
export function limitsText(limits: ZoneLimits = ZONE_LIMITS): string {
  return `Taille permise : de ${formatLength(limits.minSide)} à ${formatLength(limits.maxSide)} de côté.`;
}

/** État du panneau pour la zone `draft`, après une éventuelle correction `adjustment`. */
export function zonePanelState(
  draft: GeoBBox | null,
  adjustment: ZoneAdjustment = null,
  limits: ZoneLimits = ZONE_LIMITS,
): ZonePanelState {
  if (!draft) {
    return { dimensions: null, message: ZONE_PANEL_TEXTS.noZone, messageKind: 'info', canValidate: false, notice: null };
  }
  const check = checkZone(draft, limits);
  const dimensions = check.size
    ? {
        width: formatMeters(check.size.width),
        height: formatMeters(check.size.height),
        area: formatArea(check.size.area),
      }
    : null;
  if (!check.ok) {
    return { dimensions, message: check.message, messageKind: 'error', canValidate: false, notice: null };
  }
  const notice = largeZoneNotice(check.size);
  const corrected = adjustmentMessage(adjustment, limits);
  return corrected
    ? { dimensions, message: corrected, messageKind: 'warning', canValidate: true, notice }
    : { dimensions, message: limitsText(limits), messageKind: 'info', canValidate: true, notice };
}
