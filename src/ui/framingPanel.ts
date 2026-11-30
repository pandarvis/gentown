import type { Object3D } from 'three';
import type { SceneExtent } from '../scene/city/stats';
import { buildExportFrame } from '../scene/exportFrame/exportFrame';
import {
  FORMAT_OPTIONS,
  frenchNumber,
  isFormatId,
  parseDimensionCm,
  resolveFormat,
  formatAspect,
} from '../scene/exportFrame/formats';
import {
  exportCamera,
  frameRect,
  metersPerCm,
  scaleIsMeaningful,
  type Projection,
  type ViewSnapshot,
  type Viewport,
} from '../scene/exportFrame/projection';
import {
  addSavedView,
  createViewId,
  defaultViewName,
  normalizeViewName,
  readSavedViews,
  removeSavedView,
  writeSavedViews,
  type SavedView,
} from '../scene/exportFrame/savedViews';
import { frameMarginsFor } from '../scene/exportFrame/settings';
import type { NavigationController } from '../scene/navigation/controller';
import type { AppState, Store } from '../state';
import { canFrame, FRAMING_TEXTS as T, frameTag, savedViewLine, scaleText, validatedText } from './framingPanelModel';
import { mountSvgExportSection } from './svgExportSection';

/** Ce que le mode « Cadrer » demande à la vue 3D (`createViewer`). */
export interface FramingViewer {
  readonly navigation: Pick<NavigationController, 'goToView'>;
  setProjection(projection: Projection): void;
  viewSnapshot(fresh?: boolean): ViewSnapshot;
  viewport(): Viewport;
  cityExtent(): SceneExtent | null;
  /** Ville affichée (groupe de `buildCity`) : source de l'export SVG. */
  readonly city: { readonly city: Object3D | null };
}

export interface FramingPanelOptions {
  readonly store: Store<AppState>;
  readonly viewer: FramingViewer;
  /** Stockage des vues enregistrées (par défaut `localStorage`). */
  readonly storage?: Storage | null;
}

