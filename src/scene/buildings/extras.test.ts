import { describe, expect, it } from 'vitest';
import { buildingsFromFeatures, type Building } from '../../data/buildings';
import { RESPONSE_ALBI_CENTRE, ZONE_ALBI_CENTRE } from '../../data/buildings/batiment.fixtures';
import { createLocalFrame, localBounds } from '../../geo/localFrame';
import type { LocalBBox, LocalPoint } from '../../geo/types';
import { collectFacetsWithStats } from '../export/collectFacets';
import { testCity, testFrame } from '../export/export.fixtures';
import { buildBuildings, FACET_INDEX_ATTRIBUTE, type BuildingMesh, type BuildingsGroupUserData } from './buildBuildings';
import { flatHeightmap, makeBuilding, openEdgeCount, rect, syntheticCity } from './buildings.fixtures';
import { fieldHeight, pitchedField } from './detailedRoof';
import { createExtrasBuilder, emptyExtrasStats, EXTRAS_SETTINGS, type ExtrasResult } from './extras';
import { createFacadePlanner, wallFrame, type BuildingFacadePlan, type FacadeContext, type Opening } from './facadePlan';
import { planRoof } from './roofPlan';
import { FACET_PARTS, type BuildingSceneCategory, type FacetPart, type LocalPoint3 } from './types';

/** Sol du relief plat des tests (m) : sol 100, base 99. */
const GROUND = 100;

const code = (part: FacetPart): number => FACET_PARTS.indexOf(part);

/** Une facette du mesh, en repère local (`x` est, `y` nord, `z` altitude). */
interface MeshFacet {
  readonly building: number;
  readonly part: number;
  readonly points: LocalPoint3[];
}

function meshFacets(mesh: BuildingMesh): MeshFacet[] {
  const position = mesh.geometry.getAttribute('position');
  const facetIndex = mesh.geometry.getAttribute(FACET_INDEX_ATTRIBUTE);
  const buildingIndex = mesh.geometry.getAttribute('buildingIndex');
  const byFacet = new Map<number, MeshFacet>();
  for (let i = 0; i < position.count; i++) {
    const f = facetIndex.getX(i);
    let entry = byFacet.get(f);
    if (!entry) byFacet.set(f, (entry = { building: buildingIndex.getX(i), part: mesh.userData.facetParts?.[f] ?? 0, points: [] }));
    entry.points.push({ x: position.getX(i), y: -position.getZ(i), z: position.getY(i) });
  }
  return [...byFacet.values()];
}

/** Sommets des facettes d'une sous-partie, tous meshes confondus. */
function partPoints(group: ReturnType<typeof buildBuildings>, part: FacetPart, building?: number): LocalPoint3[] {
  return (group.children as BuildingMesh[]).flatMap((mesh) =>
    meshFacets(mesh)
      .filter((f) => f.part === code(part) && (building === undefined || f.building === building))
      .flatMap((f) => f.points),
  );
}

/** Plan des façades et petits volumes d'un bâtiment seul posé sur le relief plat (comme `buildBuildings`). */
function extrasOf(
  building: Building,
  category: BuildingSceneCategory,
  context: Partial<FacadeContext> = {},
): { facade: BuildingFacadePlan | null; result: ExtrasResult | null; stats: ReturnType<typeof emptyExtrasStats> } {
  const ctx: FacadeContext = { buildings: [building], ...context };
  const input = { building, category, polygons: building.footprint, ground: GROUND, base: GROUND - 1, eave: GROUND + building.height };
  const facade = createFacadePlanner(ctx)(input);
  const stats = emptyExtrasStats();
  const result = createExtrasBuilder(ctx, stats).build({ ...input, facade });
  return { facade, result, stats };
}

/** Premier identifiant (parmi 400) pour lequel `accept` est vrai : les tirages au hasard sont stables par identifiant. */
function findId(accept: (id: string) => boolean): string {
  for (let i = 0; i < 400; i++) {
    const id = `BATIMENT${String(i).padStart(16, '0')}`;
    if (accept(id)) return id;
  }
  throw new Error('aucun identifiant ne convient');
}

