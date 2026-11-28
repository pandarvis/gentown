import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { buildingsFromFeatures, type Building, type FootprintPolygon } from '../../data/buildings';
import { RESPONSE_ALBI_CENTRE, ZONE_ALBI_CENTRE } from '../../data/buildings/batiment.fixtures';
import { createLocalFrame, localBounds } from '../../geo/localFrame';
import type { LocalPoint } from '../../geo/types';
import { collectFacets } from '../export/collectFacets';
import { testCity, testFrame } from '../export/export.fixtures';
import { buildBuildings, FACET_INDEX_ATTRIBUTE, type BuildingMesh, type BuildingsGroupUserData } from './buildBuildings';
import { flatHeightmap, makeBuilding, openEdgeCount, rect, syntheticCity } from './buildings.fixtures';
import { detailBuilders } from './detail';
import { createDetailedRoof, detailedRoof, emptyRoofStats, MIN_TRIANGLE_AREA_M2 } from './detailedRoof';
import { minAreaRect } from './orientedRect';
import { flatRoof } from './roof';
import { planRoof, ROOF_SETTINGS } from './roofPlan';
import { buildingRandom } from './seed';
import type { Facet, LocalPoint3, RoofInput } from './types';

const DEG = Math.PI / 180;

/** Rectangle tourné de `angle` (radians) autour de son centre, sens trigonométrique. */
function rotatedRect(cx: number, cy: number, length: number, width: number, angle: number): LocalPoint[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [
    [-length / 2, -width / 2],
    [length / 2, -width / 2],
    [length / 2, width / 2],
    [-length / 2, width / 2],
  ].map(([x, y]) => ({ x: cx + x! * c - y! * s, y: cy + x! * s + y! * c }));
}

function house(outer: LocalPoint[], overrides: Partial<Building> = {}): Building {
  return makeBuilding([{ outer, holes: [] }], { id: 'BATIMENT0000000000000042', height: 6, ...overrides });
}

/** Altitudes IGN d'un toit : gouttière `roofMin`, faîtage `roofMax`. */
function roofData(roofMin: number, roofMax: number): Building['altitudes'] {
  return { groundMin: null, groundMax: null, roofMin, roofMax };
}

function roofInput(building: Building, eave = 106, polygons: readonly FootprintPolygon[] = building.footprint): RoofInput {
  return { building, polygons, eaveAltitude: eave, baseAltitude: 99 };
}

/** Normale unitaire d'une facette (somme des produits vectoriels de ses triangles). */
function normalOf(facet: Facet): Vector3 {
  const n = new Vector3();
  const t = facet.triangles;
  for (let i = 0; i < t.length; i += 3) {
    const a = new Vector3(t[i]!.x, t[i]!.y, t[i]!.z);
    const b = new Vector3(t[i + 1]!.x, t[i + 1]!.y, t[i + 1]!.z);
    const c = new Vector3(t[i + 2]!.x, t[i + 2]!.y, t[i + 2]!.z);
    n.add(b.sub(a).cross(c.sub(a)));
  }
  return n.normalize();
}

const isPan = (f: Facet): boolean => {
  const n = normalOf(f);
  return n.z > 0.05 && n.z < 0.999;
};
const isVertical = (f: Facet): boolean => Math.abs(normalOf(f).z) < 1e-9;
const points = (facets: readonly Facet[]): LocalPoint3[] => facets.flatMap((f) => [...f.triangles]);
const maxZ = (facets: readonly Facet[]): number => Math.max(...points(facets).map((p) => p.z));

/** Écart maximal des sommets d'une facette à son plan (m). */
function planarity(facet: Facet): number {
  const n = normalOf(facet);
  const p0 = facet.triangles[0]!;
  return Math.max(...facet.triangles.map((p) => Math.abs(n.x * (p.x - p0.x) + n.y * (p.y - p0.y) + n.z * (p.z - p0.z))));
}

