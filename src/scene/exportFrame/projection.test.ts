import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { cameraFromExportFrame, buildExportFrame } from './exportFrame';
import { ALBI_EXTENT, ALBI_ZONE, pedestrianView, skyView, viewCamera } from './exportFrame.fixtures';
import { DEFAULT_FORMAT_CHOICE, formatAspect, resolveFormat, type FormatId } from './formats';
import {
  exportCamera,
  fovForHalfHeight,
  frameRect,
  metersPerCm,
  MIN_FRAME_PX,
  orthoHalfHeight,
  scaleIsMeaningful,
  scaleLabel,
  scaleRatioLabel,
  viewOrthoExtents,
  type Projection,
  type ViewSnapshot,
} from './projection';
import { frameMarginsFor } from './settings';

const format = (id: FormatId) => resolveFormat({ ...DEFAULT_FORMAT_CHOICE, id });

describe('cadre à l’écran', () => {
  it('A4 paysage sur une fenêtre 1920 × 1080 : limité par la hauteur, centré', () => {
    const rect = frameRect({ width: 1920, height: 1080 }, 297 / 210, { x: 330, y: 96 });
    expect(rect.height).toBeCloseTo(1080 - 2 * 96);
    expect(rect.width / rect.height).toBeCloseTo(297 / 210);
    expect(rect.left + rect.width / 2).toBeCloseTo(960);
    expect(rect.top + rect.height / 2).toBeCloseTo(540);
  });

  it('format plus large que la place : limité par la largeur', () => {
    const rect = frameRect({ width: 1000, height: 1000 }, 3, { x: 50, y: 50 });
    expect(rect.width).toBeCloseTo(900);
    expect(rect.height).toBeCloseTo(300);
    expect(rect.top).toBeCloseTo(350);
  });

  it('toujours entièrement dans la fenêtre, au rapport du format, quelle que soit la fenêtre', () => {
    const ids: FormatId[] = ['a4-paysage', 'a4-portrait', 'a3-paysage', 'a3-portrait', 'carre'];
    for (const width of [120, 320, 800, 1366, 2560]) {
      for (const height of [90, 480, 768, 1440]) {
        for (const id of [...ids, 'sur-mesure' as const]) {
          const aspect = id === 'sur-mesure' ? 5 : formatAspect(format(id));
          const rect = frameRect({ width, height }, aspect, frameMarginsFor({ width, height }));
          expect(rect.left).toBeGreaterThanOrEqual(-1e-9);
          expect(rect.top).toBeGreaterThanOrEqual(-1e-9);
          expect(rect.left + rect.width).toBeLessThanOrEqual(width + 1e-9);
          expect(rect.top + rect.height).toBeLessThanOrEqual(height + 1e-9);
          expect(rect.width / rect.height).toBeCloseTo(aspect, 6);
          expect(rect.width).toBeGreaterThan(0);
        }
      }
    }
  });

  it('fenêtre minuscule : les marges cèdent plutôt que de rendre un cadre illisible', () => {
    const rect = frameRect({ width: 300, height: 200 }, 1, { x: 330, y: 96 });
    expect(rect.height).toBeCloseTo(200);
    expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(MIN_FRAME_PX);
  });

  it('marges : place du panneau à gauche sur une fenêtre large seulement', () => {
    expect(frameMarginsFor({ width: 1920, height: 1080 }).x).toBeGreaterThan(300);
    expect(frameMarginsFor({ width: 800, height: 600 }).x).toBeLessThan(50);
  });

  it('marge verticale : au moins la hauteur de la barre de navigation', () => {
    expect(frameMarginsFor({ width: 900, height: 600 }).y).toBe(96);
    expect(frameMarginsFor({ width: 900, height: 600 }, 146).y).toBe(146);
    expect(frameMarginsFor({ width: 900, height: 600 }, Number.NaN).y).toBe(96);
  });
});

describe('perspective ↔ orthographique à vue équivalente', () => {
  it('même taille au point visé : demi-hauteur ortho = distance × tan(champ / 2), et retour', () => {
    const h = orthoHalfHeight(707.1, 50);
    expect(h).toBeCloseTo(707.1 * Math.tan((25 * Math.PI) / 180), 6);
    expect(fovForHalfHeight(h, 707.1)).toBeCloseTo(50, 9);
    const view = skyView();
    const { halfWidth, halfHeight } = viewOrthoExtents(view);
    expect(halfWidth / halfHeight).toBeCloseTo(view.aspect);
  });

  it('un point du plan visé garde sa place à l’écran en passant d’une projection à l’autre', () => {
    const view = skyView();
    const persp = viewCamera(view, false);
    const ortho = viewCamera(view, true);
    const target = new Vector3(0, 0, 0);
    const right = new Vector3(1, 0, 0);
    const up = new Vector3(view.up.x, view.up.y, view.up.z);
    for (const [a, b] of [
      [0, 0],
      [100, 0],
      [0, -80],
      [-150, 120],
    ] as const) {
      const p = target.clone().addScaledVector(right, a).addScaledVector(up, b);
      const pp = p.clone().project(persp);
      const po = p.clone().project(ortho);
      expect(po.x).toBeCloseTo(pp.x, 6);
      expect(po.y).toBeCloseTo(pp.y, 6);
    }
  });
});