/** Rue d'est en ouest au sud du bâtiment (`y = −10`). */
const SOUTH_STREET: readonly (readonly LocalPoint[])[] = [
  [
    { x: -50, y: -10 },
    { x: 80, y: -10 },
  ],
];

const roofData = (roofMin: number, roofMax: number): Building['altitudes'] => ({ groundMin: null, groundMax: null, roofMin, roofMax });

describe('petits volumes : cheminées', () => {
  it('une cheminée traverse le pan sans vide (base sous le toit à chaque coin) et dépasse du faîtage', () => {
    const id = findId((candidate) => (extrasOf(makeBuilding([{ outer: rect(0, 0, 14, 9), holes: [] }], { id: candidate, height: 6 }), 'maison').stats.chimneys ?? 0) > 0);
    const building = makeBuilding([{ outer: rect(0, 0, 14, 9), holes: [] }], { id, height: 6 });
    const group = buildBuildings([building], flatHeightmap(GROUND), { detail: 'detaille' });
    const stats = (group.userData as BuildingsGroupUserData).stats.extras!;
    expect(stats.chimneys).toBeGreaterThan(0);
    const field = pitchedField(planRoof(building, building.footprint[0]!))!;
    const eave = GROUND + building.height;
    const ridge = eave + Math.max(...rect(0, 0, 14, 9).map((p) => fieldHeight(field, p)), fieldHeight(field, { x: 7, y: 4.5 }));
    const points = partPoints(group, 'cheminee');
    const bottom = Math.min(...points.map((p) => p.z));
    const top = Math.max(...points.map((p) => p.z));
    // Chaque sommet du bas est sous le pan (base enfoncée) ; le haut dépasse du faîtage de 0,5 à 0,9 m.
    for (const p of points.filter((q) => Math.abs(q.z - bottom) < 1e-3)) expect(p.z).toBeLessThan(eave + fieldHeight(field, p) - 0.2);
    expect(top - ridge).toBeGreaterThanOrEqual(EXTRAS_SETTINGS.chimneys.aboveRidgeM[0] - 1e-3);
    expect(top - ridge).toBeLessThanOrEqual(EXTRAS_SETTINGS.chimneys.aboveRidgeM[1] + 1e-3);
    // Près du faîtage (y = 4,5), loin des murs.
    for (const p of points) {
      expect(Math.abs(p.y - 4.5)).toBeLessThan(EXTRAS_SETTINGS.chimneys.ridgeOffsetM[1] + 0.5);
      expect(p.x).toBeGreaterThan(EXTRAS_SETTINGS.chimneys.wallMarginM - 1e-6);
      expect(p.x).toBeLessThan(14 - EXTRAS_SETTINGS.chimneys.wallMarginM + 1e-6);
    }
    expect(openEdgeCount(group.children[0] as BuildingMesh, GROUND - 1)).toBe(0);
  });

  it('0 à 2 cheminées selon la surface ; pas sur un toit plat, un monument, un grand immeuble', () => {
    const counts = (outer: readonly LocalPoint[], overrides: Partial<Building>, category: BuildingSceneCategory): number[] =>
      Array.from({ length: 40 }, (_, i) => {
        const building = makeBuilding([{ outer, holes: [] }], { id: `BATIMENT_${i}`, height: 6, ...overrides });
        return extrasOf(building, category).stats.chimneys;
      });
    expect(Math.max(...counts(rect(0, 0, 6, 5), {}, 'maison'))).toBe(0); // 30 m²
    const small = counts(rect(0, 0, 12, 8), {}, 'maison'); // 96 m² : 0 ou 1
    expect(Math.max(...small)).toBe(1);
    expect(Math.min(...small)).toBe(0);
    const large = counts(rect(0, 0, 20, 10), {}, 'maison'); // 200 m² : 1 ou 2
    expect(Math.max(...large)).toBe(2);
    expect(Math.min(...large)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...counts(rect(0, 0, 20, 10), { altitudes: roofData(106, 106) }, 'maison'))).toBe(0); // toit plat mesuré
    expect(Math.max(...counts(rect(0, 0, 20, 10), { category: 'monument' }, 'monument'))).toBe(0);
    expect(Math.max(...counts(rect(0, 0, 20, 10), { category: 'immeuble', height: 25 }, 'immeuble'))).toBe(0);
  });
});