function triangleArea(a: LocalPoint3, b: LocalPoint3, c: LocalPoint3): number {
  const u = new Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
  const v = new Vector3(c.x - a.x, c.y - a.y, c.z - a.z);
  return u.cross(v).length() / 2;
}

/** Aucune facette vide, aucun triangle plat, chaque facette plane. */
function expectCleanFacets(facets: readonly Facet[]): void {
  for (const facet of facets) {
    expect(facet.triangles.length).toBeGreaterThan(0);
    expect(facet.triangles.length % 3).toBe(0);
    for (let i = 0; i < facet.triangles.length; i += 3) {
      expect(triangleArea(facet.triangles[i]!, facet.triangles[i + 1]!, facet.triangles[i + 2]!)).toBeGreaterThanOrEqual(MIN_TRIANGLE_AREA_M2);
    }
    expect(planarity(facet)).toBeLessThan(1e-6);
  }
}

const openEdges = openEdgeCount;

describe('toits du mode Détaillé : deux pans', () => {
  // Maison de 20 m × 8 m, grand axe à 30° de l'est, toit BD TOPO de 2,2 m (gouttière → faîtage).
  const outer = rotatedRect(5, -3, 20, 8, 30 * DEG);
  const building = house(outer, { altitudes: roofData(140, 142.2) });

  it('choisit deux pans, faîtage sur le grand axe, hauteur et pente de la BD TOPO', () => {
    const plan = planRoof(building, building.footprint[0]!);
    expect(plan).toMatchObject({ kind: 'deux-pans', reason: 'donnee' });
    expect(plan.rise).toBeCloseTo(2.2, 9);
    expect(plan.pitchDeg).toBeCloseTo(Math.atan(2.2 / 4) / DEG, 9);
    expect(Math.abs(plan.rect!.axis.x * Math.cos(30 * DEG) + plan.rect!.axis.y * Math.sin(30 * DEG))).toBeCloseTo(1, 9);
  });

  it('deux pans et deux pignons triangulaires ; faîtage au centre, à la gouttière + 2,2 m', () => {
    const facets = detailedRoof(roofInput(building));
    expectCleanFacets(facets);
    const pans = facets.filter(isPan);
    const gables = facets.filter(isVertical);
    expect(pans).toHaveLength(2);
    expect(gables).toHaveLength(2);
    expect(facets).toHaveLength(4);
    expect(maxZ(facets)).toBeCloseTo(106 + 2.2, 9);
    // Le faîtage : les sommets les plus hauts sont sur l'axe central, aux deux pignons.
    const ridge = points(facets).filter((p) => p.z > 106 + 2.2 - 1e-9);
    const axis = { x: Math.cos(30 * DEG), y: Math.sin(30 * DEG) };
    for (const p of ridge) expect(Math.abs(-(p.x - 5) * axis.y + (p.y + 3) * axis.x)).toBeLessThan(1e-9);
    const along = ridge.map((p) => (p.x - 5) * axis.x + (p.y + 3) * axis.y);
    expect(Math.min(...along)).toBeCloseTo(-10, 9);
    expect(Math.max(...along)).toBeCloseTo(10, 9);
    // Pentes : normales perpendiculaires au faîtage, inclinées de atan(2,2 / 4).
    for (const pan of pans) {
      const n = normalOf(pan);
      expect(n.x * axis.x + n.y * axis.y).toBeCloseTo(0, 9);
      expect(Math.acos(n.z) / DEG).toBeCloseTo(Math.atan(2.2 / 4) / DEG, 6);
    }
    // Pignons : triangles verticaux au-dessus des petits côtés, de 2,2 m de haut.
    for (const gable of gables) {
      expect(gable.triangles).toHaveLength(3);
      expect(Math.min(...gable.triangles.map((p) => p.z))).toBeCloseTo(106, 9);
      expect(Math.max(...gable.triangles.map((p) => p.z))).toBeCloseTo(108.2, 9);
    }
  });

  it('le contrôle des volumes fermés repère un toit qui manque ou un pignon oublié', () => {
    const noRoof = buildBuildings([building], flatHeightmap(100), { roof: () => [] });
    expect(openEdges(noRoof.children[0] as BuildingMesh, 99)).toBe(4); // le haut des 4 murs
    const noGable = buildBuildings([building], flatHeightmap(100), {
      roof: (input) => detailedRoof(input).filter((f) => !isVertical(f)),
    });
    expect(openEdges(noGable.children[0] as BuildingMesh, 99)).toBeGreaterThan(0);
  });

  it('volume fermé dans buildBuildings : murs jusqu’à la gouttière, pignons, pans jointifs', () => {
    const group = buildBuildings([building], flatHeightmap(100), { detail: 'detaille' });
    const mesh = group.children[0] as BuildingMesh;
    expect(openEdges(mesh, 99)).toBe(0);
    // 4 murs + 2 pans + 2 pignons (murs extrudés, sans façades).
    const plainWalls = buildBuildings([building], flatHeightmap(100), { detail: 'detaille', facades: false });
    expect(openEdges(plainWalls.children[0] as BuildingMesh, 99)).toBe(0);
    expect((plainWalls.children[0] as BuildingMesh).userData.facetCount).toBe(8);
    const stats = (group.userData as BuildingsGroupUserData).stats;
    expect(stats.detail).toBe('detaille');
    expect(stats.roofs!.byKind['deux-pans']).toBe(1);
    expect(stats.roofs!.byReason.donnee).toBe(1);
  });
});

