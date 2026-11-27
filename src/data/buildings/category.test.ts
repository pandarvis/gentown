import { describe, expect, it } from 'vitest';
import { categorize, normalizeLabel, type CategoryInput } from './category';
import { DEFAULT_HEIGHT_M, FLOOR_HEIGHT_M, resolveHeight } from './height';

const base: CategoryInput = {
  nature: 'Indifférenciée',
  usage1: 'Résidentiel',
  floors: 2,
  height: 6,
  lightweight: false,
};

describe('categorize', () => {
  it.each([
    'Eglise',
    'Église',
    'Chapelle',
    'Château',
    'Monument',
    'Tour, donjon',
    'Arc de triomphe',
    'Arène ou théâtre antique',
    'Moulin à vent',
  ])('range la nature « %s » en monument', (nature) => {
    expect(categorize({ ...base, nature, usage1: 'Religieux', floors: null, height: 38.3 })).toBe('monument');
  });

  it('range un monument en monument même quand il est bas et résidentiel', () => {
    expect(categorize({ ...base, nature: 'Château', floors: 1, height: 4 })).toBe('monument');
  });

  it.each(['Serre', 'Silo', 'Tribune', 'Fort, blockhaus, casemate'])('range la nature « %s » en autre', (nature) => {
    expect(categorize({ ...base, nature })).toBe('autre');
  });

  it('range une construction légère (abri, auvent) en autre', () => {
    expect(categorize({ ...base, usage1: 'Annexe', floors: 1, lightweight: true })).toBe('autre');
  });

  it('range un résidentiel de 1 ou 2 étages en maison, de 3 étages ou plus en immeuble', () => {
    expect(categorize({ ...base, floors: 1 })).toBe('maison');
    expect(categorize({ ...base, floors: 2, height: 9.8 })).toBe('maison');
    expect(categorize({ ...base, floors: 3, height: 9 })).toBe('immeuble');
    expect(categorize({ ...base, floors: 5, height: 16.3 })).toBe('immeuble');
  });

  it('se fie à la hauteur quand le nombre d’étages est inconnu (7 m au plus pour une maison)', () => {
    expect(categorize({ ...base, floors: null, height: 7 })).toBe('maison');
    expect(categorize({ ...base, floors: null, height: 7.1 })).toBe('immeuble');
  });

  it('range une annexe ou un bâtiment indifférencié bas en maison', () => {
    expect(categorize({ ...base, usage1: 'Annexe', floors: 1, height: 3 })).toBe('maison');
    expect(categorize({ ...base, usage1: 'Indifférencié', floors: null, height: 4.5 })).toBe('maison');
    expect(categorize({ ...base, usage1: null, floors: null, height: DEFAULT_HEIGHT_M })).toBe('maison');
  });

  it('range commerces, bureaux et bâtiments industriels en immeuble, même bas', () => {
    expect(categorize({ ...base, usage1: 'Commercial et services', floors: 1, height: 4 })).toBe('immeuble');
    expect(categorize({ ...base, nature: 'Industriel, agricole ou commercial', usage1: 'Industriel', floors: 1 })).toBe(
      'immeuble',
    );
    expect(categorize({ ...base, usage1: 'Sportif', floors: null, height: 8 })).toBe('immeuble');
  });

  it('range un bâtiment indifférencié haut en immeuble', () => {
    expect(categorize({ ...base, usage1: 'Indifférencié', floors: null, height: 16.5 })).toBe('immeuble');
  });
});

describe('normalizeLabel', () => {
  it('ignore accents, casse et espaces superflus', () => {
    expect(normalizeLabel('  Église ')).toBe('eglise');
    expect(normalizeLabel('Tour,  donjon')).toBe('tour, donjon');
  });
});

describe('resolveHeight', () => {
  it('garde la hauteur mesurée par l’IGN', () => {
    expect(resolveHeight(38.3, null)).toEqual({ height: 38.3, source: 'bdtopo' });
    expect(resolveHeight(12.5, 3)).toEqual({ height: 12.5, source: 'bdtopo' });
  });

  it('estime la hauteur à partir des étages quand elle manque (ou vaut 0)', () => {
    expect(resolveHeight(null, 4)).toEqual({ height: 4 * FLOOR_HEIGHT_M, source: 'etages' });
    expect(resolveHeight(0, 2)).toEqual({ height: 2 * FLOOR_HEIGHT_M, source: 'etages' });
  });

  it('prend la valeur par défaut sans hauteur ni étages', () => {
    expect(resolveHeight(null, null)).toEqual({ height: DEFAULT_HEIGHT_M, source: 'defaut' });
    expect(resolveHeight(-1, 0)).toEqual({ height: DEFAULT_HEIGHT_M, source: 'defaut' });
  });
});