describe('petits volumes : lucarnes', () => {
  // Immeuble de 20 m × 10 m, toit à deux pans mesuré à 35° (faîtage 3,5 m au-dessus de la gouttière).
  const steep = (id: string): Building =>
    makeBuilding([{ outer: rect(0, 0, 20, 10), holes: [] }], { id, category: 'immeuble', height: 9, floors: 3, altitudes: roofData(140, 143.5) });

  it('lucarnes fermées, posées sur le pan (dessous enfoui, faîtage de la lucarne sous celui du toit), fenêtre en creux', () => {
    const id = findId((candidate) => extrasOf(steep(candidate), 'immeuble').stats.dormers > 0);
    const building = steep(id);
    const group = buildBuildings([building], flatHeightmap(GROUND), { detail: 'detaille' });
    const mesh = group.children[0] as BuildingMesh;
    expect(openEdgeCount(mesh, GROUND - 1)).toBe(0);
    const stats = (group.userData as BuildingsGroupUserData).stats.extras!;
    expect(stats.dormers).toBeGreaterThan(0);
    const field = pitchedField(planRoof(building, building.footprint[0]!))!;
    const eave = GROUND + building.height;
    const points = partPoints(group, 'lucarne');
    const bottom = Math.min(...points.map((p) => p.z));
    // Le dessous de chaque lucarne est sous le pan ; rien ne dépasse le faîtage ; tout reste dans l'emprise, loin des murs.
    for (const p of points) {
      if (Math.abs(p.z - bottom) < 1e-3) expect(p.z).toBeLessThan(eave + fieldHeight(field, p) - 0.1);
      expect(p.z).toBeLessThan(eave + 3.5);
      expect(p.x).toBeGreaterThan(0.2);
      expect(p.x).toBeLessThan(19.8);
      expect(p.y).toBeGreaterThan(0.2);
      expect(p.y).toBeLessThan(9.8);
    }
    // Une partie de chaque lucarne sort du pan : la face avant (verticale) monte au-dessus du toit.
    expect(points.some((p) => p.z > eave + fieldHeight(field, p) + 0.5)).toBe(true);
    // Fenêtre de la lucarne : un creux « ouverture » au-dessus de la gouttière.
    const roofOpenings = meshFacets(mesh).filter((f) => f.part === code('ouverture') && Math.min(...f.points.map((p) => p.z)) > eave);
    expect(roofOpenings.length).toBe(5 * stats.dormers);
  });

  it('dans l’axe des fenêtres de la façade en dessous', () => {
    const id = findId((candidate) => extrasOf(steep(candidate), 'immeuble').stats.dormers > 0);
    const building = steep(id);
    const { facade, result } = extrasOf(building, 'immeuble');
    // Axes des fenêtres des murs sud (y = 0) et nord (y = 10), le long de x.
    const axes = new Set<string>();
    facade!.rings[0]![0]!.walls.forEach((wall, i) => {
      const a = facade!.rings[0]![0]!.points[i]!;
      const b = facade!.rings[0]![0]!.points[(i + 1) % 4]!;
      const f = wallFrame(a, b);
      for (const o of wall.openings) if (o.kind === 'fenetre') axes.add((a.x + f.ux * ((o.t0 + o.t1) / 2)).toFixed(4));
    });
    // Centres des fonds des fenêtres des lucarnes.
    const backs = result!.facets.filter((f) => f.part === 'ouverture');
    expect(backs.length).toBeGreaterThan(0);
    const centres = new Set(
      backs.map((f) => (f.triangles.reduce((s, p) => s + p.x, 0) / f.triangles.length).toFixed(4)).filter((_, k) => k % 5 === 0),
    );
    for (const c of centres) expect(axes.has(c)).toBe(true);
  });

  it('pas de lucarne sur un toit bas (pente par défaut d’une maison étroite) ni sur un toit plat', () => {
    for (let i = 0; i < 30; i++) {
      const low = makeBuilding([{ outer: rect(0, 0, 14, 8), holes: [] }], { id: `BATIMENT_${i}`, height: 6 });
      expect(extrasOf(low, 'maison').stats.dormers).toBe(0);
      const flat = makeBuilding([{ outer: rect(0, 0, 20, 10), holes: [] }], { id: `BATIMENT_${i}`, height: 9, altitudes: roofData(109, 109) });
      expect(extrasOf(flat, 'immeuble').stats.dormers).toBe(0);
    }
  });
});

