import { OrthographicCamera, PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildExportFrame,
  cameraFromExportFrame,
  EXPORT_FRAME_AXES,
  EXPORT_FRAME_VERSION,
  ExportFrameError,
  parseExportFrame,
  serializeExportFrame,
  type ExportFrame,
} from './exportFrame';
import { ALBI_EXTENT, ALBI_ZONE, pedestrianView, skyView } from './exportFrame.fixtures';
import { DEFAULT_FORMAT_CHOICE, resolveFormat } from './formats';
import type { Projection } from './projection';

const NOW = new Date('2026-11-27T14:32:00.000Z');

function frameOf(projection: Projection, overrides: { pedestrian?: boolean; custom?: boolean } = {}): ExportFrame {
  const format = overrides.custom
    ? resolveFormat({ id: 'sur-mesure', customWidthCm: 60, customHeightCm: 40 })
    : resolveFormat(DEFAULT_FORMAT_CHOICE);
  return buildExportFrame({
    view: overrides.pedestrian ? pedestrianView() : skyView(),
    projection,
    format,
    viewport: { width: 1920, height: 1080 },
    margins: { x: 330, y: 96 },
    zone: ALBI_ZONE,
    extent: ALBI_EXTENT,
    now: NOW,
  });
}

describe('exportFrame : contrat de l’export SVG', () => {
  it('complet et autonome : caméra, projection, format physique, rapport, zone, date', () => {
    const frame = frameOf('perspective');
    expect(frame.version).toBe(EXPORT_FRAME_VERSION);
    expect(frame.createdAt).toBe('2026-11-27T14:32:00.000Z');
    expect(frame.axes).toBe(EXPORT_FRAME_AXES);
    expect(frame.format).toMatchObject({ id: 'a4-paysage', widthMm: 297, heightMm: 210, orientation: 'paysage' });
    expect(frame.aspect).toBeCloseTo(297 / 210, 12);
    expect(frame.zone.bbox).toEqual(ALBI_ZONE);
    expect(frame.zone.origin.lon).toBeCloseTo(2.1426, 6);
    expect(frame.zone.origin.lat).toBeCloseTo(43.9285, 6);
    expect(frame.zone.extent).toEqual(ALBI_EXTENT);
    expect(frame.camera.projection).toBe('perspective');
    expect(frame.camera.position).toEqual({ x: 0, y: 500, z: 500 });
    expect(frame.camera.target).toEqual({ x: 0, y: 0, z: 0 });
    expect(frame.camera.fovDeg).toBeGreaterThan(0);
    expect(frame.camera.fovDeg).toBeLessThan(50);
    expect(frame.camera.halfWidth).toBeNull();
    expect(frame.camera.near).toBe(3.5);
    expect(frame.camera.far).toBe(5000);
    expect(frame.view).toEqual({ mode: 'ciel', referenceDistance: 707.1068 });
    expect(frame.scale.label).toMatch(/^1 cm ≈ \d+ m$/);
    expect(frame.screen.frame.height).toBeCloseTo(888, 1);
  });

  it('orthographique : demi-largeur et demi-hauteur au rapport du format, sans champ', () => {
    const frame = frameOf('orthographique', { custom: true });
    expect(frame.camera.fovDeg).toBeNull();
    expect(frame.camera.halfWidth! / frame.camera.halfHeight!).toBeCloseTo(1.5, 4);
    expect(frame.format).toMatchObject({ id: 'sur-mesure', widthMm: 600, heightMm: 400, label: '60 × 40 cm' });
    // L'échelle : la hauteur vue (2 × demi-hauteur) répartie sur 40 cm.
    expect(frame.scale.metersPerCm).toBeCloseTo((2 * frame.camera.halfHeight!) / 40, 3);
  });

  it('le passage d’une projection à l’autre garde le point de vue et l’échelle', () => {
    const p = frameOf('perspective');
    const o = frameOf('orthographique');
    expect(o.camera.position).toEqual(p.camera.position);
    expect(o.camera.target).toEqual(p.camera.target);
    expect(o.camera.up).toEqual(p.camera.up);
    expect(o.scale.metersPerCm).toBeCloseTo(p.scale.metersPerCm, 3);
  });

  it('vue piéton : la cible est le point visé, à la distance de référence', () => {
    const frame = frameOf('perspective', { pedestrian: true });
    const { position, target } = frame.camera;
    expect(Math.hypot(target.x - position.x, target.y - position.y, target.z - position.z)).toBeCloseTo(60, 3);
    expect(frame.view.mode).toBe('pieton');
  });

  it('JSON simple : relu à l’identique (aucune instance three.js)', () => {
    for (const frame of [frameOf('perspective'), frameOf('orthographique', { custom: true }), frameOf('perspective', { pedestrian: true })]) {
      const text = serializeExportFrame(frame);
      expect(JSON.parse(text)).toEqual(frame);
      expect(parseExportFrame(text)).toEqual(frame);
      expect(parseExportFrame(JSON.parse(text))).toEqual(frame);
    }
  });

  it('caméra three.js reconstruite : le bon type, au bon endroit', () => {
    const persp = cameraFromExportFrame(frameOf('perspective'));
    expect(persp).toBeInstanceOf(PerspectiveCamera);
    expect((persp as PerspectiveCamera).aspect).toBeCloseTo(297 / 210);
    const ortho = cameraFromExportFrame(frameOf('orthographique'));
    expect(ortho).toBeInstanceOf(OrthographicCamera);
    expect(ortho.position.toArray()).toEqual([0, 500, 500]);
  });

  it('refuse un cadrage abîmé, avec un message clair', () => {
    const good = JSON.parse(serializeExportFrame(frameOf('orthographique'))) as Record<string, any>;
    const broken: [string, (f: Record<string, any>) => void][] = [
      ['version', (f) => (f.version = 2)],
      ['date', (f) => (f.createdAt = 'hier')],
      ['projection', (f) => (f.camera.projection = 'isometrique')],
      ['demi-largeur', (f) => (f.camera.halfWidth = null)],
      ['direction', (f) => (f.camera.direction = { x: 0, y: 0, z: -2 })],
      ['haut', (f) => (f.camera.up = { ...f.camera.direction })],
      ['near/far', (f) => (f.camera.far = f.camera.near)],
      ['aspect', (f) => (f.aspect = 1)],
      ['format', (f) => (f.format.id = 'a5')],
      ['zone', (f) => (f.zone.bbox.west = f.zone.bbox.east + 1)],
      ['mode', (f) => (f.view.mode = 'avion')],
    ];
    for (const [name, breakIt] of broken) {
      const copy = structuredClone(good);
      breakIt(copy);
      expect(() => parseExportFrame(copy), name).toThrow(ExportFrameError);
    }
    expect(() => parseExportFrame('{pas du json')).toThrow(/JSON/);
    const perspective = JSON.parse(serializeExportFrame(frameOf('perspective'))) as Record<string, any>;
    perspective.camera.fovDeg = 0;
    expect(() => parseExportFrame(perspective)).toThrow(/fovDeg/);
  });
});