export interface FramingPanelHandle {
  dispose(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, text: string, title?: string): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  if (title) node.title = title;
  return node;
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Mode « Cadrer » : un cadre au format de la pièce par-dessus la vue (hors du cadre
 * assombri, sans gêner la navigation), et un panneau à gauche : format, projection,
 * rappel de l'échelle, « Valider le cadrage » (→ `appState.exportFrame`) et vues
 * enregistrées (`localStorage`, par zone). Ouvert et fermé par `appState.framing.active`
 * (bouton « Cadrer la vue » du panneau de navigation).
 */
export function mountFramingPanel(parent: HTMLElement, options: FramingPanelOptions): FramingPanelHandle {
  const { store, viewer } = options;
  const storage = options.storage === undefined ? defaultStorage() : options.storage;

  // --- Cadre par-dessus la vue -----------------------------------------------------
  const overlay = el('div', 'frame-overlay');
  overlay.setAttribute('aria-hidden', 'true');
  const frame = el('div', 'frame-overlay__frame');
  const tag = el('span', 'frame-overlay__tag');
  frame.append(tag);
  overlay.append(frame);

  // --- Panneau --------------------------------------------------------------------
  const panel = el('section', 'framing-panel');
  panel.setAttribute('aria-label', T.panel);
  // Le clavier reste à la navigation sur les boutons du panneau (pas dans les champs).
  panel.dataset.navigationKeys = '';
  const title = el('h2', 'framing-panel__title', T.panel);
  const intro = el('p', 'framing-panel__intro', T.intro);

  const formatField = el('div', 'framing-panel__field');
  const formatLabel = el('label', 'framing-panel__label', T.format);
  const formatSelect = el('select', 'framing-panel__select');
  formatSelect.id = 'framing-format';
  formatLabel.htmlFor = formatSelect.id;
  for (const option of FORMAT_OPTIONS) {
    const node = el('option', '', option.label);
    node.value = option.id;
    formatSelect.append(node);
  }
  const custom = el('div', 'framing-panel__custom');
  const dimension = (label: string, id: string): { wrap: HTMLLabelElement; input: HTMLInputElement } => {
    const wrap = el('label', 'framing-panel__dimension');
    const text = el('span', 'framing-panel__dimension-label', label);
    const input = el('input', 'framing-panel__input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.id = id;
    input.autocomplete = 'off';
    wrap.append(text, input);
    return { wrap, input };
  };
  const widthField = dimension(T.width, 'framing-width');
  const heightField = dimension(T.height, 'framing-height');
  const times = el('span', 'framing-panel__times', '×');
  times.setAttribute('aria-hidden', 'true');
  const customError = el('p', 'framing-panel__error');
  customError.setAttribute('role', 'alert');
  custom.append(widthField.wrap, times, heightField.wrap);
  formatField.append(formatLabel, formatSelect, custom, customError);

  const projectionField = el('div', 'framing-panel__field');
  const projectionLabel = el('span', 'framing-panel__label', T.projection);
  projectionLabel.id = 'framing-projection-label';
  const projectionGroup = el('div', 'framing-panel__segments');
  projectionGroup.setAttribute('role', 'group');
  projectionGroup.setAttribute('aria-labelledby', projectionLabel.id);
  const perspective = button('framing-panel__segment', T.perspective, T.perspectiveHint);
  const orthographic = button('framing-panel__segment', T.orthographic, T.orthographicHint);
  projectionGroup.append(perspective, orthographic);
  const projectionHint = el('p', 'framing-panel__hint');
  projectionField.append(projectionLabel, projectionGroup, projectionHint);

  const scaleField = el('div', 'framing-panel__field');
  const scaleLine = el('p', 'framing-panel__scale');
  scaleLine.setAttribute('aria-live', 'off');
  scaleField.append(el('span', 'framing-panel__label', T.scale), scaleLine);

  const validate = button('framing-panel__button framing-panel__button--primary', T.validate, T.validateTitle);
  const validated = el('p', 'framing-panel__status');
  validated.setAttribute('role', 'status');

  const savedField = el('div', 'framing-panel__field framing-panel__saved');
  const savedTitle = el('h3', 'framing-panel__subtitle', T.saved);
  const saveRow = el('div', 'framing-panel__save');
  const nameInput = el('input', 'framing-panel__input framing-panel__name');
  nameInput.type = 'text';
  nameInput.maxLength = 60;
  nameInput.placeholder = T.savePlaceholder;
  nameInput.setAttribute('aria-label', T.saveName);
  nameInput.autocomplete = 'off';
  const save = button('framing-panel__button', T.save);
  saveRow.append(nameInput, save);
  const savedList = el('ul', 'framing-panel__list');
  const savedEmpty = el('p', 'framing-panel__empty', T.noSaved);
  const savedMessage = el('p', 'framing-panel__status');
  savedMessage.setAttribute('role', 'status');
  savedField.append(savedTitle, saveRow, savedMessage, savedList, savedEmpty);

  const close = button('framing-panel__close', '×', T.close);
  close.setAttribute('aria-label', T.close);

  panel.append(close, title, intro, formatField, projectionField, scaleField, validate, validated);
  // Export SVG de la vue validée : bouton, choix du contenu, progression (`svgExportSection.ts`).
  const svgExport = mountSvgExportSection(panel, { store, city: () => viewer.city.city });
  panel.append(savedField);
  parent.append(overlay, panel);

  // --- État ---------------------------------------------------------------------------

  let customValid = true;
  let savedViews: SavedView[] = [];
  let savedZone: AppState['zone'] = null;

  const setFraming = (patch: Partial<AppState['framing']>): void => {
    store.set({ framing: { ...store.get().framing, ...patch } });
  };

  /** Marges du cadre : la barre de navigation (en bas) peut passer sur deux lignes. */
  const marginsFor = (viewport: Viewport): ReturnType<typeof frameMarginsFor> => {
    const bar = document.querySelector('.nav-bar');
    const top = bar ? bar.getBoundingClientRect().top : NaN;
    return frameMarginsFor(viewport, Number.isFinite(top) && top > 0 ? window.innerHeight - top + 8 : 0);
  };

  const layoutFrame = (): void => {
    const { format } = store.get().framing;
    const viewport = viewer.viewport();
    const rect = frameRect(viewport, formatAspect(resolveFormat(format)), marginsFor(viewport));
    frame.style.left = `${rect.left}px`;
    frame.style.top = `${rect.top}px`;
    frame.style.width = `${rect.width}px`;
    frame.style.height = `${rect.height}px`;
  };

  const renderSaved = (): void => {
    savedEmpty.hidden = savedViews.length > 0;
    savedList.replaceChildren(
      ...savedViews.map((view) => {
        const item = el('li', 'framing-panel__item');
        const line = savedViewLine(view);
        const go = button('framing-panel__go', '', `${T.goTo} : ${line.name}`);
        go.append(el('span', 'framing-panel__go-name', line.name), el('span', 'framing-panel__go-detail', line.detail));
        go.addEventListener('click', () => {
          setFraming({ format: view.format, projection: view.projection, active: true });
          if (viewer.navigation.goToView({ mode: view.mode, position: view.position, target: view.target })) {
            savedMessage.textContent = '';
          }
        });
        const remove = button('framing-panel__remove', '×', `${T.remove} « ${line.name} »`);
        remove.setAttribute('aria-label', `${T.remove} la vue « ${line.name} »`);
        remove.addEventListener('click', () => {
          const zone = store.get().zone;
          if (!zone) return;
          savedViews = removeSavedView(savedViews, view.id);
          writeSavedViews(storage, zone, savedViews);
          savedMessage.textContent = `Vue « ${line.name} » supprimée.`;
          renderSaved();
        });
        item.append(go, remove);
        return item;
      }),
    );
  };

  const render = (): void => {
    const state = store.get();
    const active = state.framing.active && canFrame(state);
    overlay.hidden = !active;
    panel.hidden = !active;
    document.body.classList.toggle('is-framing', active);
    // La vue n'est rendue en orthographique que pendant le cadrage.
    viewer.setProjection(active ? state.framing.projection : 'perspective');

    const zone = state.zone;
    if (zone !== savedZone) {
      savedZone = zone;
      savedViews = zone ? readSavedViews(storage, zone) : [];
      savedMessage.textContent = '';
      renderSaved();
    }
    if (!active) return;

    const { format, projection } = state.framing;
    formatSelect.value = format.id;
    custom.hidden = format.id !== 'sur-mesure';
    if (document.activeElement !== widthField.input) widthField.input.value = frenchNumber(format.customWidthCm);
    if (document.activeElement !== heightField.input) heightField.input.value = frenchNumber(format.customHeightCm);
    customError.hidden = customValid || format.id !== 'sur-mesure';
    perspective.setAttribute('aria-pressed', String(projection === 'perspective'));
    orthographic.setAttribute('aria-pressed', String(projection === 'orthographique'));
    projectionHint.textContent = projection === 'perspective' ? T.perspectiveHint : T.orthographicHint;
    tag.textContent = frameTag(format, projection);
    const busy = state.navigation.transition;
    validate.disabled = busy || (format.id === 'sur-mesure' && !customValid);
    validate.title = busy ? T.busy : T.validateTitle;
    save.disabled = busy;
    validated.textContent = validatedText(state.exportFrame);
    layoutFrame();
    updateScale();
  };

  // Rappel de l'échelle : suit la caméra, quatre fois par seconde au plus.
  let lastScale = '';
  function updateScale(): void {
    const state = store.get();
    if (!state.framing.active) return;
    const { format, projection } = state.framing;
    const view = viewer.viewSnapshot(false);
    let perCm: number | null = null;
    if (scaleIsMeaningful(view.mode, projection)) {
      const viewport = viewer.viewport();
      const resolved = resolveFormat(format);
      const aspect = formatAspect(resolved);
      const rect = frameRect(viewport, aspect, marginsFor(viewport));
      const camera = exportCamera(view, projection, rect.height / Math.max(1, viewport.height), aspect);
      perCm = metersPerCm(camera, view.referenceDistance, resolved.heightMm);
    }
    const text = scaleText(view.mode, projection, perCm);
    if (text !== lastScale) {
      lastScale = text;
      scaleLine.textContent = text;
    }
  }
  const scaleTimer = setInterval(updateScale, 250);

  // --- Événements -----------------------------------------------------------------

  formatSelect.addEventListener('change', () => {
    const id = formatSelect.value;
    if (isFormatId(id)) setFraming({ format: { ...store.get().framing.format, id } });
  });
  const onDimension = (): void => {
    const width = parseDimensionCm(widthField.input.value);
    const height = parseDimensionCm(heightField.input.value);
    customValid = width.ok && height.ok;
    const problem = !width.ok ? `Largeur : ${width.message}` : !height.ok ? `Hauteur : ${height.message}` : '';
    customError.textContent = problem;
    if (width.ok && height.ok) {
      setFraming({ format: { ...store.get().framing.format, customWidthCm: width.cm, customHeightCm: height.cm } });
    }
    render();
  };
  widthField.input.addEventListener('input', onDimension);
  heightField.input.addEventListener('input', onDimension);

  perspective.addEventListener('click', () => setFraming({ projection: 'perspective' }));
  orthographic.addEventListener('click', () => setFraming({ projection: 'orthographique' }));
  close.addEventListener('click', () => setFraming({ active: false }));

  validate.addEventListener('click', () => {
    const state = store.get();
    if (!state.zone || !canFrame(state)) return;
    const viewport = viewer.viewport();
    store.set({
      exportFrame: buildExportFrame({
        view: viewer.viewSnapshot(true),
        projection: state.framing.projection,
        format: resolveFormat(state.framing.format),
        viewport,
        margins: marginsFor(viewport),
        zone: state.zone,
        extent: viewer.cityExtent(),
        now: new Date(),
        // Niveau de détail des bâtiments à exporter (en Détaillé : complet dans tout le cadre).
        detail: state.buildingDetail,
      }),
    });
  });

  const saveView = (): void => {
    const state = store.get();
    if (!state.zone) return;
    const view = viewer.viewSnapshot(true);
    const d = view.referenceDistance;
    const now = new Date();
    const saved: SavedView = {
      id: createViewId(now),
      name: normalizeViewName(nameInput.value) || defaultViewName(savedViews),
      savedAt: now.toISOString(),
      mode: view.mode,
      position: { ...view.position },
      target: {
        x: view.position.x + view.direction.x * d,
        y: view.position.y + view.direction.y * d,
        z: view.position.z + view.direction.z * d,
      },
      projection: state.framing.projection,
      format: state.framing.format,
    };
    const next = addSavedView(savedViews, saved);
    if (!writeSavedViews(storage, state.zone, next)) {
      savedMessage.textContent = T.storageRefused;
      return;
    }
    savedViews = next;
    nameInput.value = '';
    savedMessage.textContent = `Vue « ${saved.name} » enregistrée.`;
    renderSaved();
  };
  save.addEventListener('click', saveView);
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveView();
    }
  });

  const onResize = (): void => {
    if (store.get().framing.active) layoutFrame();
  };
  window.addEventListener('resize', onResize);

  const unsubscribe = store.subscribe((state, previous) => {
    if (
      state.framing !== previous.framing ||
      state.exportFrame !== previous.exportFrame ||
      state.zone !== previous.zone ||
      state.city !== previous.city ||
      state.navigation !== previous.navigation
    ) {
      render();
    }
  });
  render();

  return {
    dispose() {
      unsubscribe();
      svgExport.dispose();
      clearInterval(scaleTimer);
      window.removeEventListener('resize', onResize);
      document.body.classList.remove('is-framing');
      overlay.remove();
      panel.remove();
    },
  };
}