describe('petits volumes : balcons', () => {
  const immeuble = (id: string, outer: readonly LocalPoint[] = rect(0, 0, 20, 12)): Building =>
    makeBuilding([{ outer, holes: [] }], { id, category: 'immeuble', height: 15, floors: 5 });
  const withBalconies = findId((id) => extrasOf(immeuble(id), 'immeuble', { streets: SOUTH_STREET }).stats.balconies > 0);

  it('seulement sur les immeubles, côté rue, jamais sur le mur mitoyen ; saillie de 0,8 à 1,2 m ; dalle et garde-corps fermés', () => {
    const building = immeuble(withBalconies);
    // Voisin collé à l'est (mur mitoyen x = 20).
    const neighbor = immeuble('BATIMENT_VOISIN', rect(20, 0, 30, 12));
    const group = buildBuildings([building, neighbor], flatHeightmap(GROUND), { detail: 'detaille', streets: SOUTH_STREET });
    const points = partPoints(group, 'balcon', 0);
    expect(points.length).toBeGreaterThan(0);
    for (const p of points) {
      // Devant le mur sud (côté rue), dans sa longueur.
      expect(p.y).toBeLessThanOrEqual(1e-4);
      expect(p.y).toBeGreaterThanOrEqual(-EXTRAS_SETTINGS.balconies.depthM[1] - 1e-4);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(20);
    }
    expect(-Math.min(...points.map((p) => p.y))).toBeGreaterThanOrEqual(EXTRAS_SETTINGS.balconies.depthM[0] - 1e-4);
    for (const mesh of group.children as BuildingMesh[]) expect(openEdgeCount(mesh, GROUND - 1)).toBe(0);

    // Sans rues connues : tous les murs de façade peuvent en avoir, jamais le mur mitoyen.
    const noStreets = buildBuildings([building, neighbor], flatHeightmap(GROUND), { detail: 'detaille' });
    for (const p of partPoints(noStreets, 'balcon', 0)) expect(p.x).toBeLessThanOrEqual(20 - 1e-6);

    // Une maison de même emprise et un bâtiment « autre » : jamais.
    for (let i = 0; i < 40; i++) {
      const house = makeBuilding([{ outer: rect(0, 0, 20, 12), holes: [] }], { id: `BATIMENT_${i}`, height: 9, floors: 3 });
      expect(extrasOf(house, 'maison', { streets: SOUTH_STREET }).stats.balconies).toBe(0);
    }
  });

  it('les fenêtres derrière un balcon deviennent des portes-fenêtres ; aucun chevauchement entre ouvertures', () => {
    const { result, stats } = extrasOf(immeuble(withBalconies), 'immeuble', { streets: SOUTH_STREET });
    expect(stats.balconies).toBeGreaterThan(0);
    const south = result!.facade!.rings[0]![0]!.walls[0]!.openings;
    const tall = south.filter((o) => o.kind === 'fenetre' && o.z1 - o.z0 > 2);
    expect(tall.length).toBeGreaterThan(0);
    expectNoOverlap(south);
  });

  it('pas de balcon au contact d’un autre bâtiment ni hors de la zone', () => {
    const building = immeuble(withBalconies);
    // Un bâtiment à 0,8 m devant le mur sud : la place manque.
    const front = makeBuilding([{ outer: rect(-5, -10, 25, -0.8), holes: [] }], { id: 'BATIMENT_DEVANT', height: 4 });
    const crowded = extrasOf(building, 'immeuble', { buildings: [building, front], streets: SOUTH_STREET });
    expect(crowded.stats.balconies).toBe(0);
    // La zone s'arrête au mur sud.
    const zone: LocalBBox = { minX: -100, minY: -0.5, maxX: 100, maxY: 100 };
    expect(extrasOf(building, 'immeuble', { streets: SOUTH_STREET, zone }).stats.balconies).toBe(0);
  });
});

