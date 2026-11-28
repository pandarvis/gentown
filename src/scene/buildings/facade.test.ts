import { describe, expect, it } from 'vitest';
import { buildingsFromFeatures, type Building, type FootprintPolygon } from '../../data/buildings';
import { RESPONSE_ALBI_CENTRE, ZONE_ALBI_CENTRE } from '../../data/buildings/batiment.fixtures';
import { createLocalFrame, localBounds } from '../../geo/localFrame';
import type { LocalPoint } from '../../geo/types';
import { collectFacetsWithStats } from '../export/collectFacets';
import { testCity, testFrame } from '../export/export.fixtures';
import { buildBuildings, FACET_INDEX_ATTRIBUTE, type BuildingMesh, type BuildingsGroupUserData } from './buildBuildings';
import { flatHeightmap, makeBuilding, openEdgeCount, rect, syntheticCity } from './buildings.fixtures';
import { facadeWall } from './facade';
import {
  createFacadePlanner,
  emptyFacadeStats,
  FACADE_SETTINGS,
  wallFrame,
  type BuildingFacadePlan,
  type FacadeContext,
  type Opening,
} from './facadePlan';
import type { BuildingSceneCategory, LocalPoint3 } from './types';

/** Sol du relief plat des tests (m) : sol 100, base 99. */
const GROUND = 100;

function house(outer: readonly LocalPoint[], overrides: Partial<Building> = {}): Building {
  return makeBuilding([{ outer, holes: [] }], { id: 'BATIMENT0000000000000042', height: 6, ...overrides });
}

/** Plan des façades d'un bâtiment posé sur le relief plat (comme dans `buildBuildings`). */
function planOf(building: Building, context: Partial<FacadeContext> = {}, category: BuildingSceneCategory = 'maison'): BuildingFacadePlan {
  const plan = createFacadePlanner({ buildings: [building], ...context })({
    building,
    category,
    polygons: building.footprint,
    ground: GROUND,
    base: GROUND - 1,
    eave: GROUND + building.height,
  });
  expect(plan).not.toBeNull();
  return plan!;
}

/** Une facette du mesh, en repère local (`x` est, `y` nord, `z` altitude). */
interface MeshFacet {
  readonly facet: number;
  readonly building: number;
  readonly part: number;
  readonly points: LocalPoint3[];
  readonly normal: LocalPoint3;
  readonly centroid: LocalPoint3;
}

/** Facettes d'un mesh de bâtiments, regroupées par `facetIndex`. */
function meshFacets(mesh: BuildingMesh): MeshFacet[] {
  const position = mesh.geometry.getAttribute('position');
  const facetIndex = mesh.geometry.getAttribute(FACET_INDEX_ATTRIBUTE);
  const buildingIndex = mesh.geometry.getAttribute('buildingIndex');
  const byFacet = new Map<number, { building: number; points: LocalPoint3[] }>();
  for (let i = 0; i < position.count; i++) {
    const f = facetIndex.getX(i);
    let entry = byFacet.get(f);
    if (!entry) byFacet.set(f, (entry = { building: buildingIndex.getX(i), points: [] }));
    // Scène : x est, y altitude, z sud.
    entry.points.push({ x: position.getX(i), y: -position.getZ(i), z: position.getY(i) });
  }
  return [...byFacet].map(([facet, { building, points }]) => {
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < points.length; i += 3) {
      const [a, b, c] = [points[i]!, points[i + 1]!, points[i + 2]!];
      const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
      const v = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
      nx += u.y * v.z - u.z * v.y;
      ny += u.z * v.x - u.x * v.z;
      nz += u.x * v.y - u.y * v.x;
    }
    const l = Math.hypot(nx, ny, nz);
    const centroid = points.reduce((s, p) => ({ x: s.x + p.x / points.length, y: s.y + p.y / points.length, z: s.z + p.z / points.length }), {
      x: 0,
      y: 0,
      z: 0,
    });
    return { facet, building, part: mesh.userData.facetParts?.[facet] ?? 0, points, normal: { x: nx / l, y: ny / l, z: nz / l }, centroid };
  });
}

