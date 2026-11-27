import { describe, expect, it } from 'vitest';
import {
  angleGap,
  bearingToAngle,
  convexHull,
  dominantWallAngle,
  footprintBox,
  modelToLocal,
  orientedBox,
  placementOn,
} from './place';

function rotatedRect(cx: number, cy: number, length: number, width: number, angle: number) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => ({
    x: cx + (u! * length) / 2 * c - (v! * width) / 2 * s,
    y: cy + (u! * length) / 2 * s + (v! * width) / 2 * c,
  }));
}

describe('pose sur l’emprise', () => {
  it('enveloppe convexe dans le sens trigonométrique, sans points intérieurs', () => {
    const hull = convexHull([
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 0, y: 2 },
      { x: 1, y: 0 },
    ]);
    expect(hull).toEqual([
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
      { x: 0, y: 2 },
    ]);
  });

  it('retrouve centre, orientation et dimensions d’un rectangle tourné', () => {
    const box = orientedBox(rotatedRect(40, -12, 110, 33, 0.3));
    expect(box.center.x).toBeCloseTo(40, 6);
    expect(box.center.y).toBeCloseTo(-12, 6);
    expect(box.length).toBeCloseTo(110, 6);
    expect(box.width).toBeCloseTo(33, 6);
    expect(box.angle).toBeCloseTo(0.3, 6);
  });

  it('le cap choisit le sens de l’axe, l’emprise donne l’orientation', () => {
    const box = orientedBox(rotatedRect(0, 0, 100, 30, 0.05)); // presque est-ouest
    expect(placementOn(box, 90).angle).toBeCloseTo(0.05, 9); // vers l'est
    expect(placementOn(box, 270).angle).toBeCloseTo(0.05 - Math.PI, 9); // vers l'ouest
    expect(placementOn(box, 120).angle).toBeCloseTo(0.05, 9); // cap approximatif
    expect(bearingToAngle(0)).toBeCloseTo(Math.PI / 2, 12);
    expect(angleGap(0.1, 2 * Math.PI - 0.1)).toBeCloseTo(0.2, 12);
  });

  it('direction dominante des murs : les grands murs l’emportent sur les tours rondes', () => {
    // Long rectangle tourné de 0,2 rad, flanqué d'une « tour » octogonale qui fausserait le rectangle minimal.
    const angle = 0.2;
    const body = rotatedRect(0, 0, 100, 30, angle);
    const tower = Array.from({ length: 8 }, (_, i) => ({
      x: -50 * Math.cos(angle) + 9 * Math.cos(0.4 + (i * Math.PI) / 4),
      y: -50 * Math.sin(angle) + 9 * Math.sin(0.4 + (i * Math.PI) / 4),
    }));
    expect(dominantWallAngle([body, tower])).toBeCloseTo(angle, 9);
    const box = footprintBox([{ outer: body, holes: [] }]);
    expect(box.angle).toBeCloseTo(angle, 9);
    expect(box.length).toBeCloseTo(100, 6);
    expect(dominantWallAngle([])).toBeNull();
  });

  it('modelToLocal : rotation autour de l’origine, hauteur ajoutée au sol', () => {
    const toLocal = modelToLocal({ origin: { x: 10, y: 20 }, angle: Math.PI / 2 }, 170);
    const p = toLocal({ x: 5, y: 1, z: 3 });
    expect(p.x).toBeCloseTo(9, 9);
    expect(p.y).toBeCloseTo(25, 9);
    expect(p.z).toBe(173);
  });
});
