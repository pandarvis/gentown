/**
 * Textes et état d'affichage de l'export SVG (panneau de cadrage) : choix du contenu,
 * aperçu en couleurs, bouton, progression, compte rendu. Logique pure, testée sans DOM.
 */
import type { SvgExportPhase, SvgExportStats } from '../scene/export/svgExport';
import type { SvgExportMode } from '../scene/export/svg';
import type { AppState } from '../state';
import { canFrame } from './framingPanelModel';

export const SVG_EXPORT_TEXTS = {
  title: 'Export SVG',
  content: 'Contenu du fichier',
  visible: 'Visible seulement (recommandé)',
  visibleHint: 'Parties cachées retirées : aucune forme n’en recouvre une autre.',
  stacked: 'Facettes empilées',
  stackedHint: 'Facettes entières, de l’arrière vers l’avant : plus rapide, mais les parties cachées restent dans le fichier.',
  preview: 'Aperçu en couleurs',
  previewHint: 'Pour vérifier à l’œil. Sans cette case, aucune couleur n’est imposée (contours noirs).',
  export: 'Exporter en SVG',
  exportTitle: 'Produire le fichier SVG de la vue cadrée validée',
  needFrame: 'Validez d’abord le cadrage : l’export suit exactement la vue validée.',
  needCity: 'Disponible quand la ville est construite',
  running: 'Export en cours…',
  cancel: 'Annuler',
  cancelled: 'Export annulé.',
} as const;

/** Bouton « Exporter en SVG » : actif quand un cadrage est validé et la ville prête, hors export en cours. */
export function svgExportButtonView(
  state: Pick<AppState, 'zone' | 'city' | 'exportFrame'>,
  running: boolean,
): { readonly disabled: boolean; readonly title: string } {
  if (!canFrame(state)) return { disabled: true, title: SVG_EXPORT_TEXTS.needCity };
  if (!state.exportFrame) return { disabled: true, title: SVG_EXPORT_TEXTS.needFrame };
  if (running) return { disabled: true, title: SVG_EXPORT_TEXTS.running };
  return { disabled: false, title: SVG_EXPORT_TEXTS.exportTitle };
}

/** Indication sous les choix de contenu. */
export function svgModeHint(mode: SvgExportMode): string {
  return mode === 'visible' ? SVG_EXPORT_TEXTS.visibleHint : SVG_EXPORT_TEXTS.stackedHint;
}

const PHASES: Readonly<Record<SvgExportPhase, string>> = {
  facettes: 'Facettes du cadre',
  'parties-cachees': 'Parties cachées',
  ecriture: 'Écriture du fichier',
};

/** « Parties cachées… 45 % ». */
export function svgProgressText(fraction: number, phase: SvgExportPhase): string {
  const percent = Math.floor(Math.min(1, Math.max(0, fraction)) * 100);
  return `${PHASES[phase]}… ${percent} %`;
}

const number = (value: number, digits = 0): string =>
  value.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** « 850 Ko », « 1,2 Mo ». */
export function fileSizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} octets`;
  if (bytes < 1e6) return `${number(Math.round(bytes / 1000))} Ko`;
  return `${number(bytes / 1e6, 1)} Mo`;
}

/** Compte rendu d'un export réussi. */
export function svgResultText(fileName: string, stats: SvgExportStats): string {
  const seconds = stats.timings.totalMs / 1000;
  const duration = seconds < 10 ? `${number(seconds, 1)} s` : `${number(Math.round(seconds))} s`;
  const hidden = stats.hidden ? `, ${number(stats.hidden.hiddenFacets)} facettes entièrement cachées retirées` : '';
  return `${fileName} : ${number(stats.elements)} polygones${hidden}, ${fileSizeText(stats.bytes)}, en ${duration}.`;
}

/** Message d'échec (en français). */
export function svgErrorText(error: unknown): string {
  if (error instanceof DOMException && error.name === 'AbortError') return SVG_EXPORT_TEXTS.cancelled;
  const message = error instanceof Error ? error.message : String(error);
  return `L’export a échoué : ${message}`;
}
