import {
  CommuneSearchError,
  MESSAGES,
  aucuneCommuneMessage,
  isAbortError,
  isQueryLongEnough,
  normalizeQuery,
  type Commune,
} from '../geo/communes';

/** Délai d'anti-rebond entre la dernière frappe et la recherche, en millisecondes. */
export const DEBOUNCE_MS = 250;

export type SearchStatus =
  | { kind: 'idle' }
  /** Saisie trop courte : simple indication, pas une erreur. */
  | { kind: 'hint'; message: string }
  | { kind: 'loading' }
  | { kind: 'results' }
  | { kind: 'empty'; message: string }
  | { kind: 'error'; message: string }
  /** Une commune vient d'être choisie et se charge (contour). */
  | { kind: 'choosing'; message: string };

export interface SearchViewState {
  query: string;
  suggestions: readonly Commune[];
  /** Suggestion mise en avant (clavier ou souris), -1 si aucune. */
  activeIndex: number;
  /** Vrai quand la liste des suggestions est affichée. */
  open: boolean;
  status: SearchStatus;
}

export interface CommuneSearchModelOptions {
  search(query: string, signal: AbortSignal): Promise<Commune[]>;
  /** Appelé quand l'utilisatrice choisit une commune. */
  choose(commune: Commune, signal: AbortSignal): Promise<void> | void;
  debounceMs?: number;
}

const INITIAL_STATE: SearchViewState = {
  query: '',
  suggestions: [],
  activeIndex: -1,
  open: false,
  status: { kind: 'idle' },
};

function errorMessage(error: unknown): string {
  return error instanceof CommuneSearchError ? error.message : MESSAGES.reseau;
}

/**
 * Logique du champ de recherche de commune, indépendante du DOM : anti-rebond,
 * annulation des recherches dépassées, navigation au clavier, choix.
 */
export class CommuneSearchModel {
  private current: SearchViewState = INITIAL_STATE;
  private readonly listeners = new Set<(state: SearchViewState) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private searchController: AbortController | undefined;
  private chooseController: AbortController | undefined;
  private readonly debounceMs: number;

  constructor(private readonly options: CommuneSearchModelOptions) {
    this.debounceMs = options.debounceMs ?? DEBOUNCE_MS;
  }

  get state(): SearchViewState {
    return this.current;
  }

  subscribe(listener: (state: SearchViewState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** À appeler à chaque modification du texte saisi. */
  setQuery(query: string): void {
    this.cancelSearch();
    const trimmed = normalizeQuery(query);

    if (trimmed.length === 0) {
      this.update({ query, suggestions: [], activeIndex: -1, open: false, status: { kind: 'idle' } });
      return;
    }
    if (!isQueryLongEnough(trimmed)) {
      this.update({
        query,
        suggestions: [],
        activeIndex: -1,
        open: false,
        status: { kind: 'hint', message: MESSAGES.saisieTropCourte },
      });
      return;
    }

    // Les anciennes suggestions restent visibles pendant le chargement, sans sélection.
    this.update({ query, activeIndex: -1, status: { kind: 'loading' } });
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.runSearch(trimmed);
    }, this.debounceMs);
  }

  /**
   * Traite une touche du clavier. Renvoie vrai si la touche a été utilisée
   * (la vue doit alors empêcher son effet par défaut).
   */
  handleKey(key: string): boolean {
    const { open, suggestions, activeIndex, status, query } = this.current;
    switch (key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (suggestions.length === 0) return false;
        if (!open) {
          this.update({ open: true, activeIndex: key === 'ArrowDown' ? 0 : suggestions.length - 1 });
          return true;
        }
        const step = key === 'ArrowDown' ? 1 : -1;
        // -1 (aucune) fait partie du cycle : on peut revenir au texte saisi.
        const count = suggestions.length + 1;
        const next = ((activeIndex + 1 + step + count) % count) - 1;
        this.update({ activeIndex: next });
        return true;
      }
      case 'Enter': {
        // Pendant un chargement, seule une suggestion explicitement mise en avant est choisie.
        if (open && suggestions.length > 0 && (activeIndex >= 0 || status.kind !== 'loading')) {
          void this.choose(activeIndex >= 0 ? activeIndex : 0);
          return true;
        }
        if (this.timer !== undefined) {
          // Entrée avant la fin de l'anti-rebond : on cherche tout de suite.
          clearTimeout(this.timer);
          this.timer = undefined;
          void this.runSearch(normalizeQuery(query));
          return true;
        }
        return false;
      }
      case 'Escape': {
        if (open) {
          this.close();
          return true;
        }
        if (query.length > 0) {
          this.setQuery('');
          return true;
        }
        return false;
      }
      default:
        return false;
    }
  }

  /** Met en avant une suggestion (survol de la souris). */
  setActive(index: number): void {
    if (index >= -1 && index < this.current.suggestions.length && index !== this.current.activeIndex) {
      this.update({ activeIndex: index });
    }
  }

  /** Rouvre la liste (par exemple quand le champ reprend le focus). */
  reopen(): void {
    if (!this.current.open && this.current.status.kind === 'results' && this.current.suggestions.length > 0) {
      this.update({ open: true });
    }
  }

  close(): void {
    if (this.current.open || this.current.activeIndex !== -1) {
      this.update({ open: false, activeIndex: -1 });
    }
  }

  /** Choisit la suggestion d'indice `index`. */
  async choose(index: number): Promise<void> {
    const commune = this.current.suggestions[index];
    if (!commune) return;

    this.cancelSearch();
    this.chooseController?.abort();
    const controller = new AbortController();
    this.chooseController = controller;

    this.update({
      query: commune.nom,
      suggestions: [],
      activeIndex: -1,
      open: false,
      status: { kind: 'choosing', message: `Chargement de ${commune.nom}…` },
    });

    try {
      await this.options.choose(commune, controller.signal);
      if (this.chooseController === controller) {
        this.update({ status: { kind: 'idle' } });
      }
    } catch (error) {
      if (isAbortError(error) || this.chooseController !== controller) return;
      this.update({ status: { kind: 'error', message: errorMessage(error) } });
    } finally {
      if (this.chooseController === controller) {
        this.chooseController = undefined;
      }
    }
  }

  dispose(): void {
    this.cancelSearch();
    this.chooseController?.abort();
    this.listeners.clear();
  }

  private async runSearch(query: string): Promise<void> {
    this.searchController?.abort();
    const controller = new AbortController();
    this.searchController = controller;

    try {
      const suggestions = await this.options.search(query, controller.signal);
      if (this.searchController !== controller) return;
      this.update({
        suggestions,
        activeIndex: -1,
        open: suggestions.length > 0,
        status:
          suggestions.length > 0 ? { kind: 'results' } : { kind: 'empty', message: aucuneCommuneMessage(query) },
      });
    } catch (error) {
      if (isAbortError(error) || this.searchController !== controller) return;
      this.update({
        suggestions: [],
        activeIndex: -1,
        open: false,
        status: { kind: 'error', message: errorMessage(error) },
      });
    } finally {
      if (this.searchController === controller) {
        this.searchController = undefined;
      }
    }
  }

  private cancelSearch(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.searchController?.abort();
    this.searchController = undefined;
  }

  private update(patch: Partial<SearchViewState>): void {
    this.current = { ...this.current, ...patch };
    for (const listener of [...this.listeners]) {
      listener(this.current);
    }
  }
}
