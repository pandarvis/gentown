import { describe, expect, it } from 'vitest';
import {
  CUSTOM_LIMITS,
  DEFAULT_FORMAT_CHOICE,
  FORMAT_OPTIONS,
  formatAspect,
  parseDimensionCm,
  parseFormatChoice,
  resolveFormat,
} from './formats';

describe('formats de la pièce', () => {
  it('A4 et A3, portrait et paysage, en millimètres déjà orientés', () => {
    const a4p = resolveFormat({ ...DEFAULT_FORMAT_CHOICE, id: 'a4-paysage' });
    expect(a4p).toMatchObject({ widthMm: 297, heightMm: 210, orientation: 'paysage', label: 'A4 paysage' });
    expect(formatAspect(a4p)).toBeCloseTo(Math.SQRT2, 2);
    expect(resolveFormat({ ...DEFAULT_FORMAT_CHOICE, id: 'a4-portrait' })).toMatchObject({ widthMm: 210, heightMm: 297 });
    expect(resolveFormat({ ...DEFAULT_FORMAT_CHOICE, id: 'a3-paysage' })).toMatchObject({ widthMm: 420, heightMm: 297 });
    const a3 = resolveFormat({ ...DEFAULT_FORMAT_CHOICE, id: 'a3-portrait' });
    expect(a3).toMatchObject({ widthMm: 297, heightMm: 420, orientation: 'portrait' });
    expect(formatAspect(a3)).toBeCloseTo(1 / Math.SQRT2, 2);
  });

  it('carré : 30 × 30 cm, rapport 1', () => {
    const square = resolveFormat({ ...DEFAULT_FORMAT_CHOICE, id: 'carre' });
    expect(square).toMatchObject({ widthMm: 300, heightMm: 300, orientation: 'carre' });
    expect(formatAspect(square)).toBe(1);
  });

  it('dimensions de la pièce : saisies en cm, libellé en français, bornées', () => {
    const custom = resolveFormat({ id: 'sur-mesure', customWidthCm: 62.5, customHeightCm: 40 });
    expect(custom).toMatchObject({ widthMm: 625, heightMm: 400, orientation: 'paysage', label: '62,5 × 40 cm' });
    expect(resolveFormat({ id: 'sur-mesure', customWidthCm: 20, customHeightCm: 35 }).orientation).toBe('portrait');
    const clamped = resolveFormat({ id: 'sur-mesure', customWidthCm: 9000, customHeightCm: Number.NaN });
    expect(clamped.widthMm).toBe(CUSTOM_LIMITS.maxCm * 10);
    expect(clamped.heightMm).toBe(CUSTOM_LIMITS.minCm * 10);
  });

  it('liste des formats : six choix, A4 paysage par défaut', () => {
    expect(FORMAT_OPTIONS.map((o) => o.id)).toEqual(['a4-paysage', 'a4-portrait', 'a3-paysage', 'a3-portrait', 'carre', 'sur-mesure']);
    expect(DEFAULT_FORMAT_CHOICE.id).toBe('a4-paysage');
  });

  it('lit une dimension tapée : virgule ou point, « cm » toléré', () => {
    expect(parseDimensionCm('29,7')).toEqual({ ok: true, cm: 29.7 });
    expect(parseDimensionCm(' 42 cm ')).toEqual({ ok: true, cm: 42 });
    expect(parseDimensionCm('12.5')).toEqual({ ok: true, cm: 12.5 });
  });

  it('refuse le vide, le texte, et les dimensions hors bornes, avec un message', () => {
    for (const text of ['', '   ', 'abc', '-3', '1e3', '0', '0,5', '501']) {
      const result = parseDimensionCm(text);
      expect(result.ok, text).toBe(false);
      if (!result.ok) expect(result.message.length).toBeGreaterThan(5);
    }
  });

  it('relit un choix stocké, ou rien s’il est abîmé', () => {
    expect(parseFormatChoice({ id: 'a3-portrait', customWidthCm: 40, customHeightCm: 30 })).toEqual({
      id: 'a3-portrait',
      customWidthCm: 40,
      customHeightCm: 30,
    });
    expect(parseFormatChoice({ id: 'sur-mesure', customWidthCm: 'x', customHeightCm: -1 })).toEqual({
      id: 'sur-mesure',
      customWidthCm: DEFAULT_FORMAT_CHOICE.customWidthCm,
      customHeightCm: DEFAULT_FORMAT_CHOICE.customHeightCm,
    });
    expect(parseFormatChoice({ id: 'a5' })).toBeNull();
    expect(parseFormatChoice(null)).toBeNull();
  });
});
