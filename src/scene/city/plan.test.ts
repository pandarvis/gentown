import { describe, expect, it } from 'vitest';
import type { Building } from '../../data/buildings';
import { createHeightmap } from '../../data/terrain';
import { localBounds } from '../../geo/localFrame';
import { albiZoneData, FRAME } from './city.fixtures';
import { DEFAULT_FLAT_ALTITUDE_M, flatAltitudeOf, flatRelief, hasRelief, planCity } from './plan';

const withGround = (groundMin: number | null): Building =>
  ({ altitudes: { groundMin, groundMax: null, roofMin: null, roofMax: null } }) as unknown as Building;

describe('planCity', () => {
  it('construit les trois couches sur le relief quand tout est là', () => {
    const plan = planCity(albiZoneData());
    expect(plan).toMatchObject({
      terrain: 'relief',
      flatAltitude: null,
      layers: ['terrain', 'batiments', 'sol'],
      missing: [],
      notes: [],
    });
    expect(plan.bounds).toEqual(localBounds(FRAME));
  });

  it('pose tout sur un sol plat à l’altitude médiane des bâtiments quand le relief manque', () => {
    const data = albiZoneData(['relief']);
    const plan = planCity(data);
    const expected = flatAltitudeOf(data.buildings!.buildings);
    expect(expected).toBeGreaterThan(150);
    expect(expected).toBeLessThan(200);
    expect(plan).toMatchObject({ terrain: 'plat', flatAltitude: expected, layers: ['terrain', 'batiments', 'sol'], missing: ['relief'] });
    expect(plan.notes).toEqual([`Relief absent : sol plat à ${Math.round(expected)} m.`]);
  });

  it('traite un relief sans aucune donnée comme absent', () => {
    const empty = createHeightmap({
      bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
      columns: 2,
      rows: 2,
      step: 10,
      heights: new Float32Array(4).fill(Number.NaN),
    });
    expect(hasRelief(empty)).toBe(false);
    expect(planCity(albiZoneData([], empty)).terrain).toBe('plat');
  });

  it('sans bâtiments ni relief : sol plat à l’altitude par défaut documentée (0 m)', () => {
    const plan = planCity(albiZoneData(['batiments', 'relief']));
    expect(plan.flatAltitude).toBe(DEFAULT_FLAT_ALTITUDE_M);
    expect(plan.layers).toEqual(['terrain', 'sol']);
    expect(plan.missing).toEqual(['batiments', 'relief']);
    expect(plan.notes).toEqual(['Relief absent : sol plat à 0 m.', 'Bâtiments absents.']);
  });

  it('sans OpenStreetMap : terrain et bâtiments seulement', () => {
    const plan = planCity(albiZoneData(['osm']));
    expect(plan.layers).toEqual(['terrain', 'batiments']);
    expect(plan.notes).toEqual(['Routes, eau et végétation absentes.']);
  });

  it('accepte une altitude imposée pour le sol plat', () => {
    expect(planCity(albiZoneData(['relief']), { flatAltitude: 42 }).flatAltitude).toBe(42);
    // Ignorée quand le relief est là.
    expect(planCity(albiZoneData(), { flatAltitude: 42 }).flatAltitude).toBeNull();
  });
});

describe('flatAltitudeOf', () => {
  it('prend la médiane des altitudes IGN connues', () => {
    expect(flatAltitudeOf([withGround(170), withGround(null), withGround(150), withGround(200)])).toBe(170);
    expect(flatAltitudeOf([withGround(170), withGround(150)])).toBe(160);
  });

  it('se rabat sur l’altitude par défaut sans altitude connue', () => {
    expect(flatAltitudeOf([])).toBe(DEFAULT_FLAT_ALTITUDE_M);
    expect(flatAltitudeOf(null)).toBe(DEFAULT_FLAT_ALTITUDE_M);
    expect(flatAltitudeOf([withGround(null), withGround(Number.NaN)])).toBe(DEFAULT_FLAT_ALTITUDE_M);
  });
});

describe('flatRelief', () => {
  it('couvre l’emprise à une altitude constante', () => {
    const bounds = { minX: -512.3, minY: -540.1, maxX: 498.7, maxY: 551 };
    const relief = flatRelief(bounds, 172.5);
    expect(relief.bounds.minX).toBeLessThanOrEqual(bounds.minX);
    expect(relief.bounds.minY).toBeLessThanOrEqual(bounds.minY);
    expect(relief.bounds.maxX).toBeGreaterThanOrEqual(bounds.maxX);
    expect(relief.bounds.maxY).toBeGreaterThanOrEqual(bounds.maxY);
    expect(relief.minElevation).toBe(172.5);
    expect(relief.maxElevation).toBe(172.5);
    expect(relief.heightAt(12, -300)).toBe(172.5);
  });

  it('refuse une altitude invalide', () => {
    expect(() => flatRelief({ minX: 0, minY: 0, maxX: 1, maxY: 1 }, Number.NaN)).toThrow(RangeError);
  });
});
