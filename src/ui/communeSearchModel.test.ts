import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommuneSearchError, MESSAGES, parseCommune, type Commune } from '../geo/communes';
import { RESPONSE_ALB, RESPONSE_SAINT_MARTIN } from '../geo/communes.fixtures';
import { CommuneSearchModel, DEBOUNCE_MS } from './communeSearchModel';

const ALB = RESPONSE_ALB.map(parseCommune) as Commune[];
const SAINT_MARTIN = RESPONSE_SAINT_MARTIN.map(parseCommune) as Commune[];

function setup(search = vi.fn(async (_query: string, _signal: AbortSignal) => ALB)) {
  const choose = vi.fn(async (_commune: Commune, _signal: AbortSignal) => {});
  const model = new CommuneSearchModel({ search, choose });
  return { model, search, choose };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('CommuneSearchModel', () => {
  it('attend la fin de la frappe (anti-rebond) avant de chercher', async () => {
    const { model, search } = setup();

    model.setQuery('al');
    await vi.advanceTimersByTimeAsync(100);
    model.setQuery('alb');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 1);
    expect(search).not.toHaveBeenCalled();
    expect(model.state.status.kind).toBe('loading');

    await vi.advanceTimersByTimeAsync(1);
    expect(search).toHaveBeenCalledOnce();
    expect(search.mock.calls[0]?.[0]).toBe('alb');
    expect(model.state.open).toBe(true);
    expect(model.state.status.kind).toBe('results');
    expect(model.state.suggestions[0]?.nom).toBe('Albi');
  });

  it('indique de taper au moins 2 lettres, sans chercher', async () => {
    const { model, search } = setup();

    model.setQuery('a');
    await vi.advanceTimersByTimeAsync(1000);

    expect(search).not.toHaveBeenCalled();
    expect(model.state.status).toEqual({ kind: 'hint', message: MESSAGES.saisieTropCourte });

    model.setQuery('');
    expect(model.state.status).toEqual({ kind: 'idle' });
  });

  it('ignore la réponse d’une recherche dépassée', async () => {
    let resolveFirst: (value: Commune[]) => void = () => {};
    const search = vi
      .fn<(query: string, signal: AbortSignal) => Promise<Commune[]>>()
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockImplementationOnce(async () => SAINT_MARTIN);
    const { model } = setup(search);

    model.setQuery('alb');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    const firstSignal = search.mock.calls[0]?.[1];
    model.setQuery('saint-martin');
    expect(firstSignal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    resolveFirst(ALB);
    await vi.advanceTimersByTimeAsync(0);

    expect(model.state.suggestions).toEqual(SAINT_MARTIN);
  });

  it('annonce qu’aucune commune ne correspond', async () => {
    const { model } = setup(vi.fn(async () => []));

    model.setQuery('zzzzqx');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    expect(model.state.open).toBe(false);
    expect(model.state.status).toEqual({
      kind: 'empty',
      message: "Aucune commune ne correspond à « zzzzqx ». Vérifiez l'orthographe.",
    });
  });

  it('affiche le message d’erreur en français en cas de panne réseau', async () => {
    const { model } = setup(
      vi.fn(async () => {
        throw new CommuneSearchError('reseau', MESSAGES.reseau);
      }),
    );

    model.setQuery('alb');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    expect(model.state.status).toEqual({ kind: 'error', message: MESSAGES.reseau });
    expect(model.state.suggestions).toEqual([]);
  });

  it('se navigue au clavier : flèches, Entrée, Échap', async () => {
    const { model, choose } = setup(vi.fn(async () => SAINT_MARTIN));
    model.setQuery('saint-martin');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    expect(model.handleKey('ArrowDown')).toBe(true);
    expect(model.state.activeIndex).toBe(0);
    model.handleKey('ArrowDown');
    expect(model.state.activeIndex).toBe(1);
    model.handleKey('ArrowUp');
    model.handleKey('ArrowUp');
    expect(model.state.activeIndex).toBe(-1);
    model.handleKey('ArrowUp');
    expect(model.state.activeIndex).toBe(SAINT_MARTIN.length - 1);

    expect(model.handleKey('Escape')).toBe(true);
    expect(model.state.open).toBe(false);
    expect(model.handleKey('ArrowDown')).toBe(true);
    expect(model.state.open).toBe(true);
    model.handleKey('ArrowDown');

    expect(model.handleKey('Enter')).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    // La deuxième « Saint-Martin » : celle des Hautes-Pyrénées, pas une autre.
    expect(choose).toHaveBeenCalledOnce();
    expect(choose.mock.calls[0]?.[0].codeInsee).toBe('65392');
    expect(model.state.query).toBe('Saint-Martin');
    expect(model.state.open).toBe(false);
    expect(model.state.status).toEqual({ kind: 'idle' });
  });

  it('Entrée choisit la première suggestion si aucune n’est mise en avant', async () => {
    const { model, choose } = setup();
    model.setQuery('alb');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    model.handleKey('Enter');

    expect(choose.mock.calls[0]?.[0].nom).toBe('Albi');
  });

  it('Entrée pendant l’anti-rebond lance la recherche tout de suite', async () => {
    const { model, search, choose } = setup();
    model.setQuery('alb');

    expect(model.handleKey('Enter')).toBe(true);
    await vi.advanceTimersByTimeAsync(0);

    expect(search).toHaveBeenCalledOnce();
    expect(choose).not.toHaveBeenCalled();
    expect(model.state.open).toBe(true);
  });

  it('Échap, liste fermée, efface la saisie', () => {
    const { model } = setup();
    model.setQuery('a');

    expect(model.handleKey('Escape')).toBe(true);
    expect(model.state.query).toBe('');
    expect(model.handleKey('Escape')).toBe(false);
  });

  it('se pilote à la souris : survol puis clic', async () => {
    const { model, choose } = setup();
    model.setQuery('alb');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    model.setActive(3);
    expect(model.state.activeIndex).toBe(3);
    await model.choose(3);

    expect(choose.mock.calls[0]?.[0].nom).toBe('Albine');
  });

  it('montre le chargement de la commune choisie puis une éventuelle erreur', async () => {
    let fail: (error: unknown) => void = () => {};
    const search = vi.fn(async () => ALB);
    const model = new CommuneSearchModel({
      search,
      choose: () => new Promise<void>((_resolve, reject) => (fail = reject)),
    });
    model.setQuery('alb');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    const choosing = model.choose(0);
    expect(model.state.status).toEqual({ kind: 'choosing', message: 'Chargement de Albi…' });
    fail(new Error('boum'));
    await choosing;

    expect(model.state.status).toEqual({ kind: 'error', message: MESSAGES.reseau });
  });

  it('rouvre la liste quand le champ reprend le focus', async () => {
    const { model } = setup();
    model.setQuery('alb');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    model.close();

    model.reopen();

    expect(model.state.open).toBe(true);
  });
});