describe('exportFrame : niveau de détail des bâtiments (champ facultatif de la version 1)', () => {
  const withDetail = (detail: 'simple' | 'detaille'): ExportFrame =>
    buildExportFrame({
      view: skyView(),
      projection: 'perspective',
      format: resolveFormat(DEFAULT_FORMAT_CHOICE),
      viewport: { width: 1920, height: 1080 },
      margins: { x: 330, y: 96 },
      zone: ALBI_ZONE,
      extent: ALBI_EXTENT,
      now: NOW,
      detail,
    });

  it('noté à la validation, relu à l’identique ; la version reste 1', () => {
    const frame = withDetail('detaille');
    expect(frame.version).toBe(1);
    expect(frame.detail).toBe('detaille');
    expect(parseExportFrame(serializeExportFrame(frame))).toEqual(frame);
    expect(parseExportFrame(serializeExportFrame(withDetail('simple'))).detail).toBe('simple');
  });

  it('un cadrage validé avant ce champ (sans niveau) reste lisible, sans niveau', () => {
    const old = JSON.parse(serializeExportFrame(frameOf('perspective'))) as Record<string, unknown>;
    expect('detail' in old).toBe(false);
    const parsed = parseExportFrame(old);
    expect(parsed.detail).toBeUndefined();
    expect('detail' in parsed).toBe(false);
    expect(parsed).toEqual(frameOf('perspective'));
  });

  it('refuse un niveau inconnu', () => {
    const frame = JSON.parse(serializeExportFrame(withDetail('detaille'))) as Record<string, unknown>;
    frame.detail = 'tres-detaille';
    expect(() => parseExportFrame(frame)).toThrow(/detail/);
  });
});