/** Creux d'une ouverture d'un mur, en repère local : point du mur à `t`, retrait `d`, altitude `z`. */
function openingBoxes(plan: BuildingFacadePlan): { contains(p: LocalPoint3): boolean; opening: Opening }[] {
  const out: { contains(p: LocalPoint3): boolean; opening: Opening }[] = [];
  for (const ring of plan.rings.flat()) {
    ring.walls.forEach((wall, i) => {
      const a = ring.points[i]!;
      const b = ring.points[(i + 1) % ring.points.length]!;
      const f = wallFrame(a, b);
      for (const o of wall.openings) {
        out.push({
          opening: o,
          contains: (p) => {
            const t = (p.x - a.x) * f.ux + (p.y - a.y) * f.uy;
            const d = -((p.x - a.x) * f.nx + (p.y - a.y) * f.ny);
            return t > o.t0 && t < o.t1 && d > 0 && d < o.depth && p.z > o.z0 && p.z < o.z1;
          },
        });
      }
    });
  }
  return out;
}

describe('façades du mode Détaillé : fenêtres', () => {
  it('une rangée de fenêtres par étage (nombre d’étages BD TOPO, sinon hauteur ÷ 3 m)', () => {
    for (const [overrides, rows] of [
      [{ height: 9, floors: 3 }, 3],
      [{ height: 6.2, floors: null }, 2],
      [{ height: 12.5, floors: null }, 4],
      [{ height: 3.4, floors: 1 }, 1],
      [{ height: 15, floors: 5, category: 'immeuble' as const }, 5],
    ] as const) {
      const building = house(rect(0, 0, 12, 8), overrides);
      const plan = planOf(building, {}, building.category === 'immeuble' ? 'immeuble' : 'maison');
      expect(plan.rows).toHaveLength(rows);
      // Géométrie : les fonds des fenêtres du mur sud (normale vers le sud) sont sur `rows` hauteurs.
      const group = buildBuildings([building], flatHeightmap(GROUND), { detail: 'detaille' });
      const backs = meshFacets(group.children[0] as BuildingMesh).filter(
        (f) => f.part === 1 && f.normal.y < -0.999 && Math.abs(f.centroid.y - FACADE_SETTINGS.windowDepthM) < 1e-3,
      );
      const levels = new Set(backs.map((f) => Math.min(...f.points.map((p) => p.z)).toFixed(3)));
      expect(levels.size).toBe(rows);
      // Chaque rangée est dans la hauteur de son étage.
      const floor = building.height / rows;
      plan.rows.forEach((row, k) => {
        expect(row.z0).toBeGreaterThan(GROUND + k * floor);
        expect(row.z1).toBeLessThan(GROUND + (k + 1) * floor);
      });
    }
  });

  it('fenêtres de maison plus hautes que larges ; immeuble en trame plus serrée ; espacement régulier', () => {
    const maison = planOf(house(rect(0, 0, 16, 8), { height: 6 }));
    const immeuble = planOf(house(rect(0, 0, 16, 8), { height: 15, category: 'immeuble' }), {}, 'immeuble');
    const windowsOf = (plan: BuildingFacadePlan): Opening[] => plan.rings[0]![0]!.walls[0]!.openings.filter((o) => o.kind === 'fenetre');
    for (const o of windowsOf(maison)) expect(o.z1 - o.z0).toBeGreaterThan(o.t1 - o.t0);
    const row = (plan: BuildingFacadePlan): number[] =>
      windowsOf(plan)
        .filter((o) => o.z0 === plan.rows[plan.rows.length - 1]!.z0)
        .map((o) => (o.t0 + o.t1) / 2);
    const axesMaison = row(maison);
    const axesImmeuble = row(immeuble);
    expect(axesImmeuble.length).toBeGreaterThan(axesMaison.length);
    for (const axes of [axesMaison, axesImmeuble]) {
      const gaps = axes.slice(1).map((c, i) => c - axes[i]!);
      for (const g of gaps) expect(g).toBeCloseTo(gaps[0]!, 9);
      // Travées égales : marges égales aux deux bouts du mur.
      expect(axes[0]!).toBeCloseTo(16 - axes[axes.length - 1]!, 9);
    }
  });

  it('fenêtres en creux : fond en retrait, tableaux et fond tournés vers le creux (donc vers l’extérieur)', () => {
    const building = house(rect(0, 0, 12, 8), { height: 9, floors: 3 });
    const plan = planOf(building);
    const boxes = openingBoxes(plan);
    const group = buildBuildings([building], flatHeightmap(GROUND), { detail: 'detaille' });
    const openings = meshFacets(group.children[0] as BuildingMesh).filter((f) => f.part === 1);
    // 5 facettes par ouverture : fond, appui, linteau, deux jambages.
    expect(openings).toHaveLength(5 * boxes.length);
    for (const f of openings) {
      // Juste devant la facette (du côté de sa normale) : l'air du creux d'une ouverture.
      const probe = { x: f.centroid.x + f.normal.x * 0.01, y: f.centroid.y + f.normal.y * 0.01, z: f.centroid.z + f.normal.z * 0.01 };
      expect(boxes.some((box) => box.contains(probe))).toBe(true);
    }
    // Les fonds regardent dehors, à la profondeur du creux derrière le nu du mur.
    // Mur sud (y = 0, normale vers −y) : ses fonds, entre ses deux bouts (les jambages des murs est et ouest ont aussi une normale ±y).
    const south = openings.filter((f) => f.normal.y < -0.999 && f.centroid.x > 0.3 && f.centroid.x < 11.7);
    expect(south.length).toBeGreaterThan(0);
    for (const f of south) expect([FACADE_SETTINGS.windowDepthM, FACADE_SETTINGS.doorDepthM].some((d) => Math.abs(f.centroid.y - d) < 1e-3)).toBe(true);
    const total = boxes.length;
    expect((group.userData as BuildingsGroupUserData).stats.facades!.windows + (group.userData as BuildingsGroupUserData).stats.facades!.doors).toBe(total);
  });

  it('pas de fenêtre sur un mur mitoyen (collé ou à moins de 0,5 m d’une autre emprise) ni sur un mur trop court', () => {
    const left = house(rect(0, 0, 10, 8), { id: 'BATIMENT_GAUCHE' });
    const right = house(rect(10.3, 0, 20, 8), { id: 'BATIMENT_DROITE' });
    const far = house(rect(40, 0, 50, 8), { id: 'BATIMENT_LOIN' });
    const all = [left, right, far];
    const kindsOf = (b: Building): string[] => planOf(b, { buildings: all }).rings[0]![0]!.walls.map((w) => w.kind);
    // Murs : sud, est, nord, ouest.
    expect(kindsOf(left)).toEqual(['facade', 'mitoyen', 'facade', 'facade']);
    expect(kindsOf(right)).toEqual(['facade', 'facade', 'facade', 'mitoyen']);
    expect(kindsOf(far)).toEqual(['facade', 'facade', 'facade', 'facade']);
    for (const b of all) {
      for (const wall of planOf(b, { buildings: all }).rings[0]![0]!.walls) {
        if (wall.kind === 'mitoyen') {
          expect(wall.openings).toHaveLength(0);
          expect(wall.bands).toBe(false);
        }
      }
    }
    // Dans le mesh : aucune ouverture sur les murs face à face (x = 10 et x = 10,3).
    const group = buildBuildings(all, flatHeightmap(GROUND), { detail: 'detaille' });
    const mesh = group.children[0] as BuildingMesh;
    const openings = meshFacets(mesh).filter((f) => f.part === 1);
    expect(openings.length).toBeGreaterThan(0);
    expect(openings.filter((f) => f.centroid.x > 9.5 && f.centroid.x < 10.8)).toHaveLength(0);
    expect(openEdgeCount(mesh, GROUND - 1)).toBe(0);

    // Mur trop court : l'aile de 2 m d'un L n'a ni fenêtre ni porte (mais garde ses bandes).
    const l = house([
      { x: 0, y: 0 },
      { x: 12, y: 0 },
      { x: 12, y: 2 },
      { x: 10, y: 2 },
      { x: 10, y: 8 },
      { x: 0, y: 8 },
    ]);
    const walls = planOf(l).rings[0]![0]!.walls;
    expect(walls[1]!.kind).toBe('courte');
    expect(walls[2]!.kind).toBe('courte');
    for (const w of [walls[1]!, walls[2]!]) {
      expect(w.openings).toHaveLength(0);
      expect(w.bands).toBe(true);
    }
    expect(walls[0]!.openings.length).toBeGreaterThan(0);
  });

  it('pas de fenêtre sur le côté de coupe au bord de la zone', () => {
    const building = house(rect(0, 0, 20, 8));
    const zone = { minX: -50, minY: -50, maxX: 4, maxY: 50 };
    const group = buildBuildings([building], flatHeightmap(GROUND), { detail: 'detaille', zoneBounds: zone });
    const stats = (group.userData as BuildingsGroupUserData).stats.facades!;
    expect(stats.walls.coupe).toBe(1);
    const mesh = group.children[0] as BuildingMesh;
    expect(meshFacets(mesh).filter((f) => f.part === 1 && f.centroid.x > 3.5)).toHaveLength(0);
    const position = mesh.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) expect(position.getX(i)).toBeLessThanOrEqual(4 + 1e-4);
    expect(openEdgeCount(mesh, GROUND - 1)).toBe(0);
  });

  it('budget : au plus `maxWindowsPerWall` fenêtres par rangée, même sur un très long mur', () => {
    const plan = planOf(house(rect(0, 0, 200, 10), { height: 6 }));
    const south = plan.rings[0]![0]!.walls[0]!.openings.filter((o) => o.kind === 'fenetre' && o.z0 === plan.rows[1]!.z0);
    expect(south).toHaveLength(FACADE_SETTINGS.maxWindowsPerWall);
  });
});

