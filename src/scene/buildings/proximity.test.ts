import { describe, expect, it } from 'vitest';
import { random, rect, syntheticCity, makeBuilding } from './buildings.fixtures';
import {
  buildingCenter,
  buildingsByTile,
  buildingTile,
  detailTilesChange,
  PROXIMITY_SETTINGS,
  selectDetailTiles,
  sortByTile,
  tileDistance,
  tileKeyAt,
  type ProximitySettings,
} from './proximity';

const SETTINGS: ProximitySettings = { tileSizeM: 100, radiusM: 250, hysteresisM: 80 };

/** Toutes les tuiles d'un carré de `half` m autour de l'origine. */
function grid(half: number, size: number): string[] {
  const keys: string[] = [];
  for (let ix = Math.floor(-half / size); ix < Math.ceil(half / size); ix++) {
    for (let iy = Math.floor(-half / size); iy < Math.ceil(half / size); iy++) keys.push(`${ix},${iy}`);
  }
  return keys;
}

describe('détail par proximité : tuiles', () => {
  it('tuile d’un point et d’un bâtiment (centre de son emprise), distance au carré de la tuile', () => {
    expect(tileKeyAt(0, 0, 250)).toBe('0,0');
    expect(tileKeyAt(-0.1, 249.9, 250)).toBe('-1,0');
    expect(tileKeyAt(-250, -250.1, 250)).toBe('-1,-2');
    const house = makeBuilding([{ outer: rect(240, 10, 270, 30), holes: [] }]);
    expect(buildingCenter(house)).toEqual({ x: 255, y: 20 });
    expect(buildingTile(house, 250)).toBe('1,0');

    expect(tileDistance('0,0', { x: 10, y: 10 }, 100)).toBe(0);
    expect(tileDistance('0,0', { x: 150, y: 50 }, 100)).toBeCloseTo(50);
    expect(tileDistance('0,0', { x: -30, y: -40 }, 100)).toBeCloseTo(50);
    expect(tileDistance('2,0', { x: 0, y: 0 }, 100)).toBeCloseTo(200);
  });

  it('réglages par défaut : tuiles de 200 m, rayon de 500 m, hystérésis de 150 m', () => {
    expect(PROXIMITY_SETTINGS).toEqual({ tileSizeM: 200, radiusM: 500, hysteresisM: 150 });
  });

  it('choix selon la distance : tout bâtiment dont le centre est dans le rayon est dans une tuile détaillée, aucune tuile au-delà du rayon', () => {
    const buildings = syntheticCity(1600, 2000, 7);
    const byTile = buildingsByTile(buildings, SETTINGS.tileSizeM);
    const rand = random(3);
    for (let n = 0; n < 20; n++) {
      const focus = { x: (rand() - 0.5) * 2000, y: (rand() - 0.5) * 2000 };
      const chosen = selectDetailTiles(byTile.keys(), focus, SETTINGS);
      for (const b of buildings) {
        const c = buildingCenter(b);
        const near = Math.hypot(c.x - focus.x, c.y - focus.y) <= SETTINGS.radiusM;
        if (near) expect(chosen.has(buildingTile(b, SETTINGS.tileSizeM))).toBe(true);
      }
      for (const key of chosen) expect(tileDistance(key, focus, SETTINGS.tileSizeM)).toBeLessThanOrEqual(SETTINGS.radiusM);
      // Seulement des tuiles qui ont des bâtiments.
      for (const key of chosen) expect(byTile.has(key)).toBe(true);
    }
    // Sans point visé : toutes.
    expect(selectDetailTiles(byTile.keys(), null, SETTINGS).size).toBe(byTile.size);
  });

  it('stable quand on bouge un peu : rien ne change sous l’hystérésis, les tuiles suivent un grand déplacement', () => {
    const tiles = grid(1500, SETTINGS.tileSizeM);
    let focus = { x: 30, y: -20 };
    let current = selectDetailTiles(tiles, focus, SETTINGS);
    const first = new Set(current);
    // Va-et-vient de 40 m au plus autour du départ (deux points à 80 m au plus l'un de l'autre :
    // l'hystérésis), dans toutes les directions.
    const rand = random(11);
    for (let n = 0; n < 200; n++) {
      const angle = rand() * 2 * Math.PI;
      const r = rand() * 40;
      focus = { x: 30 + r * Math.cos(angle), y: -20 + r * Math.sin(angle) };
      const next = selectDetailTiles(tiles, focus, SETTINGS, current);
      // Des tuiles peuvent s'ajouter (elles entrent dans le rayon), aucune ne part.
      for (const key of current) expect(next.has(key)).toBe(true);
      current = next;
    }
    // Revenu au point de départ : les tuiles ajoutées en route restent (hystérésis), rien ne clignote.
    const back = selectDetailTiles(tiles, { x: 30, y: -20 }, SETTINGS, current);
    expect([...back].sort()).toEqual([...current].sort());
    for (const key of first) expect(back.has(key)).toBe(true);
    // Une deuxième visite au même point ne change rien.
    expect(detailTilesChange(back, selectDetailTiles(tiles, { x: 30, y: -20 }, SETTINGS, back), { x: 30, y: -20 }, SETTINGS.tileSizeM)).toEqual({ add: [], remove: [] });

    // Grand déplacement : les tuiles lointaines partent, de nouvelles arrivent.
    const far = { x: 900, y: 600 };
    const moved = selectDetailTiles(tiles, far, SETTINGS, back);
    const change = detailTilesChange(back, moved, far, SETTINGS.tileSizeM);
    expect(change.remove.length).toBeGreaterThan(0);
    expect(change.add.length).toBeGreaterThan(0);
    for (const key of change.remove) expect(tileDistance(key, far, SETTINGS.tileSizeM)).toBeGreaterThan(SETTINGS.radiusM + SETTINGS.hysteresisM);
  });

  it('tuiles à construire de la plus proche à la plus lointaine', () => {
    const focus = { x: 420, y: 130 };
    const target = selectDetailTiles(grid(1000, SETTINGS.tileSizeM), focus, SETTINGS);
    const { add, remove } = detailTilesChange(new Set(), target, focus, SETTINGS.tileSizeM);
    expect(remove).toEqual([]);
    expect(add).toHaveLength(target.size);
    const distances = add.map((key) => tileDistance(key, focus, SETTINGS.tileSizeM));
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(add[0]).toBe('4,1');
  });

  it('bâtiments triés par tuile : chaque tuile est un bloc contigu, l’ordre d’origine gardé dans la tuile', () => {
    const buildings = syntheticCity(400, 1000, 5);
    const sorted = sortByTile(buildings, SETTINGS.tileSizeM);
    expect(sorted).toHaveLength(buildings.length);
    const keys = sorted.map((b) => buildingTile(b, SETTINGS.tileSizeM));
    const seen = new Set<string>();
    keys.forEach((key, i) => {
      if (i > 0 && keys[i - 1] !== key) {
        expect(seen.has(key)).toBe(false);
        seen.add(keys[i - 1]!);
      }
    });
    const byTile = buildingsByTile(buildings, SETTINGS.tileSizeM);
    for (const [key, list] of byTile) {
      const inSorted = sorted.filter((b) => buildingTile(b, SETTINGS.tileSizeM) === key);
      expect(inSorted).toEqual(list);
    }
  });
});