describe('petits volumes : devantures', () => {
  const shop = (usage1: string | null, usage2: string | null): Building =>
    makeBuilding([{ outer: rect(0, 0, 16, 10), holes: [] }], { id: 'BATIMENT0000000000000500', category: 'immeuble', height: 12, floors: 4, usage1, usage2 });

  it('seulement sur un usage commercial (ou mixte) : vitrines à la place des fenêtres du rez-de-chaussée, bandeau d’enseigne en saillie', () => {
    for (const [usage1, usage2, expected] of [
      ['Résidentiel', null, false],
      [null, null, false],
      ['Commercial et services', null, true],
      ['Résidentiel', 'Commercial et services', true],
    ] as const) {
      const building = shop(usage1, usage2);
      const { facade, result, stats } = extrasOf(building, 'immeuble', { streets: SOUTH_STREET });
      expect(stats.shopfronts > 0).toBe(expected);
      const group = buildBuildings([building], flatHeightmap(GROUND), { detail: 'detaille', streets: SOUTH_STREET });
      expect(partPoints(group, 'devanture').length > 0).toBe(expected);
      if (!expected) continue;
      // Mur sud (côté rue) : plus aucune fenêtre au rez-de-chaussée, des vitrines plus larges que les fenêtres.
      const groundTop = GROUND + building.height / facade!.floors;
      const before = facade!.rings[0]![0]!.walls[0]!.openings;
      const after = result!.facade!.rings[0]![0]!.walls[0]!.openings;
      const windowWidth = Math.max(...before.filter((o) => o.kind === 'fenetre').map((o) => o.t1 - o.t0));
      expect(after.some((o) => o.kind === 'fenetre' && o.z0 < groundTop)).toBe(false);
      const vitrines = after.filter((o) => o.kind === 'vitrine');
      expect(vitrines.length).toBeGreaterThan(0);
      for (const v of vitrines) expect(v.t1 - v.t0).toBeGreaterThan(windowWidth);
      expect(after.some((o) => o.kind === 'porte')).toBe(true);
      expectNoOverlap(after);
      // Mur nord (sans rue) : fenêtres inchangées.
      expect(result!.facade!.rings[0]![0]!.walls[2]!.openings).toEqual(facade!.rings[0]![0]!.walls[2]!.openings);
      // Bandeau : en légère saillie devant le mur sud, au-dessus des vitrines, sous les fenêtres du premier étage.
      const sign = partPoints(group, 'devanture');
      expect(Math.min(...sign.map((p) => p.y))).toBeCloseTo(-EXTRAS_SETTINGS.shopfronts.sign.depthM, 4);
      expect(Math.max(...sign.map((p) => p.y))).toBeCloseTo(0, 4);
      expect(Math.min(...sign.map((p) => p.z))).toBeGreaterThan(Math.max(...vitrines.map((v) => v.z1)));
      const firstFloor = after.filter((o) => o.kind === 'fenetre' && o.z0 >= groundTop);
      expect(Math.max(...sign.map((p) => p.z))).toBeLessThan(Math.min(...firstFloor.map((o) => o.z0)));
      for (const mesh of group.children as BuildingMesh[]) expect(openEdgeCount(mesh, GROUND - 1)).toBe(0);
    }
  });
});

