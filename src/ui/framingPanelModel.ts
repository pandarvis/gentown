/**
 * Textes et état d'affichage du mode « Cadrer » : bouton du panneau de navigation, cadre
 * par-dessus la vue, panneau (format, projection, échelle, validation, vues enregistrées).
 * Logique pure, testée sans DOM.
 */
import type { ExportFrame } from '../scene/exportFrame/exportFrame';
import { resolveFormat, type FormatChoice } from '../scene/exportFrame/formats';
import {
  scaleIsMeaningful,
  scaleLabel,
  scaleRatioLabel,
  type Projection,
} from '../scene/exportFrame/projection';
import type { SavedView } from '../scene/exportFrame/savedViews';
import type { NavigationMode } from '../scene/navigation/settings';
import type { AppState } from '../state';

export const FRAMING_TEXTS = {
  open: 'Cadrer la vue',
  openTitle: 'Afficher le cadre de la pièce à fabriquer, choisir son format et la projection',
  close: 'Terminer le cadrage',
  unavailable: 'Disponible quand la ville est construite',
  panel: 'Cadrer la vue',
  intro: 'Ajustez la vue à travers le cadre : glisser, molette, Z Q S D, ou vue piéton.',
  format: 'Format de la pièce',
  width: 'Largeur (cm)',
  height: 'Hauteur (cm)',
  projection: 'Projection',
  perspective: 'Perspective',
  perspectiveHint: 'La vue telle qu’on la voit : les lointains rapetissent.',
  orthographic: 'Orthographique',
  orthographicHint: 'Sans point de fuite, comme une maquette : souvent plus simple à réaliser en bois.',
  scale: 'Échelle',
  validate: 'Valider le cadrage',
  validateTitle: 'Retenir exactement cette vue pour l’export',
  busy: 'Patientez pendant le déplacement…',
  saved: 'Vues enregistrées',
  saveName: 'Nom de la vue',
  savePlaceholder: 'Par exemple : Cathédrale depuis le Tarn',
  save: 'Enregistrer cette vue',
  noSaved: 'Aucune vue enregistrée pour cette zone.',
  goTo: 'Revenir à cette vue',
  remove: 'Supprimer',
  storageRefused: 'Impossible d’enregistrer : le navigateur refuse le stockage local.',
} as const;

/** Le cadrage est-il possible ? Il faut une zone et une ville affichée. */
export function canFrame(state: Pick<AppState, 'zone' | 'city'>): boolean {
  return state.zone !== null && state.city?.status === 'prete';
}

/** Bouton « Cadrer la vue » du panneau de navigation. */
export function framingButtonView(state: Pick<AppState, 'zone' | 'city' | 'framing'>): {
  readonly label: string;
  readonly title: string;
  readonly pressed: boolean;
  readonly disabled: boolean;
} {
  const available = canFrame(state);
  const active = state.framing.active && available;
  return {
    label: FRAMING_TEXTS.open,
    title: !available ? FRAMING_TEXTS.unavailable : active ? FRAMING_TEXTS.close : FRAMING_TEXTS.openTitle,
    pressed: active,
    disabled: !available,
  };
}

/** Étiquette du cadre : « A4 paysage · perspective ». */
export function frameTag(format: FormatChoice, projection: Projection): string {
  return `${resolveFormat(format).label} · ${projection === 'perspective' ? 'perspective' : 'orthographique'}`;
}

/**
 * Rappel de l'échelle, quand il a un sens : vue du ciel en perspective (approchée, au
 * centre de la vue), orthographique (la même dans toute la profondeur). En vue piéton
 * en perspective : expliqué, sans chiffre.
 */
export function scaleText(mode: NavigationMode, projection: Projection, metersPerCm: number | null): string {
  if (!scaleIsMeaningful(mode, projection)) return 'Échelle variable en vue piéton : ce qui est proche paraît plus grand.';
  if (metersPerCm === null || !(metersPerCm > 0)) return '';
  const label = `${scaleLabel(metersPerCm)} (${scaleRatioLabel(metersPerCm)})`;
  return projection === 'orthographique'
    ? `${label}, à la même échelle dans toute la profondeur.`
    : `${label} au centre de la vue (approché : le proche paraît plus grand).`;
}

/** Heure locale « 14 h 32 ». */
function clock(iso: string): string {
  const date = new Date(iso);
  return `${date.getHours()} h ${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Ligne de confirmation après « Valider le cadrage ». */
export function validatedText(frame: ExportFrame | null): string {
  if (!frame) return '';
  const projection = frame.camera.projection === 'perspective' ? 'perspective' : 'orthographique';
  const scale = frame.scale.label && (frame.camera.projection === 'orthographique' || frame.view.mode === 'ciel') ? `, ${frame.scale.label}` : '';
  return `Cadrage validé à ${clock(frame.createdAt)} : ${frame.format.label}, ${projection}${scale}.`;
}

/** Une ligne de la liste des vues enregistrées. */
export function savedViewLine(view: SavedView): { readonly name: string; readonly detail: string } {
  const where = view.mode === 'ciel' ? 'vue du ciel' : 'vue piéton';
  const projection = view.projection === 'perspective' ? 'perspective' : 'orthographique';
  return { name: view.name, detail: `${resolveFormat(view.format).label}, ${projection}, ${where}` };
}
