import { describe, expect, it } from 'vitest';
import { INITIAL_NAVIGATION } from '../scene/navigation/settings';
import {
  compassView,
  HELP_STORAGE_KEY,
  helpLines,
  NAVIGATION_TEXTS,
  navigationPanelView,
  readHelpHidden,
  writeHelpHidden,
} from './navigationPanelModel';

describe('panneau de navigation', () => {
  it('vue du ciel au départ, vue piéton indisponible sans ville', () => {
    const view = navigationPanelView(INITIAL_NAVIGATION);
    expect(view.skyPressed).toBe(true);
    expect(view.walkPressed).toBe(false);
    expect(view.walkDisabled).toBe(true);
    expect(view.walkTitle).toBe(NAVIGATION_TEXTS.walkUnavailable);
    expect(view.showFast).toBe(false);
  });

  it('vue piéton : « Plus vite » proposé, boutons inactifs pendant la transition', () => {
    const view = navigationPanelView({ mode: 'pieton', transition: true, canWalk: true, fast: true });
    expect(view.walkPressed).toBe(true);
    expect(view.showFast).toBe(true);
    expect(view.fast).toBe(true);
    expect(view.busy).toBe(true);
    expect(view.helpTitle).toBe('Commandes de la vue piéton');
  });

  it('aide en français, pour AZERTY et QWERTY', () => {
    const walk = helpLines('pieton').map((l) => `${l.action} : ${l.how}`).join('\n');
    expect(walk).toContain('Z S (W S en QWERTY)');
    expect(walk).toContain('Q D (A D en QWERTY)');
    expect(walk).toContain('Maj');
    expect(walk).toContain('Échap');
    const sky = helpLines('ciel').map((l) => `${l.action} : ${l.how}`).join('\n');
    expect(sky).toContain('molette');
    expect(sky).toContain('double-clic');
    expect(sky).toContain('Recentrer');
  });

  it('flèche du nord et libellé', () => {
    expect(compassView(90)).toEqual({ rotation: 'rotate(-90.0deg)', label: 'La vue regarde vers l’est.' });
    expect(compassView(0)).toEqual({ rotation: 'rotate(0.0deg)', label: 'La vue regarde vers le nord.' });
    expect(compassView(225).label).toBe('La vue regarde vers le sud-ouest.');
    expect(compassView(270).label).toBe('La vue regarde vers l’ouest.');
  });

  it('retient l’aide masquée, et tolère un stockage refusé', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
    expect(readHelpHidden(storage)).toBe(false);
    writeHelpHidden(storage, true);
    expect(data.get(HELP_STORAGE_KEY)).toBe('masquee');
    expect(readHelpHidden(storage)).toBe(true);
    writeHelpHidden(storage, false);
    expect(readHelpHidden(storage)).toBe(false);

    const refused = {
      getItem: () => {
        throw new Error('refusé');
      },
      setItem: () => {
        throw new Error('refusé');
      },
      removeItem: () => {
        throw new Error('refusé');
      },
    };
    expect(readHelpHidden(refused)).toBe(false);
    expect(() => writeHelpHidden(refused, true)).not.toThrow();
    expect(readHelpHidden(null)).toBe(false);
  });
});