describe('toits du mode Détaillé : croupe et toits plats', () => {
  it('croupe sur un carré : quatre pans triangulaires jusqu’à un sommet au centre, sans pignon', () => {
    const building = house(rect(0, 0, 10, 10) as LocalPoint[], { altitudes: roofData(150, 152) });
    expect(planRoof(building, building.footprint[0]!).kind).toBe('croupe');
    const facets = detailedRoof(roofInput(building));
    expectCleanFacets(facets);
    expect(facets).toHaveLength(4);
    expect(facets.every(isPan)).toBe(true);
    const top = points(facets).filter((p) => p.z > 108 - 1e-9);
    expect(top.length).toBeGreaterThan(0);
    for (const p of top) {
      expect(p.x).toBeCloseTo(5, 9);
      expect(p.y).toBeCloseTo(5, 9);
    }
    const group = buildBuildings([building], flatHeightmap(100), { detail: 'detaille' });
    expect(openEdges(group.children[0] as BuildingMesh, 99)).toBe(0);
  });

  it('croupe sur un rectangle peu allongé : faîtage court, quatre pans', () => {
    const building = house(rotatedRect(0, 0, 12, 10, 10 * DEG), { altitudes: roofData(150, 152) });
    const facets = detailedRoof(roofInput(building));
    expectCleanFacets(facets);
    expect(facets.filter(isPan)).toHaveLength(4);
    expect(facets.filter(isVertical)).toHaveLength(0);
    expect(maxZ(facets)).toBeCloseTo(108, 9);
  });

  it('toit plat quand altitude min du toit = altitude max (même pour une maison)', () => {
    const building = house(rotatedRect(0, 0, 20, 8, 0.3), { altitudes: roofData(140, 140) });
    expect(planRoof(building, building.footprint[0]!)).toMatchObject({ kind: 'plat', reason: 'donnee', rise: 0 });
    expect(detailedRoof(roofInput(building))).toEqual(flatRoof(roofInput(building)));
  });

  it('toit plat avec acrotère pour un grand bâtiment, un usage industriel ou commercial sans donnée', () => {
    const big = house(rect(0, 0, 60, 30) as LocalPoint[], { category: 'immeuble', height: 12 });
    const factory = house(rotatedRect(0, 0, 20, 10, 0), { category: 'immeuble', usage1: 'Industriel', height: 8 });
    const shop = house(rotatedRect(0, 0, 20, 10, 0), { category: 'immeuble', usage1: 'Commercial et services', height: 8 });
    expect(planRoof(big, big.footprint[0]!)).toMatchObject({ kind: 'acrotere', reason: 'grand' });
    expect(planRoof(factory, factory.footprint[0]!)).toMatchObject({ kind: 'acrotere', reason: 'usage' });
    expect(planRoof(shop, shop.footprint[0]!)).toMatchObject({ kind: 'acrotere', reason: 'usage' });
    // Un commerce dont la BD TOPO mesure un toit à pans garde ses pans.
    const oldShop = house(rotatedRect(0, 0, 20, 10, 0), { usage1: 'Commercial et services', altitudes: roofData(150, 152) });
    expect(planRoof(oldShop, oldShop.footprint[0]!).kind).toBe('deux-pans');

    const facets = detailedRoof(roofInput(big, 112));
    expectCleanFacets(facets);
    // Sommet du muret à la gouttière, 4 faces intérieures, toit creusé de 0,6 m.
    expect(facets).toHaveLength(1 + 4 + 1);
    expect(maxZ(facets)).toBeCloseTo(112, 9);
    expect(Math.min(...points(facets).map((p) => p.z))).toBeCloseTo(112 - ROOF_SETTINGS.parapetDepthM, 9);
    const group = buildBuildings([big], flatHeightmap(100), { detail: 'detaille' });
    expect(openEdges(group.children[0] as BuildingMesh, 99)).toBe(0);
  });

  it('emprise en L : deux ailes en croupe qui se rejoignent (noue), volume fermé', () => {
    const L: LocalPoint[] = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 8 },
      { x: 8, y: 8 },
      { x: 8, y: 20 },
      { x: 0, y: 20 },
    ];
    const building = house(L, { altitudes: roofData(150, 152) });
    const plan = planRoof(building, building.footprint[0]!);
    expect(plan).toMatchObject({ kind: 'compose', reason: 'donnee' });
    expect(plan.rise).toBeCloseTo(2, 9);
    // Les deux branches entières, coin compris : 20 m × 8 m chacune.
    expect(plan.wings).toHaveLength(2);
    for (const wing of plan.wings) {
      expect(wing.hip).toBe(true);
      expect(wing.rect.halfLength).toBeCloseTo(10, 9);
      expect(wing.rect.halfWidth).toBeCloseTo(4, 9);
    }
    const facets = detailedRoof(roofInput(building));
    expectCleanFacets(facets);
    // Chaque aile : 4 pans ; le pan sud de l’une et la croupe sud de l’autre sont dans un même
    // plan (une seule facette), de même à l’ouest ; les pans intérieurs se coupent en noue.
    expect(facets.filter(isVertical)).toHaveLength(0);
    expect(facets.filter(isPan)).toHaveLength(6); // pans extérieurs confondus deux à deux aux deux bouts
    expect(maxZ(facets)).toBeCloseTo(108, 9);
    const group = buildBuildings([building], flatHeightmap(100), { detail: 'detaille' });
    expect(openEdges(group.children[0] as BuildingMesh, 99)).toBe(0);
  });

  it('emprise en T : l’aile du pied traverse le corps, son faîtage bute sur le pan d’en face', () => {
    const T: LocalPoint[] = [
      { x: 0, y: 12 },
      { x: 9, y: 12 },
      { x: 9, y: 0 },
      { x: 17, y: 0 },
      { x: 17, y: 12 },
      { x: 26, y: 12 },
      { x: 26, y: 20 },
      { x: 0, y: 20 },
    ];
    const building = house(T, { id: 'BATIMENT0000000000000077' });
    const plan = planRoof(building, building.footprint[0]!);
    expect(plan).toMatchObject({ kind: 'compose', reason: 'defaut' });
    const lengths = plan.wings.map((w) => 2 * w.rect.halfLength).sort((a, b) => a - b);
    expect(lengths[0]).toBeCloseTo(20, 9); // le pied, allongé jusqu'au mur d'en face
    expect(lengths[1]).toBeCloseTo(26, 9);
    const facets = detailedRoof(roofInput(building));
    expectCleanFacets(facets);
    expect(facets.filter(isVertical)).toHaveLength(0);
    const group = buildBuildings([building], flatHeightmap(100), { detail: 'detaille' });
    expect(openEdges(group.children[0] as BuildingMesh, 99)).toBe(0);
  });

  it('emprise tourmentée (étoile) : repli en toit plat, acrotère pour un immeuble', () => {
    const star: LocalPoint[] = Array.from({ length: 10 }, (_, i) => {
      const r = i % 2 === 0 ? 15 : 6;
      const a = (i * Math.PI) / 5;
      return { x: r * Math.cos(a), y: r * Math.sin(a) };
    });
    expect(planRoof(house(star), house(star).footprint[0]!)).toMatchObject({ kind: 'plat', reason: 'forme' });
    const block = house(star, { category: 'immeuble', height: 12 });
    expect(planRoof(block, block.footprint[0]!)).toMatchObject({ kind: 'acrotere', reason: 'forme' });
  });

  it('cour intérieure : acrotère le long du contour et de la cour, volume fermé', () => {
    const block = makeBuilding([{ outer: rect(0, 0, 30, 30), holes: [rect(10, 10, 20, 20, true)] }], {
      category: 'immeuble',
      height: 15,
    });
    expect(planRoof(block, block.footprint[0]!).kind).toBe('acrotere');
    const facets = detailedRoof(roofInput(block, 115));
    expectCleanFacets(facets);
    expect(facets).toHaveLength(1 + 8 + 1);
    const group = buildBuildings([block], flatHeightmap(100), { detail: 'detaille' });
    expect(openEdges(group.children[0] as BuildingMesh, 99)).toBe(0);
  });
});

