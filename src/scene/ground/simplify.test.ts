import { describe, expect, it } from 'vitest';
import { signedArea } from '../../data/osm/geometry';
import { square } from './ground.fixtures';
import { simplifyLine, simplifyPolygon, simplifyRing } from './simplify';

describe('simplifyLine', () => {
  it('retire les points à moins de la tolérance, garde les extrémités', () => {
    const line = [
      { x: 0, y: 0 },
      { x: 10, y: 0.3 },
      { x: 20, y: 0 },
      { x: 30, y: 5 },
    ];
    expect(simplifyLine(line, 0.5)).toEqual([line[0], line[2], line[3]]);
    expect(simplifyLine(line, 0.1)).toEqual(line);
  });

  it('retire les doublons même sans tolérance', () => {
    expect(simplifyLine([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 1 }], 0)).toHaveLength(2);
  });
});

describe('simplifyRing', () => {
  it('simplifie un anneau en gardant son sens de parcours', () => {
    const ring = [...square(10), { x: -10, y: 0.2 }];
    const simple = simplifyRing(ring, 0.5);
    expect(simple).toHaveLength(4);
    expect(signedArea(simple)).toBeCloseTo(400);
    expect(signedArea(simplifyRing(square(10, 0, 0, false), 0.5))).toBeCloseTo(-400);
  });

  it('renvoie un anneau vide quand il s’effondre', () => {
    expect(simplifyRing([{ x: 0, y: 0 }, { x: 10, y: 0.1 }, { x: 20, y: 0 }], 0.5)).toEqual([]);
  });
});

describe('simplifyPolygon', () => {
  it('retire les trous effondrés et rend null si l’extérieur s’effondre', () => {
    const tiny = [{ x: 0, y: 0 }, { x: 0.1, y: 0 }, { x: 0, y: 0.1 }];
    expect(simplifyPolygon({ outer: square(10), holes: [tiny] }, 0.5)?.holes).toEqual([]);
    expect(simplifyPolygon({ outer: tiny, holes: [] }, 0.5)).toBeNull();
  });
});