describe('façades du mode Détaillé : portes', () => {
  it('une porte par maison, au rez-de-chaussée, sur le mur qui regarde la rue la plus proche', () => {
    const building = house(rect(0, 0, 12, 8));
    // Rue au nord, à 5 m.
    const north = planOf(building, { streets: [[{ x: -20, y: 13 }, { x: 40, y: 13 }]] });
    const doorsOf = (plan: BuildingFacadePlan): { wall: number; door: Opening }[] =>
      plan.rings[0]![0]!.walls.flatMap((w, wall) => w.openings.filter((o) => o.kind === 'porte').map((door) => ({ wall, door })));
    expect(doorsOf(north)).toHaveLength(1);
    expect(doorsOf(north)[0]!.wall).toBe(2);
    const door = doorsOf(north)[0]!.door;
    expect(door.z0).toBeCloseTo(GROUND + FACADE_SETTINGS.plinth.heightM, 9);
    expect(door.z1).toBeLessThan(GROUND + building.height / north.floors);
    expect(door.z1 - door.z0).toBeGreaterThan(door.t1 - door.t0);
    // Rue à l'est, à 3 m : la porte passe sur le mur est (court, mais assez long).
    expect(doorsOf(planOf(building, { streets: [[{ x: 15, y: -20 }, { x: 15, y: 30 }]] }))[0]!.wall).toBe(1);
    // Une rue derrière le mur (côté intérieur) ne compte pas : sans rue devant, le plus long mur.
    expect(doorsOf(planOf(building))[0]!.wall).toBe(0);
    // Pas de fenêtre du rez-de-chaussée sous la porte.
    const wall = north.rings[0]![0]!.walls[2]!;
    for (const o of wall.openings) {
      if (o.kind === 'fenetre' && o.z0 < door.z1) expect(o.t1 <= door.t0 || o.t0 >= door.t1).toBe(true);
    }
  });

  it('une porte et une seule pour chaque maison d’une ville (sauf maison sans mur libre) ; une entrée par immeuble', { timeout: 30_000 }, () => {
    const city = syntheticCity(300, 600, 7).filter((b) => b.category === 'maison' || b.category === 'immeuble');
    const group = buildBuildings(city, flatHeightmap(GROUND), { detail: 'detaille' });
    const stats = (group.userData as BuildingsGroupUserData).stats.facades!;
    expect(stats.buildings).toBe(city.length);
    expect(stats.doors).toBe(city.length);
    for (const building of city) {
      const plan = planOf(building, { buildings: city }, building.category === 'immeuble' ? 'immeuble' : 'maison');
      const doors = plan.rings.flat().flatMap((r) => r.walls.flatMap((w) => w.openings.filter((o) => o.kind === 'porte')));
      expect(doors).toHaveLength(1);
      const size = FACADE_SETTINGS.doors[building.category === 'immeuble' ? 'immeuble' : 'maison'];
      expect(doors[0]!.t1 - doors[0]!.t0).toBeLessThanOrEqual(size.widthM + 1e-9);
    }
    // Maison entre deux mitoyennes, coupée devant et derrière par la zone : aucun mur libre, pas de porte.
    const middle = house(rect(10, 0, 20, 8), { id: 'BATIMENT_MILIEU' });
    const neighbours = [house(rect(0, 0, 10, 8), { id: 'A' }), house(rect(20, 0, 30, 8), { id: 'B' })];
    const zone = { minX: -100, minY: 0, maxX: 100, maxY: 8 };
    const plan = planOf(middle, { buildings: [middle, ...neighbours], zone });
    expect(plan.rings[0]![0]!.walls.map((w) => w.kind)).toEqual(['coupe', 'mitoyen', 'coupe', 'mitoyen']);
    expect(plan.rings.flat().flatMap((r) => r.walls.flatMap((w) => w.openings))).toHaveLength(0);
  });
});

