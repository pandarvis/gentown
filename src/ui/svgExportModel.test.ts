import { describe, expect, it } from 'vitest';
import type { SvgExportStats } from '../scene/export/svgExport';
import { testFrame } from '../scene/export/export.fixtures';
import type { AppState } from '../state';
import {
  fileSizeText,
  svgErrorText,
  svgExportButtonView,
  SVG_EXPORT_TEXTS,
  svgModeHint,
  svgProgressText,
  svgResultText,
} from './svgExportModel';

const zone = { west: 2.13, south: 43.92, east: 2.15, north: 43.93 };
const ready = { status: 'prete', startedAt: 0, durationMs: 1, notes: [] } as AppState['city'];
const frame = testFrame({ position: { x: 0, y: 10, z: 10 }, target: { x: 0, y: 0, z: 0 } });

describe('svgExportButtonView', () => {
  it('actif seulement avec une ville prête et un cadrage validé, hors export en cours', () => {
    expect(svgExportButtonView({ zone, city: null, exportFrame: null }, false)).toEqual({ disabled: true, title: SVG_EXPORT_TEXTS.needCity });
    expect(svgExportButtonView({ zone, city: ready, exportFrame: null }, false)).toEqual({ disabled: true, title: SVG_EXPORT_TEXTS.needFrame });
    expect(svgExportButtonView({ zone, city: ready, exportFrame: frame }, false)).toEqual({ disabled: false, title: SVG_EXPORT_TEXTS.exportTitle });
    expect(svgExportButtonView({ zone, city: ready, exportFrame: frame }, true).disabled).toBe(true);
  });
});

describe('textes', () => {
  it('progression, taille, compte rendu, erreurs', () => {
    expect(svgProgressText(0.456, 'parties-cachees')).toBe('Parties cachées… 45 %');
    expect(svgProgressText(1.2, 'ecriture')).toBe('Écriture du fichier… 100 %');
    expect(svgModeHint('visible')).toMatch(/aucune forme/);
    expect(svgModeHint('empile')).toMatch(/restent dans le fichier/);
    expect(fileSizeText(512)).toBe('512 octets');
    expect(fileSizeText(85_400)).toBe('85 Ko');
    expect(fileSizeText(1_234_567).replace(/\s/g, ' ')).toBe('1,2 Mo');
    const stats = {
      mode: 'visible',
      facets: 20_000,
      hidden: { hiddenFacets: 4_321 },
      elements: 15_000,
      bytes: 2_500_000,
      timings: { totalMs: 3_456 },
    } as unknown as SvgExportStats;
    expect(svgResultText('gentown-albi.svg', stats).replace(/\s/g, ' ')).toBe(
      'gentown-albi.svg : 15 000 polygones, 4 321 facettes entièrement cachées retirées, 2,5 Mo, en 3,5 s.',
    );
    expect(svgErrorText(new DOMException('x', 'AbortError'))).toBe(SVG_EXPORT_TEXTS.cancelled);
    expect(svgErrorText(new Error('plus de mémoire'))).toBe('L’export a échoué : plus de mémoire');
  });
});