describe('petits volumes : volumes, stabilité, mode Simple, export', () => {
  it('volumes fermés, facettes planes : données d’Albi (avec une rue) et ville synthétique, découpe comprise', { timeout: 60_000 }, () => {
    const frame = createLocalFrame(ZONE_ALBI_CENTRE);
    const albi = buildingsFromFeatures(RESPONSE_ALBI_CENTRE.features, frame).buildings;
    const cases = [
      { buildings: syntheticCity(400, 800, 3), zone: { minX: -310, minY: -330, maxX: 290, maxY: 270 }, streets: null },
      { buildings: albi, zone: localBounds(frame), streets: [[{ x: -400, y: 0 }, { x: 400, y: 0 }], [{ x: 0, y: -400 }, { x: 0, y: 400 }]] },
    ];
    for (const { buildings, zone, streets } of cases) {
      const group = buildBuildings(buildings, flatHeightmap(GROUND), { detail: 'detaille', zoneBounds: zone, streets });
      const stats = (group.userData as BuildingsGroupUserData).stats.extras!;
      expect(stats.chimneys + stats.balconies).toBeGreaterThan(0);
      for (const mesh of group.children as BuildingMesh[]) {
        expect(openEdgeCount(mesh, GROUND - 1)).toBe(0);
        const extras = meshFacets(mesh).filter((m) => m.part >= code('cheminee'));
        // Aucun petit volume hors de la zone.
        for (const p of extras.flatMap((f) => f.points)) {
          expect(p.x).toBeGreaterThanOrEqual(zone.minX - 1e-3);
          expect(p.x).toBeLessThanOrEqual(zone.maxX + 1e-3);
          expect(p.y).toBeGreaterThanOrEqual(zone.minY - 1e-3);
          expect(p.y).toBeLessThanOrEqual(zone.maxY + 1e-3);
        }
        let worst = 0;
        for (const f of extras) {
          // Normale moyenne (somme des produits vectoriels, pondérée par l'aire) : un petit triangle seul est imprécis en Float32.
          const n = { x: 0, y: 0, z: 0 };
          for (let i = 0; i < f.points.length; i += 3) {
            const [a, b, c] = [f.points[i]!, f.points[i + 1]!, f.points[i + 2]!];
            const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
            const v = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
            n.x += u.y * v.z - u.z * v.y;
            n.y += u.z * v.x - u.x * v.z;
            n.z += u.x * v.y - u.y * v.x;
          }
          const l = Math.hypot(n.x, n.y, n.z);
          const o = f.points[0]!;
          for (const p of f.points) worst = Math.max(worst, Math.abs((n.x * (p.x - o.x) + n.y * (p.y - o.y) + n.z * (p.z - o.z)) / l));
        }
        expect(worst).toBeLessThan(2e-3);
      }
    }
  });

  it('même bâtiment → mêmes petits volumes, d’une construction à l’autre et quels que soient les bâtiments éloignés', () => {
    const building = makeBuilding([{ outer: rect(0, 0, 20, 12), holes: [] }], {
      id: 'BATIMENT0000000000000777',
      category: 'immeuble',
      height: 12,
      floors: 4,
      usage1: 'Commercial et services',
      altitudes: roofData(112, 114.5),
    });
    const other = makeBuilding([{ outer: rect(300, 300, 310, 308), holes: [] }], { id: 'BATIMENT0000000000000001' });
    const build = (buildings: Building[]): BuildingMesh => {
      const group = buildBuildings(buildings, flatHeightmap(GROUND), { detail: 'detaille', streets: SOUTH_STREET });
      return group.children.find((c) => (c as BuildingMesh).userData.category === 'immeuble') as BuildingMesh;
    };
    const a = build([building]);
    const b = build([building]);
    expect(Array.from(a.geometry.getAttribute('position').array)).toEqual(Array.from(b.geometry.getAttribute('position').array));
    expect(Array.from(a.userData.facetParts!)).toEqual(Array.from(b.userData.facetParts!));
    const withOther = build([other, building]);
    expect(Array.from(withOther.geometry.getAttribute('position').array)).toEqual(Array.from(a.geometry.getAttribute('position').array));
  });

  it('mode Simple inchangé : ni petits volumes ni comptes, mêmes triangles quelle que soit l’option `extras`', () => {
    const frame = createLocalFrame(ZONE_ALBI_CENTRE);
    const albi = buildingsFromFeatures(RESPONSE_ALBI_CENTRE.features, frame).buildings;
    const simple = buildBuildings(albi, flatHeightmap(GROUND));
    const forced = buildBuildings(albi, flatHeightmap(GROUND), { detail: 'simple', extras: true, streets: SOUTH_STREET });
    expect((simple.userData as BuildingsGroupUserData).stats.extras).toBeNull();
    expect((forced.userData as BuildingsGroupUserData).stats.extras).toBeNull();
    simple.children.forEach((child, i) => {
      const mesh = child as BuildingMesh;
      expect(Array.from(mesh.geometry.getAttribute('position').array)).toEqual(
        Array.from((forced.children[i] as BuildingMesh).geometry.getAttribute('position').array),
      );
      expect(mesh.userData.facetParts).toBeUndefined();
    });
    // En Détaillé, `extras: false` (ou `facades: false`) : aucun petit volume.
    const none = buildBuildings(albi, flatHeightmap(GROUND), { detail: 'detaille', extras: false });
    expect((none.userData as BuildingsGroupUserData).stats.extras).toBeNull();
    for (const mesh of none.children as BuildingMesh[]) expect(meshFacets(mesh).some((f) => f.part >= code('cheminee'))).toBe(false);
  });

  it('au-delà de `maxDistanceM` du point de vue : pas de petits volumes', () => {
    const far = makeBuilding([{ outer: rect(EXTRAS_SETTINGS.maxDistanceM + 50, 0, EXTRAS_SETTINGS.maxDistanceM + 70, 10), holes: [] }], { height: 6 });
    const group = buildBuildings([far], flatHeightmap(GROUND), { detail: 'detaille', facadeFocus: { x: 0, y: 0 } });
    expect((group.userData as BuildingsGroupUserData).stats.extras!.beyondDistance).toBe(1);
    expect(partPoints(group, 'cheminee')).toHaveLength(0);
  });

  it('collectFacets trouve les facettes des petits volumes, avec leur sous-partie et la catégorie du bâtiment', () => {
    const id = findId((candidate) => {
      const { stats } = extrasOf(
        makeBuilding([{ outer: rect(-10, -6, 10, 6), holes: [] }], { id: candidate, category: 'immeuble', height: 12, floors: 4, usage1: 'Résidentiel', usage2: 'Commercial et services' }),
        'immeuble',
        { streets: [[{ x: -50, y: -16 }, { x: 50, y: -16 }]] },
      );
      return stats.balconies > 0 && stats.chimneys > 0 && stats.shopfronts > 0;
    });
    const building = makeBuilding([{ outer: rect(-10, -6, 10, 6), holes: [] }], {
      id,
      category: 'immeuble',
      height: 12,
      floors: 4,
      usage1: 'Résidentiel',
      usage2: 'Commercial et services',
    });
    const group = buildBuildings([building], flatHeightmap(GROUND), { detail: 'detaille', streets: [[{ x: -50, y: -16 }, { x: 50, y: -16 }]] });
    // Vue du sud, de biais et de haut (scène : z vers le sud).
    const frame = testFrame({ position: { x: 15, y: 125, z: 45 }, target: { x: 0, y: 106, z: 0 }, fovDeg: 45, far: 2000 });
    const { facets, stats } = collectFacetsWithStats(testCity(group.children[0] as BuildingMesh), frame);
    expect(stats.fallbackGroups).toBe(0);
    expect(facets.every((f) => f.category === 'immeuble' && f.buildingId === id)).toBe(true);
    for (const part of ['cheminee', 'balcon', 'devanture', 'ouverture'] as const) expect(facets.some((f) => f.part === part)).toBe(true);
    // Un bandeau d'enseigne vu de face : un rectangle.
    const signFronts = facets.filter((f) => f.part === 'devanture' && f.normal.z > 0.999);
    expect(signFronts.length).toBeGreaterThan(0);
    for (const f of signFronts) expect(f.polygon3d.outer).toHaveLength(4);
  });
});

/** Aucune paire d'ouvertures d'un mur ne se chevauche (rectangles `t × z`). */
function expectNoOverlap(openings: readonly Opening[]): void {
  for (let i = 0; i < openings.length; i++) {
    for (let j = i + 1; j < openings.length; j++) {
      const a = openings[i]!;
      const b = openings[j]!;
      const overlap = a.t0 < b.t1 && b.t0 < a.t1 && a.z0 < b.z1 && b.z0 < a.z1;
      expect(overlap).toBe(false);
    }
  }
}