describe('façades du mode Détaillé : corniches, soubassements, volumes', () => {
  it('soubassement en saillie au pied, corniche en débord sous la gouttière', () => {
    const building = house(rect(0, 0, 12, 8), { height: 6 });
    const group = buildBuildings([building], flatHeightmap(GROUND), { detail: 'detaille' });
    const facets = meshFacets(group.children[0] as BuildingMesh);
    const southPlanes = facets.filter((f) => f.normal.y < -0.999 && f.part === 0).map((f) => f.centroid.y);
    const ys = [...new Set(southPlanes.map((y) => y.toFixed(4)))].map(Number).sort((a, b) => a - b);
    // Corniche (−0,18), soubassement (−0,05), nu du mur (0).
    expect(ys).toEqual([-FACADE_SETTINGS.cornice.depthM, -FACADE_SETTINGS.plinth.depthM, 0]);
    // Dessus du soubassement et de la corniche vers le ciel, dessous de la corniche vers le sol.
    const horizontal = facets.filter((f) => Math.abs(f.normal.z) > 0.999 && f.centroid.z < GROUND + building.height - 1e-6 || (Math.abs(f.normal.z) > 0.999 && f.centroid.y < 0));
    const levels = (sign: number): string[] =>
      [...new Set(horizontal.filter((f) => Math.sign(f.normal.z) === sign && f.part === 0).map((f) => f.centroid.z.toFixed(3)))].sort();
    expect(levels(1)).toEqual([(GROUND + FACADE_SETTINGS.plinth.heightM).toFixed(3), (GROUND + building.height).toFixed(3)]);
    expect(levels(-1)).toEqual([(GROUND + building.height - FACADE_SETTINGS.cornice.heightM).toFixed(3)]);
  });

  it('volumes fermés, facettes planes et propres : données d’Albi et ville synthétique, découpe et cours comprises', { timeout: 60_000 }, () => {
    const frame = createLocalFrame(ZONE_ALBI_CENTRE);
    const albi = buildingsFromFeatures(RESPONSE_ALBI_CENTRE.features, frame).buildings;
    const courtyard = makeBuilding([{ outer: rect(100, 100, 130, 125), holes: [rect(108, 108, 122, 117, true)] }], {
      id: 'BATIMENT_COUR',
      category: 'immeuble',
      height: 14,
      floors: 4,
    });
    const cases: { buildings: readonly Building[]; zone: ReturnType<typeof localBounds> }[] = [
      { buildings: [...syntheticCity(400, 800, 3), courtyard], zone: { minX: -310, minY: -330, maxX: 290, maxY: 270 } },
      { buildings: albi, zone: localBounds(frame) },
    ];
    for (const { buildings, zone } of cases) {
      const group = buildBuildings(buildings, flatHeightmap(GROUND), { detail: 'detaille', zoneBounds: zone });
      const stats = (group.userData as BuildingsGroupUserData).stats.facades!;
      expect(stats.windows).toBeGreaterThan(0);
      expect(stats.doors).toBeGreaterThan(0);
      for (const mesh of group.children as BuildingMesh[]) {
        expect(openEdgeCount(mesh, GROUND - 1)).toBe(0);
        // Planes : tous les sommets d'une facette dans le plan de sa normale moyenne (au mm près, Float32 de la scène).
        let worst = 0;
        for (const f of meshFacets(mesh)) {
          const d0 = f.normal.x * f.points[0]!.x + f.normal.y * f.points[0]!.y + f.normal.z * f.points[0]!.z;
          for (const p of f.points) worst = Math.max(worst, Math.abs(f.normal.x * p.x + f.normal.y * p.y + f.normal.z * p.z - d0));
        }
        expect(worst).toBeLessThan(2e-3);
      }
    }
  });

  it('un mur à angle très aigu perd ses bandes, sans casser le volume', () => {
    // Triangle très pointu (angle de 8° au sommet est).
    const building = house([
      { x: 0, y: 0 },
      { x: 30, y: 2 },
      { x: 0, y: 6 },
    ]);
    const stats = emptyFacadeStats();
    const plan = createFacadePlanner({ buildings: [building] }, FACADE_SETTINGS, stats)({
      building,
      category: 'maison',
      polygons: building.footprint,
      ground: GROUND,
      base: GROUND - 1,
      eave: GROUND + 6,
    })!;
    expect(stats.bandFallbacks).toBeGreaterThan(0);
    expect(plan.rings[0]![0]!.walls.some((w) => !w.bands)).toBe(true);
    const group = buildBuildings([building], flatHeightmap(GROUND), { detail: 'detaille' });
    expect(openEdgeCount(group.children[0] as BuildingMesh, GROUND - 1)).toBe(0);
  });

  it('constructions légères et catégorie « autre » : murs extrudés ; monuments extrudés : bandes sans ouvertures', () => {
    const shed = house(rect(0, 0, 6, 4), { category: 'autre' });
    const light = house(rect(0, 0, 6, 4), { lightweight: true });
    for (const b of [shed, light]) {
      const plan = createFacadePlanner({ buildings: [b] })({ building: b, category: 'immeuble', polygons: b.footprint, ground: GROUND, base: GROUND - 1, eave: GROUND + 6 });
      expect(plan).toBeNull();
    }
    const church = house(rect(0, 0, 30, 12), { category: 'monument', height: 15 });
    const plan = planOf(church, {}, 'monument');
    expect(plan.rings.flat().flatMap((r) => r.walls.flatMap((w) => w.openings))).toHaveLength(0);
    expect(plan.rings[0]![0]!.walls.every((w) => w.bands)).toBe(true);
  });
});

