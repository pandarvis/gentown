import { describeCommune, type Commune } from '../geo/communes';
import { onCommuneChange, type AppState, type Store } from '../state';
import { CommuneSearchModel, type CommuneSearchModelOptions, type SearchViewState } from './communeSearchModel';

export interface CommuneSearchOptions {
  search: CommuneSearchModelOptions['search'];
  choose: CommuneSearchModelOptions['choose'];
  /** État de l'application, pour afficher la commune choisie. */
  store: Store<AppState>;
}

export interface CommuneSearchView {
  element: HTMLElement;
  dispose(): void;
}

let instanceCount = 0;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Panneau de recherche de commune, posé par-dessus la vue 3D : champ de saisie,
 * suggestions (nom, département, code postal), message d'état et commune choisie.
 * Suit le motif « combobox » de l'ARIA pour rester utilisable au clavier.
 */
export function mountCommuneSearch(parent: HTMLElement, options: CommuneSearchOptions): CommuneSearchView {
  const id = `commune-search-${++instanceCount}`;
  const model = new CommuneSearchModel({ search: options.search, choose: options.choose });

  const panel = el('section', 'commune-search');
  panel.setAttribute('aria-label', 'Recherche de commune');

  const label = el('label', 'commune-search__label', 'Commune');
  label.htmlFor = `${id}-input`;

  const input = el('input', 'commune-search__input');
  input.id = `${id}-input`;
  input.type = 'search';
  input.placeholder = 'Nom de la commune, par exemple Albi';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', `${id}-list`);
  input.setAttribute('aria-expanded', 'false');

  const list = el('ul', 'commune-search__list');
  list.id = `${id}-list`;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Communes proposées');
  list.hidden = true;

  const status = el('p', 'commune-search__status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const selected = el('p', 'commune-search__selected');
  selected.hidden = true;

  panel.append(label, input, list, status, selected);
  parent.append(panel);

  // --- Rendu -------------------------------------------------------------------

  let renderedSuggestions: readonly Commune[] | undefined;

  const renderList = (state: SearchViewState): void => {
    if (state.suggestions !== renderedSuggestions) {
      renderedSuggestions = state.suggestions;
      list.replaceChildren(
        ...state.suggestions.map((commune, index) => {
          const option = el('li', 'commune-search__option');
          option.id = `${id}-option-${index}`;
          option.setAttribute('role', 'option');
          option.dataset.index = String(index);
          option.append(
            el('span', 'commune-search__name', commune.nom),
            el('span', 'commune-search__detail', describeCommune(commune)),
          );
          return option;
        }),
      );
    }
    for (const option of list.children) {
      const active = Number((option as HTMLElement).dataset.index) === state.activeIndex;
      option.setAttribute('aria-selected', String(active));
      option.classList.toggle('is-active', active);
      if (active) option.scrollIntoView({ block: 'nearest' });
    }
  };

  const render = (state: SearchViewState): void => {
    if (input.value !== state.query) input.value = state.query;

    renderList(state);
    const open = state.open && state.suggestions.length > 0;
    list.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    if (open && state.activeIndex >= 0) {
      input.setAttribute('aria-activedescendant', `${id}-option-${state.activeIndex}`);
    } else {
      input.removeAttribute('aria-activedescendant');
    }

    const s = state.status;
    const message =
      s.kind === 'loading' ? 'Recherche…' : 'message' in s ? s.message : '';
    status.textContent = message;
    status.hidden = message.length === 0;
    status.dataset.kind = s.kind;
    panel.setAttribute('aria-busy', String(s.kind === 'loading' || s.kind === 'choosing'));
  };

  const renderSelected = (commune: Commune | null): void => {
    selected.hidden = commune === null;
    if (!commune) {
      selected.replaceChildren();
      return;
    }
    selected.replaceChildren(
      el('span', 'commune-search__selected-label', 'Commune choisie'),
      el('strong', 'commune-search__selected-name', commune.nom),
      el('span', 'commune-search__detail', describeCommune(commune)),
    );
  };

  const unsubscribeModel = model.subscribe(render);
  const unsubscribeStore = onCommuneChange(options.store, renderSelected);
  render(model.state);
  renderSelected(options.store.get().commune);

  // --- Événements -------------------------------------------------------------

  const onInput = (): void => model.setQuery(input.value);
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    if (model.handleKey(event.key)) event.preventDefault();
  };
  const onFocus = (): void => model.reopen();
  const onBlur = (): void => model.close();

  const optionIndex = (event: Event): number | undefined => {
    const option = (event.target as Element | null)?.closest<HTMLElement>('.commune-search__option');
    return option ? Number(option.dataset.index) : undefined;
  };
  // mousedown plutôt que click : le choix se fait avant que le champ ne perde le focus.
  const onListMouseDown = (event: MouseEvent): void => {
    event.preventDefault();
    if (event.button !== 0) return;
    const index = optionIndex(event);
    if (index !== undefined) void model.choose(index);
  };
  const onListMouseMove = (event: MouseEvent): void => {
    const index = optionIndex(event);
    if (index !== undefined) model.setActive(index);
  };

  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKeyDown);
  input.addEventListener('focus', onFocus);
  input.addEventListener('blur', onBlur);
  list.addEventListener('mousedown', onListMouseDown);
  list.addEventListener('mousemove', onListMouseMove);

  return {
    element: panel,
    dispose(): void {
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKeyDown);
      input.removeEventListener('focus', onFocus);
      input.removeEventListener('blur', onBlur);
      list.removeEventListener('mousedown', onListMouseDown);
      list.removeEventListener('mousemove', onListMouseMove);
      unsubscribeModel();
      unsubscribeStore();
      model.dispose();
      panel.remove();
    },
  };
}
