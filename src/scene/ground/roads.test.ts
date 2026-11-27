import { Box3, Vector3, type Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_GROUND_OFFSETS } from './options';
import { gridRelief, road, triangles, vertices } from './ground.fixtures';
import { buildRoads } from './roads';

const OFFSET = DEFAULT_GROUND_OFFSETS.route;
const flat = gridRelief(() => 50);

describe('buildRoads', () => {
  it('construit un ruban de la largeur estimée, le long du tracé', () => {
    const group = buildRoads([road([{ x: 0, y: 0 }, { x: 100, y: 0 }], { width: 6 })], flat);
    const mesh = group.getObjectByName('route-routes') as Mesh;
    const box = new Box3().setFromObject(mesh);
    const size = box.getSize(new Vector3());

    expect(size.x).toBeCloseTo(100);
    expect(size.z).toBeCloseTo(6); // largeur : le nord local devient −z
    expect(box.min.z).toBeCloseTo(-3);
    for (const v of vertices(mesh)) expect(v.altitude).toBeCloseTo(50 + OFFSET, 4);
  });

  it('garde la largeur dans un virage (onglet)', () => {
    const group = buildRoads(
      [road([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }], { width: 4 })],
      flat,
      { drapeSpacing: 100 },
    );
    const v = vertices(group.getObjectByName('route-routes'));
    // Sommets de l'angle : onglet à 45°, à √2 × demi-largeur de l'axe.
    const corner = v.filter((p) => Math.abs(p.x + p.y - 50) < 1e-6);
    expect(corner.length).toBeGreaterThan(0);
    for (const p of corner) expect(Math.hypot(p.x - 50, p.y)).toBeCloseTo(2 * Math.SQRT2, 4);
  });

  it('drape le ruban sur une pente, sommet par sommet, légèrement surélevé', () => {
    const height = (x: number, y: number) => 100 + 0.2 * x - 0.1 * y;
    const slope = gridRelief(height);
    const group = buildRoads([road([{ x: -80, y: -60 }, { x: 90, y: 70 }], { width: 8 })], slope);
    const v = vertices(group.getObjectByName('route-routes'));

    for (const p of v) expect(p.altitude).toBeCloseTo(height(p.x, p.y) + OFFSET, 3);
    // Échantillonné au moins tous les 5 m (pas du relief) : ~214 m de long.
    const distinct = new Set(v.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`));
    expect(distinct.size).toBeGreaterThanOrEqual(2 * Math.ceil(Math.hypot(170, 130) / 5));
  });

  it('pose le tablier d’un pont droit et horizontal entre ses extrémités, sans plonger dans la rivière', () => {
    // Rivière encaissée de 10 m entre x = −15 et x = 15 ; pont de 40 m : une travée, sans pile.
    const valley = gridRelief((x) => (Math.abs(x) < 15 ? 90 : 100));
    const line = [-20, -10, 0, 10, 20].map((x) => ({ x, y: 0 }));
    const group = buildRoads([road(line, { bridge: true, width: 8 })], valley, {
      bridgeThickness: 0,
      simplifyTolerance: 0,
    });

    expect(group.getObjectByName('route-routes')).toBeUndefined();
    const v = vertices(group.getObjectByName('route-ponts'));
    expect(v.length).toBeGreaterThan(0);
    for (const p of v) expect(p.altitude).toBeCloseTo(100 + OFFSET, 4);
    expect(group.userData).toMatchObject({ bridges: 1, roads: 0 });
  });

  it('incline le tablier en ligne droite quand les extrémités ne sont pas à la même altitude', () => {
    const relief = gridRelief((x) => (Math.abs(x) < 15 ? 80 : x < 0 ? 100 : 104));
    const group = buildRoads([road([{ x: -20, y: 0 }, { x: 0, y: 0 }, { x: 20, y: 0 }], { bridge: true })], relief, {
      bridgeThickness: 0,
      simplifyTolerance: 0,
    });
    for (const p of vertices(group.getObjectByName('route-ponts'))) {
      expect(p.altitude).toBeCloseTo(102 + p.x / 10 + OFFSET, 3);
    }
  });

  it('donne au tablier des flancs de l’épaisseur demandée, orientés vers l’extérieur', () => {
    const valley = gridRelief((x) => (Math.abs(x) < 15 ? 90 : 100));
    const group = buildRoads([road([{ x: -20, y: 0 }, { x: 20, y: 0 }], { bridge: true })], valley, {
      bridgeThickness: 1.5,
    });
    const mesh = group.getObjectByName('route-ponts') as Mesh;
    const levels = new Set(vertices(mesh).map((p) => p.altitude.toFixed(3)));
    expect([...levels].sort()).toEqual([(98.5 + OFFSET).toFixed(3), (100 + OFFSET).toFixed(3)].sort());

    // Volume fermé : dessus, dessous, deux flancs, deux bouts (deux triangles chacun).
    expect(triangles(mesh)).toHaveLength(12);
    const normal = mesh.geometry.getAttribute('normal');
    const sides: number[] = [];
    const ends: number[] = [];
    for (let i = 0; i < normal.count; i += 3) {
      if (Math.abs(normal.getY(i)) > 1e-6) continue;
      if (Math.abs(normal.getZ(i)) > 0.99) sides.push(Math.sign(normal.getZ(i)));
      else ends.push(Math.sign(normal.getX(i)));
    }
    // Flancs vers l'extérieur (nord −z, sud +z), bouts vers l'ouest et vers l'est.
    expect(sides.sort()).toEqual([-1, -1, 1, 1]);
    expect(ends.sort()).toEqual([-1, -1, 1, 1]);
  });

  it('oriente toutes les facettes des routes vers le haut', () => {
    const group = buildRoads([road([{ x: 0, y: 0 }, { x: -40, y: 30 }, { x: 10, y: 80 }])], flat);
    const normal = (group.getObjectByName('route-routes') as Mesh).geometry.getAttribute('normal');
    for (let i = 0; i < normal.count; i++) expect(normal.getY(i)).toBeGreaterThan(0.99);
  });

  it('ignore les tunnels et les tracés réduits à un point', () => {
    const group = buildRoads(
      [
        road([{ x: 0, y: 0 }, { x: 10, y: 0 }], { tunnel: true }),
        road([{ x: 5, y: 5 }, { x: 5, y: 5 }]),
        road([{ x: 0, y: 0 }, { x: 0, y: 10 }]),
      ],
      flat,
    );
    expect(group.userData).toMatchObject({ roads: 1, bridges: 0, skipped: 2 });
    expect(group.children).toHaveLength(1);
  });

  it('fusionne toutes les routes en un seul mesh', () => {
    const roads = Array.from({ length: 20 }, (_, i) => road([{ x: i * 10, y: 0 }, { x: i * 10, y: 50 }]));
    const group = buildRoads(roads, flat);
    expect(group.children).toHaveLength(1);
    expect(group.children[0]!.userData.featureCount).toBe(20);
  });

  it('simplifie le tracé avec la tolérance demandée', () => {
    const wobbly = Array.from({ length: 21 }, (_, i) => ({ x: i * 5, y: i % 2 === 0 ? 0 : 0.2 }));
    const count = (tolerance: number) =>
      vertices(buildRoads([road(wobbly)], flat, { simplifyTolerance: tolerance, drapeSpacing: 1000 }).children[0]).length;
    expect(count(0.5)).toBe(6); // une ligne droite : un seul tronçon, deux triangles
    expect(count(0)).toBe(20 * 6);
  });

  it('pose les routes à plat sans relief', () => {
    const group = buildRoads([road([{ x: 0, y: 0 }, { x: 30, y: 0 }])], null);
    for (const v of vertices(group.children[0])) expect(v.altitude).toBeCloseTo(OFFSET);
  });
});