describe('toits du mode Détaillé : sans donnée, stabilité', () => {
  it('pente plausible par type, tirée de l’identifiant IGN, stable', () => {
    const outer = rotatedRect(0, 0, 16, 9, 1);
    const pitches = Array.from({ length: 200 }, (_, i) => {
      const plan = planRoof(house(outer, { id: `BATIMENT${String(i).padStart(16, '0')}` }), { outer, holes: [] });
      expect(plan).toMatchObject({ kind: 'deux-pans', reason: 'defaut' });
      expect(plan.rise).toBeCloseTo(4.5 * Math.tan(plan.pitchDeg * DEG), 9);
      return plan.pitchDeg;
    });
    const base = ROOF_SETTINGS.defaultPitchDeg.maison!;
    expect(Math.min(...pitches)).toBeGreaterThanOrEqual(base - ROOF_SETTINGS.pitchJitterDeg);
    expect(Math.max(...pitches)).toBeLessThanOrEqual(base + ROOF_SETTINGS.pitchJitterDeg);
    expect(new Set(pitches.map((p) => p.toFixed(3))).size).toBeGreaterThan(50);
    expect(buildingRandom('BATIMENT0000000339387174', 'pente-toit')).toBe(buildingRandom('BATIMENT0000000339387174', 'pente-toit'));
  });

  it('même entrée → même toit (facettes identiques, d’une construction à l’autre)', () => {
    const buildings = syntheticCity(300, 600, 7);
    // Toits seuls (la stabilité des façades est vérifiée dans facade.test.ts).
    const options = { detail: 'detaille' as const, facades: false, zoneBounds: { minX: -250, minY: -250, maxX: 250, maxY: 250 } };
    const a = buildBuildings(buildings, flatHeightmap(100), options);
    const b = buildBuildings(buildings, flatHeightmap(100), options);
    expect(a.children.length).toBe(b.children.length);
    a.children.forEach((mesh, i) => {
      const pa = (mesh as BuildingMesh).geometry.getAttribute('position').array;
      const pb = (b.children[i] as BuildingMesh).geometry.getAttribute('position').array;
      expect(Array.from(pa)).toEqual(Array.from(pb));
    });
    expect(detailedRoof(roofInput(buildings[1]!))).toEqual(detailedRoof(roofInput(buildings[1]!)));
  });

  it('une donnée de toit incohérente (pente > 45°) est remplacée par la pente par défaut', () => {
    const building = house(rotatedRect(0, 0, 16, 8, 0), { altitudes: roofData(150, 160) });
    expect(planRoof(building, building.footprint[0]!)).toMatchObject({ kind: 'deux-pans', reason: 'defaut' });
  });

  it('ville synthétique et données d’Albi : aucune facette dégénérée, volumes fermés, découpe comprise', () => {
    const frame = createLocalFrame(ZONE_ALBI_CENTRE);
    const albi = buildingsFromFeatures(RESPONSE_ALBI_CENTRE.features, frame).buildings;
    const cases: { buildings: readonly Building[]; zone: ReturnType<typeof localBounds> }[] = [
      { buildings: syntheticCity(400, 800, 3), zone: { minX: -310, minY: -330, maxX: 290, maxY: 270 } },
      { buildings: albi, zone: localBounds(frame) },
    ];
    for (const { buildings, zone } of cases) {
      const stats = emptyRoofStats();
      const roof = createDetailedRoof(stats);
      const facetsOf: Facet[][] = [];
      const group = buildBuildings(buildings, flatHeightmap(100), {
        zoneBounds: zone,
        roof: (input) => {
          const facets = roof(input);
          facetsOf.push([...facets]);
          return facets;
        },
      });
      for (const facets of facetsOf) expectCleanFacets(facets);
      for (const mesh of group.children as BuildingMesh[]) expect(openEdges(mesh, 99)).toBe(0);
      expect(stats.byKind['deux-pans'] + stats.byKind.croupe).toBeGreaterThan(0);
    }
  });
});

