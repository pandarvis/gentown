import { ZONE_SOURCES, type DataAttribution, type ZoneSource } from '../data/zone/types';
import type { AppState, Store } from '../state';
import { SOURCE_LABELS, ZONE_LOAD_TEXTS as T, zoneLoadPanelView } from './zoneLoadPanelModel';

export interface ZoneLoadPanelOptions {
  store: Store<AppState>;
  /** « Réessayer » sur une source en échec. */
  onRetry(source: ZoneSource): void;
  /** « Recharger les données » (sans le cache). */
  onReload(): void;
}

export interface ZoneLoadPanelView {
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

/**
 * Panneau de chargement des données de la zone, en haut à droite de la vue 3D :
 * une ligne par source (« Bâtiments… 1 234 trouvés »), le message d'erreur et le bouton
 * « Réessayer » d'une source en échec, « Recharger les données » (sans le cache), puis
 * la construction de la ville 3D (« Construction de la ville… », triangles, ce qui manque).
 *
 * Monte aussi, en bas de la vue, les attributions des données chargées (IGN,
 * OpenStreetMap), obligatoires dès qu'elles sont affichées.
 */
export function mountZoneLoadPanel(parent: HTMLElement, options: ZoneLoadPanelOptions): ZoneLoadPanelView {
  const { store } = options;

  const panel = el('section', 'zone-load');
  panel.setAttribute('aria-label', T.title);
  panel.hidden = true;
  const title = el('h2', 'zone-load__title', T.title);
  const summary = el('p', 'zone-load__summary');
  summary.setAttribute('role', 'status');
  summary.setAttribute('aria-live', 'polite');
  // Temps écoulé : redessiné chaque seconde, donc hors de la zone annoncée (`summary`).
  const elapsed = el('p', 'zone-load__elapsed');
  elapsed.setAttribute('aria-hidden', 'true');
  const list = el('ul', 'zone-load__list');

  const rows = new Map<ZoneSource, { item: HTMLLIElement; text: HTMLSpanElement; error: HTMLParagraphElement; retry: HTMLButtonElement }>();
  for (const source of ZONE_SOURCES) {
    const item = el('li', 'zone-load__row');
    const text = el('span', 'zone-load__text');
    const error = el('p', 'zone-load__error');
    const retry = button('zone-map__button zone-load__retry', T.retry);
    retry.setAttribute('aria-label', `${T.retry} : ${SOURCE_LABELS[source]}`);
    retry.addEventListener('click', () => options.onRetry(source));
    item.append(text, error, retry);
    list.append(item);
    rows.set(source, { item, text, error, retry });
  }

  const reload = button('zone-map__button zone-load__reload', T.reload);
  reload.title = T.reloadTitle;
  reload.addEventListener('click', () => options.onReload());

  // Construction de la ville 3D, une fois les données arrivées.
  const cityLine = el('p', 'zone-load__city');
  cityLine.setAttribute('role', 'status');
  cityLine.setAttribute('aria-live', 'polite');
  const cityNotes = el('ul', 'zone-load__city-notes');

  panel.append(title, summary, elapsed, list, cityLine, cityNotes, reload);

  const attributions = el('footer', 'data-attributions');
  attributions.hidden = true;

  parent.append(panel, attributions);

  // Pendant un chargement, le résumé donne le temps écoulé : on le redessine chaque seconde.
  let ticker: ReturnType<typeof setInterval> | null = null;
  const stopTicker = (): void => {
    if (ticker !== null) clearInterval(ticker);
    ticker = null;
  };

  const renderPanel = (): void => {
    const { zoneLoad, city } = store.get();
    const view = zoneLoadPanelView(zoneLoad, city, Date.now());
    if (zoneLoad?.status === 'en-cours') {
      ticker ??= setInterval(renderPanel, 1000);
    } else {
      stopTicker();
    }
    panel.hidden = !view.visible;
    panel.setAttribute('aria-busy', String(view.busy));
    summary.textContent = view.summary;
    summary.dataset.kind = view.summaryKind;
    elapsed.textContent = view.elapsed ?? '';
    elapsed.hidden = view.elapsed === null;
    for (const row of view.rows) {
      const nodes = rows.get(row.source)!;
      nodes.item.dataset.status = row.status;
      nodes.text.textContent = row.text;
      nodes.error.textContent = row.error ?? '';
      nodes.error.hidden = row.error === null;
      nodes.retry.hidden = !row.canRetry;
    }
    reload.hidden = !view.canReload;
    cityLine.hidden = view.city === null;
    cityLine.textContent = view.city?.text ?? '';
    cityLine.dataset.kind = view.city?.kind ?? 'info';
    cityLine.dataset.busy = String(view.city?.busy ?? false);
    cityNotes.hidden = (view.city?.notes.length ?? 0) === 0;
    cityNotes.replaceChildren(...(view.city?.notes ?? []).map((note) => el('li', 'zone-load__city-note', note)));
  };

  let shown: readonly DataAttribution[] | null = null;
  const renderAttributions = (): void => {
    const list = store.get().zoneData?.attributions ?? [];
    if (list === shown) return;
    shown = list;
    attributions.hidden = list.length === 0;
    attributions.replaceChildren(el('span', 'data-attributions__label', T.attributionsLabel));
    list.forEach((attribution, index) => {
      const link = el('a', 'data-attributions__link', attribution.text);
      link.href = attribution.url;
      link.target = '_blank';
      link.rel = 'noopener';
      attributions.append(index > 0 ? ' · ' : ' ', link);
    });
  };

  const unsubscribe = store.subscribe((state, previous) => {
    if (state.zoneLoad !== previous.zoneLoad || state.city !== previous.city) renderPanel();
    if (state.zoneData !== previous.zoneData) renderAttributions();
  });
  renderPanel();
  renderAttributions();

  return {
    dispose() {
      unsubscribe();
      stopTicker();
      panel.remove();
      attributions.remove();
    },
  };
}