describe('façades du mode Détaillé : stabilité, mode Simple, export', () => {
  it('même bâtiment → mêmes façades, d’une construction à l’autre et quels que soient les autres bâtiments', () => {
    const frame = createLocalFrame(ZONE_ALBI_CENTRE);
    const albi = buildingsFromFeatures(RESPONSE_ALBI_CENTRE.features, frame).buildings;
    const build = (buildings: readonly Building[]): BuildingMesh[] =>
      buildBuildings(buildings, flatHeightmap(GROUND), { detail: 'detaille' }).children as BuildingMesh[];
    const a = build(albi);
    const b = build(albi);
    a.forEach((mesh, i) => {
      expect(Array.from(mesh.geometry.getAttribute('position').array)).toEqual(Array.from(b[i]!.geometry.getAttribute('position').array));
      expect(Array.from(mesh.userData.facetParts ?? [])).toEqual(Array.from(b[i]!.userData.facetParts ?? []));
    });
    // Une maison seule, puis avec une maison éloignée construite avant elle : mêmes triangles.
    const target = house(rect(0, 0, 14, 9), { id: 'BATIMENT0000000000000777', height: 7 });
    const other = house(rect(200, 200, 210, 208), { id: 'BATIMENT0000000000000001' });
    const alone = build([target])[0]!;
    const withOther = build([other, target])[0]!;
    const start = withOther.userData.triangleStarts[1]!;
    const pa = Array.from(alone.geometry.getAttribute('position').array);
    const pb = Array.from(withOther.geometry.getAttribute('position').array).slice(start * 9);
    expect(pb).toEqual(pa);
  });

  it('les détails inventés dépendent de l’identifiant : deux maisons identiques d’identifiants différents diffèrent', () => {
    const plans = ['BATIMENT0000000000000101', 'BATIMENT0000000000000202', 'BATIMENT0000000000000303'].map((id) =>
      planOf(house(rect(0, 0, 14, 9), { id, height: 7 })).rings[0]![0]!.walls[0]!.openings.map((o) => `${o.kind}:${o.t0.toFixed(3)}`).join(),
    );
    expect(new Set(plans).size).toBeGreaterThan(1);
  });

  it('mode Simple inchangé : murs extrudés, mêmes triangles avec ou sans rues, ni sous-parties ni comptes de façades', () => {
    const frame = createLocalFrame(ZONE_ALBI_CENTRE);
    const albi = buildingsFromFeatures(RESPONSE_ALBI_CENTRE.features, frame).buildings;
    const simple = buildBuildings(albi, flatHeightmap(GROUND));
    const withStreets = buildBuildings(albi, flatHeightmap(GROUND), { detail: 'simple', streets: [[{ x: -500, y: 0 }, { x: 500, y: 0 }]] });
    expect((simple.userData as BuildingsGroupUserData).stats.facades).toBeNull();
    simple.children.forEach((child, i) => {
      const mesh = child as BuildingMesh;
      const other = withStreets.children[i] as BuildingMesh;
      expect(Array.from(mesh.geometry.getAttribute('position').array)).toEqual(Array.from(other.geometry.getAttribute('position').array));
      expect(mesh.userData.facetParts).toBeUndefined();
    });
    // Une maison : 4 murs de 2 triangles et un toit plat de 2 triangles, 5 facettes.
    const one = buildBuildings([house(rect(0, 0, 12, 8))], flatHeightmap(GROUND)).children[0] as BuildingMesh;
    expect(one.userData.facetCount).toBe(5);
    expect(one.geometry.getAttribute('position').count).toBe(10 * 3);
  });

  it('collectFacets trouve les facettes des façades : mur percé de ses fenêtres, creux « ouverture », catégorie du bâtiment', () => {
    const building = house(rect(-6, -4, 6, 4), { height: 6 });
    const group = buildBuildings([building], flatHeightmap(GROUND), { detail: 'detaille', streets: [[{ x: -30, y: -10 }, { x: 30, y: -10 }]] });
    // Vue du sud, un peu de biais et de haut.
    const frame = testFrame({ position: { x: 10, y: 112, z: 60 }, target: { x: 0, y: 103, z: 0 }, fovDeg: 40, far: 2000 });
    const { facets, stats } = collectFacetsWithStats(testCity(group.children[0] as BuildingMesh), frame);
    expect(stats.fallbackGroups).toBe(0);
    expect(facets.every((f) => f.category === 'maison' && f.buildingId === building.id)).toBe(true);
    const openings = facets.filter((f) => f.part === 'ouverture');
    expect(openings.length).toBeGreaterThan(0);
    // Le mur sud (normale vers le sud = +z de la scène) a une porte en encoche et des fenêtres en trous.
    const plan = planOf(building, { streets: [[{ x: -30, y: -10 }, { x: 30, y: -10 }]] });
    const southOpenings = plan.rings[0]![0]!.walls[0]!.openings;
    const windows = southOpenings.filter((o) => o.kind === 'fenetre').length;
    expect(southOpenings.some((o) => o.kind === 'porte')).toBe(true);
    const southWall = facets.filter((f) => f.part === undefined && f.normal.z > 0.999 && f.holes.length > 0);
    expect(southWall).toHaveLength(1);
    expect(southWall[0]!.polygon3d.holes).toHaveLength(windows);
    // Les fonds des ouvertures du mur sud : un par ouverture, un polygone à 4 côtés.
    const backs = openings.filter((f) => f.normal.z > 0.999 && f.polygon3d.outer.every((p) => p.z > 3.7 && p.z < 3.9));
    expect(backs).toHaveLength(southOpenings.length);
    for (const f of backs) expect(f.polygon3d.outer).toHaveLength(4);
  });
});