describe('caméra de l’export : exactement le cadre', () => {
  const viewport = { width: 1920, height: 1080 };
  const margins = { x: 330, y: 96 };

  const check = (view: ViewSnapshot, projection: Projection, id: FormatId): void => {
    const f = format(id);
    const frame = buildExportFrame({ view, projection, format: f, viewport, margins, zone: ALBI_ZONE, extent: ALBI_EXTENT, now: new Date(0) });
    const rect = frameRect(viewport, formatAspect(f), margins);
    const shown = viewCamera(view, projection === 'orthographique');
    const exported = cameraFromExportFrame(frame);
    // Les coins du cadre, à l'écran (NDC de toute la vue), à la profondeur du point visé.
    const fx = rect.width / viewport.width;
    const fy = rect.height / viewport.height;
    for (const [sx, sy] of [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
      [0.5, -0.25],
    ] as const) {
      const ndcView = new Vector3(sx * fx, sy * fy, 0);
      // Point du monde vu à ce pixel, à la distance du sujet.
      const d = view.referenceDistance;
      const depthNdc = new Vector3(0, 0, -d).applyMatrix4(shown.projectionMatrix).z;
      const world = ndcView.setZ(depthNdc).unproject(shown);
      const inExport = world.clone().project(exported);
      expect(inExport.x, `${id} ${projection} x`).toBeCloseTo(sx, 4);
      expect(inExport.y, `${id} ${projection} y`).toBeCloseTo(sy, 4);
    }
  };

  it('perspective et orthographique, vue du ciel et vue piéton, tous les formats', () => {
    for (const view of [skyView(), pedestrianView()]) {
      for (const projection of ['perspective', 'orthographique'] as const) {
        for (const id of ['a4-paysage', 'a4-portrait', 'a3-paysage', 'carre'] as const) check(view, projection, id);
      }
    }
  });

  it('perspective : champ réduit dans le rapport des hauteurs ; ortho : demi-largeur au rapport du format', () => {
    const view = skyView();
    const persp = exportCamera(view, 'perspective', 0.5, 1.5);
    expect(Math.tan(((persp.fovDeg! / 2) * Math.PI) / 180)).toBeCloseTo(Math.tan((25 * Math.PI) / 180) * 0.5, 9);
    expect(persp.halfWidth).toBeNull();
    const ortho = exportCamera(view, 'orthographique', 0.5, 1.5);
    expect(ortho.fovDeg).toBeNull();
    expect(ortho.halfHeight).toBeCloseTo(orthoHalfHeight(view.referenceDistance, 50) * 0.5, 6);
    expect(ortho.halfWidth! / ortho.halfHeight!).toBeCloseTo(1.5);
    // Même point de vue : position, cible et regard identiques.
    expect(ortho.position).toEqual(persp.position);
    expect(ortho.target.x).toBeCloseTo(0, 9);
    expect(ortho.target.y).toBeCloseTo(0, 9);
    expect(ortho.target.z).toBeCloseTo(0, 9);
  });
});

describe('échelle', () => {
  it('mètres par centimètre au centre du cadre, identiques dans les deux projections', () => {
    const view = skyView();
    const persp = exportCamera(view, 'perspective', 0.8, Math.SQRT2);
    const ortho = exportCamera(view, 'orthographique', 0.8, Math.SQRT2);
    const expected = (2 * view.referenceDistance * Math.tan((25 * Math.PI) / 180) * 0.8) / 21;
    expect(metersPerCm(persp, view.referenceDistance, 210)).toBeCloseTo(expected, 6);
    expect(metersPerCm(ortho, view.referenceDistance, 210)).toBeCloseTo(expected, 6);
  });

  it('libellés en français, arrondis à deux chiffres', () => {
    expect(scaleLabel(24.6)).toBe('1 cm ≈ 25 m');
    expect(scaleLabel(3.27)).toBe('1 cm ≈ 3,3 m');
    expect(scaleLabel(0.453)).toBe('1 cm ≈ 45 cm');
    expect(scaleLabel(1234)).toBe('1 cm ≈ 1,2 km');
    expect(scaleLabel(0)).toBe('');
    expect(scaleRatioLabel(24.6)).toBe('1:2 500');
    expect(scaleRatioLabel(1.2)).toBe('1:120');
  });

  it('affichée en vue du ciel et en orthographique, pas en vue piéton en perspective', () => {
    expect(scaleIsMeaningful('ciel', 'perspective')).toBe(true);
    expect(scaleIsMeaningful('pieton', 'orthographique')).toBe(true);
    expect(scaleIsMeaningful('pieton', 'perspective')).toBe(false);
  });
});