describe('toits du mode Détaillé : bord de la zone', () => {
  it('un bâtiment coupé garde le faîtage de son emprise entière ; le côté de coupe a son pignon', () => {
    // Maison de 20 m × 8 m le long de l'est, coupée en x = 4 (bord est de la zone).
    const building = house(rotatedRect(0, 0, 20, 8, 0), { altitudes: roofData(140, 142) });
    const zone = { minX: -50, minY: -50, maxX: 4, maxY: 50 };
    const group = buildBuildings([building], flatHeightmap(100), { detail: 'detaille', zoneBounds: zone, extras: false }); // le toit seul : sans cheminée qui dépasse du faîtage
    const mesh = group.children[0] as BuildingMesh;
    expect((group.userData as BuildingsGroupUserData).stats.clipped).toBe(1);
    expect(openEdges(mesh, 99)).toBe(0);
    const position = mesh.geometry.getAttribute('position');
    let top = -Infinity;
    for (let i = 0; i < position.count; i++) {
      expect(position.getX(i)).toBeLessThanOrEqual(4 + 1e-4);
      top = Math.max(top, position.getY(i));
    }
    // Faîtage à 2 m au-dessus de la gouttière (sol 100 m, gouttière 106 m), comme entier.
    expect(top).toBeCloseTo(108, 4);
    // 4 murs (dont la coupe) + 2 pans + 2 pignons (dont la coupe), murs extrudés sans façades.
    const plainWalls = buildBuildings([building], flatHeightmap(100), { detail: 'detaille', zoneBounds: zone, facades: false });
    expect((plainWalls.children[0] as BuildingMesh).userData.facetCount).toBe(8);
  });
});

