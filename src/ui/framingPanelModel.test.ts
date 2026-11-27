import { describe, expect, it } from 'vitest';
import { buildExportFrame } from '../scene/exportFrame/exportFrame';
import { ALBI_EXTENT, ALBI_ZONE, pedestrianView, skyView } from '../scene/exportFrame/exportFrame.fixtures';
import { DEFAULT_FORMAT_CHOICE, resolveFormat } from '../scene/exportFrame/formats';
import { INITIAL_FRAMING } from '../scene/exportFrame/settings';
import type { CityBuildState } from '../scene/city/buildState';
import {
  canFrame,
  FRAMING_TEXTS,
  frameTag,
  framingButtonView,
  savedViewLine,
  scaleText,
  validatedText,
} from './framingPanelModel';

const ready: CityBuildState = { status: 'prete', startedAt: 0, durationMs: 10, notes: [] };
const building: CityBuildState = { status: 'construction', startedAt: 0, durationMs: null, notes: [] };

describe('mode « Cadrer » : bouton et panneau', () => {
  it('possible seulement avec une zone et une ville construite', () => {
    expect(canFrame({ zone: ALBI_ZONE, city: ready })).toBe(true);
    expect(canFrame({ zone: ALBI_ZONE, city: building })).toBe(false);
    expect(canFrame({ zone: null, city: ready })).toBe(false);
    const off = framingButtonView({ zone: null, city: null, framing: INITIAL_FRAMING });
    expect(off).toMatchObject({ label: 'Cadrer la vue', disabled: true, pressed: false, title: FRAMING_TEXTS.unavailable });
    const on = framingButtonView({ zone: ALBI_ZONE, city: ready, framing: { ...INITIAL_FRAMING, active: true } });
    expect(on).toMatchObject({ disabled: false, pressed: true, title: FRAMING_TEXTS.close });
  });

  it('étiquette du cadre : format et projection', () => {
    expect(frameTag(DEFAULT_FORMAT_CHOICE, 'perspective')).toBe('A4 paysage · perspective');
    expect(frameTag({ id: 'sur-mesure', customWidthCm: 60, customHeightCm: 40 }, 'orthographique')).toBe('60 × 40 cm · orthographique');
  });

  it('rappel de l’échelle quand il a un sens', () => {
    expect(scaleText('ciel', 'perspective', 24.6)).toBe('1 cm ≈ 25 m (1:2 500) au centre de la vue (approché : le proche paraît plus grand).');
    expect(scaleText('pieton', 'orthographique', 0.8)).toBe('1 cm ≈ 80 cm (1:80), à la même échelle dans toute la profondeur.');
    expect(scaleText('pieton', 'perspective', 3)).toMatch(/^Échelle variable/);
    expect(scaleText('ciel', 'perspective', null)).toBe('');
  });

  it('confirmation après validation : heure, format, projection, échelle', () => {
    expect(validatedText(null)).toBe('');
    const now = new Date(2026, 10, 27, 14, 5);
    const frame = buildExportFrame({
      view: skyView(),
      projection: 'orthographique',
      format: resolveFormat(DEFAULT_FORMAT_CHOICE),
      viewport: { width: 1920, height: 1080 },
      margins: { x: 330, y: 96 },
      zone: ALBI_ZONE,
      extent: ALBI_EXTENT,
      now,
    });
    expect(validatedText(frame)).toMatch(/^Cadrage validé à 14 h 05 : A4 paysage, orthographique, 1 cm ≈ \d+ m\.$/);
    const walking = buildExportFrame({ ...{ view: pedestrianView(), projection: 'perspective' as const }, format: resolveFormat(DEFAULT_FORMAT_CHOICE), viewport: { width: 800, height: 600 }, margins: { x: 16, y: 96 }, zone: ALBI_ZONE, extent: null, now });
    expect(validatedText(walking)).toBe('Cadrage validé à 14 h 05 : A4 paysage, perspective.');
  });

  it('ligne d’une vue enregistrée', () => {
    expect(
      savedViewLine({
        id: 'a',
        name: 'Pont-Vieux',
        savedAt: '2026-11-27T10:00:00Z',
        mode: 'pieton',
        position: { x: 0, y: 150, z: 0 },
        target: { x: 10, y: 150, z: 0 },
        projection: 'perspective',
        format: { ...DEFAULT_FORMAT_CHOICE, id: 'a3-portrait' },
      }),
    ).toEqual({ name: 'Pont-Vieux', detail: 'A3 portrait, perspective, vue piéton' });
  });
});
