import type { Object3D } from 'three';
import type { SvgExportMode } from '../scene/export/svg';
import type { AppState, Store } from '../state';
import {
  svgErrorText,
  svgExportButtonView,
  SVG_EXPORT_TEXTS as T,
  svgModeHint,
  svgProgressText,
  svgResultText,
} from './svgExportModel';

export interface SvgExportSectionOptions {
  readonly store: Store<AppState>;
  /** Le groupe « ville » affiché (`buildCity`), ou `null`. */
  city(): Object3D | null;
  /** Remet le fichier à l'utilisatrice (par défaut : téléchargement par le navigateur). */
  download?(fileName: string, svg: string): void;
}

export interface SvgExportSectionHandle {
  readonly element: HTMLElement;
  /** Annule l'export en cours, s'il y en a un. */
  cancel(): void;
  dispose(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, text: string): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  return node;
}

/** Téléchargement d'un texte par le navigateur. */
export function downloadSvg(fileName: string, svg: string): void {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Section « Export SVG » du panneau de cadrage : contenu (visible seulement / facettes
 * empilées), aperçu en couleurs, bouton « Exporter en SVG » (actif quand un cadrage est
 * validé), progression et annulation pendant le calcul, téléchargement du fichier
 * `gentown-<commune>-<date>-<format>.svg`. Le calcul (`exportSvg`, chargé à la demande
 * avec Clipper) se fait par tranches : l'interface reste fluide.
 */
export function mountSvgExportSection(parent: HTMLElement, options: SvgExportSectionOptions): SvgExportSectionHandle {
  const { store } = options;
  const download = options.download ?? downloadSvg;

  const section = el('div', 'framing-panel__field framing-panel__export');
  const title = el('h3', 'framing-panel__subtitle', T.title);

  const contentLabel = el('span', 'framing-panel__label framing-panel__label--small', T.content);
  contentLabel.id = 'svg-export-content-label';
  const modes = el('div', 'framing-panel__segments framing-panel__segments--stacked');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-labelledby', contentLabel.id);
  const visible = button('framing-panel__segment', T.visible);
  const stacked = button('framing-panel__segment', T.stacked);
  modes.append(visible, stacked);
  const modeHint = el('p', 'framing-panel__hint');

  const previewLabel = el('label', 'framing-panel__check');
  const preview = el('input', 'framing-panel__checkbox');
  preview.type = 'checkbox';
  previewLabel.append(preview, document.createTextNode(` ${T.preview}`));
  previewLabel.title = T.previewHint;

  const exportButton = button('framing-panel__button framing-panel__button--primary', T.export);
  const progressRow = el('div', 'framing-panel__progress');
  const progress = el('progress', 'framing-panel__bar');
  progress.max = 1;
  progress.value = 0;
  const cancelButton = button('framing-panel__button framing-panel__cancel', T.cancel);
  progressRow.append(progress, cancelButton);
  const progressText = el('p', 'framing-panel__hint framing-panel__progress-text');
  progressText.setAttribute('aria-live', 'polite');
  const status = el('p', 'framing-panel__status');
  status.setAttribute('role', 'status');
  const error = el('p', 'framing-panel__error');
  error.setAttribute('role', 'alert');

  section.append(title, contentLabel, modes, modeHint, previewLabel, exportButton, progressRow, progressText, status, error);
  parent.append(section);

  let mode: SvgExportMode = 'visible';
  let running: AbortController | null = null;

  const render = (): void => {
    const view = svgExportButtonView(store.get(), running !== null);
    exportButton.disabled = view.disabled;
    exportButton.title = view.title;
    visible.setAttribute('aria-pressed', String(mode === 'visible'));
    stacked.setAttribute('aria-pressed', String(mode === 'empile'));
    visible.disabled = running !== null;
    stacked.disabled = running !== null;
    preview.disabled = running !== null;
    modeHint.textContent = svgModeHint(mode);
    progressRow.hidden = running === null;
    progressText.hidden = running === null;
    error.hidden = error.textContent === '';
  };

  const cancel = (): void => {
    running?.abort();
  };

  const run = async (): Promise<void> => {
    const state = store.get();
    const frame = state.exportFrame;
    const city = options.city();
    if (!frame || !city || running) return;
    const controller = new AbortController();
    running = controller;
    status.textContent = '';
    error.textContent = '';
    progress.value = 0;
    progressText.textContent = svgProgressText(0, 'facettes');
    render();
    try {
      const { exportSvg } = await import('../scene/export/svgExport');
      const result = await exportSvg(city, frame, {
        mode,
        colorPreview: preview.checked,
        commune: state.commune,
        signal: controller.signal,
        onProgress: (fraction, phase) => {
          progress.value = fraction;
          progressText.textContent = svgProgressText(fraction, phase);
        },
      });
      if (controller.signal.aborted) throw new DOMException(T.cancelled, 'AbortError');
      download(result.fileName, result.svg);
      status.textContent = svgResultText(result.fileName, result.stats);
      if (import.meta.env?.DEV) console.info('Export SVG', result.fileName, result.stats);
    } catch (problem) {
      if (problem instanceof DOMException && problem.name === 'AbortError') status.textContent = T.cancelled;
      else {
        console.error(problem);
        error.textContent = svgErrorText(problem);
      }
    } finally {
      if (running === controller) running = null;
      render();
    }
  };

  visible.addEventListener('click', () => {
    mode = 'visible';
    render();
  });
  stacked.addEventListener('click', () => {
    mode = 'empile';
    render();
  });
  exportButton.addEventListener('click', () => void run());
  cancelButton.addEventListener('click', cancel);

  const unsubscribe = store.subscribe((state, previous) => {
    // Un autre cadrage, une autre ville, ou la fin du cadrage : l'export en cours n'a plus de sens.
    if (running && (state.exportFrame !== previous.exportFrame || state.city !== previous.city || !state.framing.active)) cancel();
    if (state.exportFrame !== previous.exportFrame || state.city !== previous.city || state.zone !== previous.zone) render();
  });
  render();

  return {
    element: section,
    cancel,
    dispose() {
      cancel();
      unsubscribe();
      section.remove();
    },
  };
}