describe('façades : facadeWall seul', () => {
  it('un mur nu entre deux murs à bandes suit leurs ressauts (contour à ressauts, un seul plan)', () => {
    const left = house(rect(0, 0, 10, 8), { id: 'G' });
    const right = house(rect(10, 0, 20, 8), { id: 'D' });
    const plan = planOf(left, { buildings: [left, right] });
    const ring = plan.rings[0]![0]!;
    expect(ring.walls[1]!.kind).toBe('mitoyen');
    const facets = facadeWall({ plan, ring, index: 1 });
    // Un mur mitoyen : une seule facette, plane, dans le plan x = 10, qui déborde au sud
    // et au nord de la saillie des bandes de ses voisins.
    expect(facets).toHaveLength(1);
    const xs = facets[0]!.triangles.map((p) => p.x);
    for (const x of xs) expect(x).toBeCloseTo(10, 9);
    const ys = facets[0]!.triangles.map((p) => p.y);
    expect(Math.min(...ys)).toBeCloseTo(-FACADE_SETTINGS.cornice.depthM, 9);
    expect(Math.max(...ys)).toBeCloseTo(8 + FACADE_SETTINGS.cornice.depthM, 9);
  });

  it('chaque polygone d’emprise et chaque cour a son plan d’anneaux', () => {
    const polygon: FootprintPolygon = { outer: rect(0, 0, 30, 20), holes: [rect(10, 6, 20, 14, true)] };
    const building = makeBuilding([polygon], { id: 'BATIMENT_COUR', category: 'immeuble', height: 12 });
    const plan = planOf(building, {}, 'immeuble');
    expect(plan.rings).toHaveLength(1);
    expect(plan.rings[0]!).toHaveLength(2);
    // Fenêtres sur la cour, pas de porte sur la cour.
    const court = plan.rings[0]![1]!;
    expect(court.walls.some((w) => w.openings.some((o) => o.kind === 'fenetre'))).toBe(true);
    expect(court.walls.some((w) => w.openings.some((o) => o.kind === 'porte'))).toBe(false);
  });
});

