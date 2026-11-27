import { describe, expect, it } from 'vitest';
import { IGN_ATTRIBUTION, OSM_DATA_ATTRIBUTION } from './attributions';
import { loadZoneData } from './loadZoneData';
import { restoreSource, restoreZoneData, serializeSource, serializeZoneData, toFloat32Array, ZONE_DATA_FORMAT_VERSION } from './serialize';
import { TerrainError } from '../terrain';
import { fakeHeightmap, fakeLoaders, ZONE } from './zone.fixtures';

const NOW = Date.UTC(2026, 10, 27, 10, 0, 0);

describe('serializeZoneData / restoreZoneData', () => {
  it('fait l’aller-retour par clonage structuré (IndexedDB), relief compris', async () => {
    const data = await loadZoneData(ZONE, { loaders: fakeLoaders(), now: () => NOW });
    const serialized = serializeZoneData(data);
    // Ce que fait IndexedDB : une copie par clonage structuré (refuse les fonctions).
    const restored = restoreZoneData(structuredClone(serialized));

    expect(restored.zone).toEqual(data.zone);
    expect(restored.frame.origin).toEqual(data.frame.origin);
    expect(restored.frame.fromLonLat({ lon: 2.14, lat: 43.93 })).toEqual(data.frame.fromLonLat({ lon: 2.14, lat: 43.93 }));
    expect(restored.loadedAt).toEqual(data.loadedAt);
    expect(restored.sources).toEqual(data.sources);
    expect(restored.attributions).toEqual([IGN_ATTRIBUTION, OSM_DATA_ATTRIBUTION]);

    expect(restored.buildings?.buildings).toEqual(data.buildings?.buildings);
    expect(restored.buildings?.stats).toEqual(data.buildings?.stats);
    expect(restored.buildings?.frame).toBe(restored.frame);
    expect(restored.osm).toEqual(data.osm);

    const terrain = restored.terrain!;
    const original = data.terrain!;
    expect(terrain.heights).toBeInstanceOf(Float32Array);
    expect(terrain.heights).not.toBe(original.heights);
    expect(Array.from(terrain.heights)).toEqual(Array.from(original.heights));
    expect(Number.isNaN(terrain.heights[5])).toBe(true);
    expect(terrain).toMatchObject({
      columns: 4,
      rows: 3,
      step: 5,
      bounds: original.bounds,
      minElevation: 160.75,
      maxElevation: 173.125,
      noDataCount: 1,
    });
    expect(terrain.heightAt(-7.5, 2.5)).toBe(original.heightAt(-7.5, 2.5));
    expect(terrain.heightAt(-10, 5)).toBe(170.5);
  });

  it('garde les erreurs des sources en échec, sans leur cause', async () => {
    const loaders = fakeLoaders();
    loaders.relief.mockRejectedValueOnce(new TerrainError('reseau', 'Impossible de joindre le service du relief.'));
    const data = await loadZoneData(ZONE, { loaders, now: () => NOW });

    const restored = restoreZoneData(structuredClone(serializeZoneData(data)));
    expect(restored.terrain).toBeNull();
    expect(restored.errors).toEqual({ relief: { message: 'Impossible de joindre le service du relief.', kind: 'reseau' } });
  });

  it('refuse un format inconnu', () => {
    expect(() => restoreZoneData({ version: ZONE_DATA_FORMAT_VERSION + 1 })).toThrow(TypeError);
    expect(() => restoreZoneData(null)).toThrow(TypeError);
  });
});

describe('relief : restitution des altitudes', () => {
  const frame = null as never; // le relief n'utilise pas le repère

  it('restaure un Float32Array identique, même après clonage', () => {
    const map = fakeHeightmap();
    const restored = restoreSource('relief', structuredClone(serializeSource('relief', map)), frame);
    expect(restored.heights).toBeInstanceOf(Float32Array);
    expect(restored.heights).toEqual(map.heights);
  });

  it('accepte un ArrayBuffer, une autre vue binaire ou un tableau (null → NaN)', () => {
    const heights = Float32Array.from([1.5, NaN, -3]);
    expect(Array.from(toFloat32Array(heights.buffer))).toEqual([1.5, NaN, -3]);
    expect(Array.from(toFloat32Array(new Uint8Array(heights.buffer)))).toEqual([1.5, NaN, -3]);
    // Après un passage par JSON, NaN devient null.
    expect(Array.from(toFloat32Array(JSON.parse(JSON.stringify(Array.from(heights)))))).toEqual([1.5, NaN, -3]);
    expect(toFloat32Array(heights)).toBe(heights);
  });

  it('refuse des altitudes absentes ou en nombre incohérent', () => {
    const payload = serializeSource('relief', fakeHeightmap());
    expect(() => toFloat32Array(undefined)).toThrow(TypeError);
    expect(() => toFloat32Array(new Uint8Array(3))).toThrow(TypeError);
    expect(() => restoreSource('relief', { ...payload, heights: new Float32Array(5) }, frame)).toThrow(TypeError);
    expect(() => restoreSource('relief', { ...payload, heights: 'abc' }, frame)).toThrow(TypeError);
  });
});
