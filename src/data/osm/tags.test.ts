import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROAD_WIDTH,
  LANE_WIDTH,
  ROAD_WIDTHS,
  estimateRoadWidth,
  parseWidth,
  readRoadTags,
  readWaterwayLine,
  vegetationAreaType,
  waterAreaType,
} from './tags';

describe('parseWidth', () => {
  it.each([
    ['5', 5],
    ['5.5 m', 5.5],
    ['3,5', 3.5],
    ['4m', 4],
    ["12'", 12 * 0.3048],
    ['6\'6"', 6 * 0.3048 + 6 * 0.0254],
  ])('lit « %s »', (text, meters) => {
    expect(parseWidth(text)).toBeCloseTo(meters, 9);
  });

  it.each(['', 'large', '0', '-3', '500', '3;4'])('refuse « %s »', (text) => {
    expect(parseWidth(text)).toBeUndefined();
  });
});

describe('estimateRoadWidth', () => {
  it('préfère width, puis lanes, puis le type', () => {
    expect(estimateRoadWidth({ highway: 'primary', width: '9', lanes: '2' })).toEqual({ width: 9, source: 'width' });
    expect(estimateRoadWidth({ highway: 'primary', lanes: '2' })).toEqual({ width: 2 * LANE_WIDTH, source: 'lanes' });
    expect(estimateRoadWidth({ highway: 'primary' })).toEqual({ width: ROAD_WIDTHS.primary, source: 'type' });
    expect(estimateRoadWidth({ highway: 'primary', width: 'n/a', lanes: 'beaucoup' }).source).toBe('type');
  });

  it('donne une largeur par défaut aux types inconnus', () => {
    expect(estimateRoadWidth({ highway: 'bizarre' })).toEqual({ width: DEFAULT_ROAD_WIDTH, source: 'type' });
  });

  it('classe les largeurs types du plus large au plus étroit', () => {
    expect(ROAD_WIDTHS.primary!).toBeGreaterThan(ROAD_WIDTHS.residential!);
    expect(ROAD_WIDTHS.residential!).toBeGreaterThan(ROAD_WIDTHS.footway!);
    expect(ROAD_WIDTHS.footway!).toBeGreaterThan(ROAD_WIDTHS.path!);
  });
});

describe('readRoadTags', () => {
  it('repère ponts, tunnels, escaliers et niveau', () => {
    expect(readRoadTags({ highway: 'tertiary', bridge: 'yes', layer: '1' })).toMatchObject({
      type: 'tertiary',
      bridge: true,
      tunnel: false,
      steps: false,
      layer: 1,
    });
    expect(readRoadTags({ highway: 'steps', tunnel: 'building_passage' })).toMatchObject({
      steps: true,
      tunnel: true,
      bridge: false,
      layer: 0,
    });
    expect(readRoadTags({ highway: 'residential', bridge: 'no' })?.bridge).toBe(false);
  });

  it('ignore ce qui n’est pas une voie à dessiner', () => {
    expect(readRoadTags({ highway: 'elevator' })).toBeNull();
    expect(readRoadTags({ highway: 'construction' })).toBeNull();
    expect(readRoadTags({ highway: 'pedestrian', area: 'yes' })).toBeNull();
    expect(readRoadTags({ building: 'yes' })).toBeNull();
  });
});

describe('eau et végétation', () => {
  it('reconnaît les surfaces d’eau et leur type', () => {
    expect(waterAreaType({ natural: 'water', water: 'river' })).toBe('river');
    expect(waterAreaType({ natural: 'water' })).toBe('water');
    expect(waterAreaType({ waterway: 'riverbank' })).toBe('riverbank');
    expect(waterAreaType({ water: 'river' })).toBe('river');
    expect(waterAreaType({ waterway: 'river' })).toBeUndefined();
  });

  it('lit les cours d’eau linéaires', () => {
    expect(readWaterwayLine({ waterway: 'river' })).toEqual({ type: 'river', width: 20, widthSource: 'type', tunnel: false });
    expect(readWaterwayLine({ waterway: 'stream', width: '1.5', tunnel: 'culvert' })).toEqual({
      type: 'stream',
      width: 1.5,
      widthSource: 'width',
      tunnel: true,
    });
    expect(readWaterwayLine({ waterway: 'ditch' })).toBeNull();
  });

  it('reconnaît les surfaces végétales demandées', () => {
    expect(vegetationAreaType({ leisure: 'park' })).toBe('park');
    expect(vegetationAreaType({ leisure: 'garden' })).toBe('garden');
    expect(vegetationAreaType({ landuse: 'forest' })).toBe('forest');
    expect(vegetationAreaType({ landuse: 'meadow' })).toBe('meadow');
    expect(vegetationAreaType({ landuse: 'grass', leisure: 'park' })).toBe('grass');
    expect(vegetationAreaType({ natural: 'scrub', landuse: 'grass' })).toBe('scrub');
    expect(vegetationAreaType({ landuse: 'residential' })).toBeUndefined();
    expect(vegetationAreaType({ leisure: 'pitch' })).toBeUndefined();
  });
});