describe('façades : budget autour du point de vue', () => {
  it('au-delà de `maxDistanceM` du point de vue, murs extrudés (toit détaillé gardé)', () => {
    const near = house(rect(0, 0, 12, 8), { id: 'BATIMENT_PRES' });
    const far = house(rect(FACADE_SETTINGS.maxDistanceM + 50, 0, FACADE_SETTINGS.maxDistanceM + 62, 8), { id: 'BATIMENT_LOIN' });
    const group = buildBuildings([near, far], flatHeightmap(GROUND), { detail: 'detaille', facadeFocus: { x: 0, y: 0 } });
    const stats = (group.userData as BuildingsGroupUserData).stats;
    expect(stats.facades!.buildings).toBe(1);
    expect(stats.facades!.beyondDistance).toBe(1);
    const mesh = group.children[0] as BuildingMesh;
    const facets = meshFacets(mesh);
    expect(facets.some((f) => f.building === 0 && f.part === 1)).toBe(true);
    expect(facets.some((f) => f.building === 1 && f.part === 1)).toBe(false);
    // Le bâtiment lointain : 4 murs extrudés et son toit détaillé (deux pans, deux pignons).
    const plain = buildBuildings([far], flatHeightmap(GROUND), { detail: 'detaille', facades: false }).children[0] as BuildingMesh;
    expect(facets.filter((f) => f.building === 1)).toHaveLength(plain.userData.facetCount);
    // Sans point de vue : façades partout.
    const all = buildBuildings([near, far], flatHeightmap(GROUND), { detail: 'detaille' });
    expect((all.userData as BuildingsGroupUserData).stats.facades!.buildings).toBe(2);
  });
});
