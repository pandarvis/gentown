import { describe, expect, it } from 'vitest';
import type { LocalPoint } from '../../geo/types';
import { gridRelief, road, waterArea } from '../ground/ground.fixtures';
import { buildRoads } from '../ground/roads';
import { waterPlanes } from '../ground/water';
import { createWalkSurface } from '../navigation/walkSurface';
import { WALK } from '../navigation/settings';
import { buildCity } from './buildCity';
import { albiZoneData } from './city.fixtures';
import { bridgesOf } from './walk';

// Vallée : rivière de 110 m de large (x de −55 à 55) à 140 m, berges à 150 m.
const valley = gridRelief((x) => (Math.abs(x) < 55 ? 140 : 150), 200, 5);
const river = waterArea({
  outer: [
    { x: -55, y: -150 },
    { x: 55, y: -150 },
    { x: 55, y: 150 },
    { x: -55, y: 150 },
  ],
  holes: [],
});
const across: LocalPoint[] = [
  { x: -80, y: 0 },
  { x: 80, y: 0 },
];

describe('sol de la vue piéton d’une ville', () => {
  it('est joint à la ville construite : emprise, bâtiments, eau, relief', () => {
    const zoneData = albiZoneData();
    const city = buildCity(zoneData);
    const walk = city.userData.walk!;
    expect(walk).not.toBeNull();
    expect(walk.bounds).toEqual(city.userData.plan.bounds);
    const footprints = zoneData.buildings!.buildings.reduce((n, b) => n + b.footprint.length, 0);
    expect(walk.buildings.length).toBe(footprints);
    expect(walk.relief).toBe(zoneData.terrain);
    expect(Number.isFinite(walk.fallbackAltitude)).toBe(true);

    // Le Pont-Vieux de la fixture est praticable.
    expect(walk.bridges.map((b) => b.name)).toContain('Pont Vieux');
    expect(walk.water.length).toBeGreaterThan(0);

    // On peut s'y poser : sur le relief, ou sur un tablier (raccordé au relief + 0,3 m).
    const surface = createWalkSurface(walk);
    const spot = surface.findStandingSpot({ x: -200, y: -200 })!;
    expect(spot).not.toBeNull();
    const hit = surface.groundAt(spot.point);
    expect(hit.altitude).toBe(spot.altitude);
    const terrain = zoneData.terrain!.heightAt(spot.point.x, spot.point.y);
    if (hit.kind === 'sol') expect(spot.altitude).toBeCloseTo(terrain);
    else expect(spot.altitude).toBeGreaterThan(terrain);
  });

  it('sans relief : marche sur le sol plat', () => {
    const city = buildCity(albiZoneData(['relief']));
    const walk = city.userData.walk!;
    const flat = city.userData.plan.flatAltitude!;
    expect(walk.relief.heightAt(10, 10)).toBeCloseTo(flat);
  });

  it('lit les tabliers des ponts dans le groupe « routes »', () => {
    const planes = waterPlanes([river], valley);
    const routes = buildRoads([road(across, { bridge: true, width: 8, name: 'Pont neuf' })], valley, {}, planes);
    const [bridge] = bridgesOf([routes]);
    expect(bridge).toBeDefined();
    expect(bridge!.axis).toEqual(across);
    expect(bridge!.halfWidth).toBeCloseTo(4);
    expect(bridge!.name).toBe('Pont neuf');

    // On traverse la rivière sur le tablier, sans tomber à l'eau.
    const surface = createWalkSurface({
      bounds: { minX: -200, minY: -200, maxX: 200, maxY: 200 },
      relief: valley,
      fallbackAltitude: 140,
      buildings: [],
      water: planes.map((p) => ({ polygon: p.polygon, level: p.altitude })),
      bridges: [bridge!],
    });
    const start = { point: { x: -90, y: 0 }, altitude: surface.groundAt({ x: -90, y: 0 }).altitude };
    const end = surface.move(start, { x: 180, y: 0 });
    expect(end.blocked).toBe(false);
    expect(end.point.x).toBeCloseTo(90);
    const middle = surface.move(start, { x: 90, y: 0 });
    expect(middle.altitude).toBeGreaterThan(149);
    // Pas de côté depuis le milieu du tablier : on s'arrête au bord.
    const aside = surface.move({ point: { x: 0, y: 0 }, altitude: middle.altitude }, { x: 0, y: 10 });
    expect(aside.blocked).toBe(true);
    expect(aside.point.y).toBeLessThanOrEqual(4);
    expect(aside.altitude).toBeCloseTo(middle.altitude);
    expect(WALK.maxStepDown).toBeLessThan(5);
  });

  it('Pont-Vieux : tablier praticable entre les parapets', () => {
    const planes = waterPlanes([river], valley);
    const routes = buildRoads(
      [road(across, { bridge: true, width: 4, tags: { wikidata: 'Q3396772', bridge: 'yes', highway: 'tertiary' } })],
      valley,
      {},
      planes,
    );
    const [bridge] = bridgesOf([routes]);
    expect(bridge!.halfWidth).toBeGreaterThan(2.5);
    expect(bridge!.halfWidth).toBeLessThan(7.5 / 2);
  });
});