describe('niveau de détail', () => {
  it('mode Simple : identique à avant (toit plat), par défaut comme explicitement', () => {
    const buildings = syntheticCity(200, 500, 5);
    const zoneBounds = { minX: -200, minY: -200, maxX: 200, maxY: 200 };
    const before = buildBuildings(buildings, flatHeightmap(100), { zoneBounds, roof: flatRoof });
    for (const detail of [undefined, 'simple'] as const) {
      const after = buildBuildings(buildings, flatHeightmap(100), { zoneBounds, ...(detail ? { detail } : {}) });
      expect(after.children.length).toBe(before.children.length);
      after.children.forEach((mesh, i) => {
        const a = (mesh as BuildingMesh).geometry;
        const b = (before.children[i] as BuildingMesh).geometry;
        expect(Array.from(a.getAttribute('position').array)).toEqual(Array.from(b.getAttribute('position').array));
        expect(Array.from(a.getAttribute(FACET_INDEX_ATTRIBUTE).array)).toEqual(Array.from(b.getAttribute(FACET_INDEX_ATTRIBUTE).array));
      });
      const stats = (after.userData as BuildingsGroupUserData).stats;
      expect(stats.detail).toBe('simple');
      expect(stats.roofs).toBeNull();
    }
    expect(detailBuilders('simple').roof).toBe(flatRoof);
  });

  it('options.roof l’emporte sur le niveau de détail', () => {
    const building = house(rotatedRect(0, 0, 20, 8, 0), { altitudes: roofData(140, 142) });
    const group = buildBuildings([building], flatHeightmap(100), { detail: 'detaille', roof: flatRoof, facades: false });
    expect((group.children[0] as BuildingMesh).userData.facetCount).toBe(5);
    expect((group.userData as BuildingsGroupUserData).stats.roofs).toBeNull();
  });

  it('collectFacets trouve les deux pans d’une maison, chacun un polygone fermé de son bâtiment', () => {
    const building = house(rotatedRect(0, 0, 20, 8, 0), { altitudes: roofData(140, 142) });
    const group = buildBuildings([building], flatHeightmap(100), { detail: 'detaille' });
    const frame = testFrame({ position: { x: 30, y: 160, z: 40 }, target: { x: 0, y: 106, z: 0 }, fovDeg: 40, far: 2000 });
    const facets = collectFacets(testCity(group.children[0] as BuildingMesh), frame);
    expect(facets.every((f) => f.buildingId === building.id && f.category === 'maison')).toBe(true);
    const pans = facets.filter((f) => f.normal.y > 0.05 && f.normal.y < 0.999);
    expect(pans).toHaveLength(2);
    for (const pan of pans) {
      expect(pan.outer).toHaveLength(4); // un rectangle : gouttière, faîtage
      expect(pan.holes).toHaveLength(0);
      expect(pan.triangles).toBe(2);
      expect(Math.acos(pan.normal.y) / DEG).toBeCloseTo(Math.atan(2 / 4) / DEG, 3);
    }
    // Pans, pignon et murs vus : chacun sa facette 3D d'origine.
    expect(new Set(facets.map((f) => f.facet)).size).toBe(facets.length);
  });
});

describe('rectangle orienté minimal', () => {
  it('retrouve le grand axe et les demi-côtés d’un rectangle tourné', () => {
    const r = minAreaRect(rotatedRect(3, 4, 18, 6, 2.5))!;
    expect(r.halfLength).toBeCloseTo(9, 9);
    expect(r.halfWidth).toBeCloseTo(3, 9);
    expect(r.center.x).toBeCloseTo(3, 9);
    expect(r.center.y).toBeCloseTo(4, 9);
    expect(Math.abs(r.axis.x * Math.cos(2.5) + r.axis.y * Math.sin(2.5))).toBeCloseTo(1, 9);
    expect(r.axis.x).toBeGreaterThanOrEqual(0);
  });
});
