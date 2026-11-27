import { Box3, Mesh, MeshStandardMaterial, Vector3, type Group } from 'three';
import { describe, expect, it } from 'vitest';
import type { OsmRoad } from '../../data/osm/types';
import { createLocalFrame } from '../../geo/localFrame';
import type { LocalPoint } from '../../geo/types';
import { PALETTE } from '../palette';
import { TERRAIN_WATER_DEPTH_M } from '../terrain/water';
import {
  addDeck,
  BEAM_SPAN_M,
  chainBridges,
  isMasonryBridge,
  layoutSpans,
  PIER_EMBED_M,
  type BuiltBridge,
} from './bridges';
import { gridRelief, road, vertices, waterArea } from './ground.fixtures';
import { TriangleBuffer } from './mesh';
import { DEFAULT_GROUND_OFFSETS } from './options';
import { isPontVieux, PONT_VIEUX_ALBI, PONT_VIEUX_DIMENSIONS } from './pontVieux';
import { buildRoads } from './roads';
import { ribbonSections } from './shapes';
import { addPrism, addSpandrel, archProfile, type SpanFrame } from './solids';
import { waterPlanes } from './water';

const OFFSET = DEFAULT_GROUND_OFFSETS.route;

/** Chaque arête parcourue une fois dans chaque sens, volume (orienté) positif. */
function expectClosed(buffer: TriangleBuffer): void {
  const pos = buffer.positions;
  expect(pos.length).toBeGreaterThan(0);
  const key = (i: number): string => `${pos[i]!.toFixed(5)},${pos[i + 1]!.toFixed(5)},${pos[i + 2]!.toFixed(5)}`;
  const edges = new Map<string, number>();
  let volume = 0;
  for (let t = 0; t < pos.length; t += 9) {
    const k = [key(t), key(t + 3), key(t + 6)];
    for (let e = 0; e < 3; e++) {
      const edge = `${k[e]}>${k[(e + 1) % 3]}`;
      edges.set(edge, (edges.get(edge) ?? 0) + 1);
    }
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = pos.slice(t, t + 9) as number[];
    volume += (ax! * (by! * cz! - bz! * cy!) - ay! * (bx! * cz! - bz! * cx!) + az! * (bx! * cy! - by! * cx!)) / 6;
  }
  for (const [edge, count] of edges) {
    expect(count).toBe(1);
    const [a, b] = edge.split('>');
    expect(edges.get(`${b}>${a}`)).toBe(1);
  }
  expect(volume).toBeGreaterThan(0);
}

function bridgeList(group: Group): BuiltBridge[] {
  return group.userData.bridgeList as BuiltBridge[];
}

// Vallée : berges à 100 m, lit à 90 m pour |x| < 60 ; eau sur |x| < 55.
const valley = gridRelief((x) => (Math.abs(x) < 60 ? 90 : 100), 300, 5);
const river = waterArea({
  outer: [
    { x: -55, y: -150 },
    { x: 55, y: -150 },
    { x: 55, y: 150 },
    { x: -55, y: 150 },
  ],
  holes: [],
});
const planes = waterPlanes([river], valley);
const across = (x0: number, x1: number): LocalPoint[] => [
  { x: x0, y: 0 },
  { x: x1, y: 0 },
];
const arch = { 'bridge:structure': 'arch', highway: 'tertiary', bridge: 'yes' };

describe('ponts : piles', () => {
  it('descend les piles jusqu’au lit de la rivière, sous le terrain creusé', () => {
    const group = buildRoads([road(across(-80, 80), { bridge: true, width: 8 })], valley, {}, planes);
    const [bridge] = bridgeList(group);
    expect(bridge!.structure).toBe('tablier');
    expect(bridge!.piers.length).toBe(4); // 160 m / 30 m : 5 travées
    const bed = planes[0]!.level - TERRAIN_WATER_DEPTH_M; // lit creusé
    for (const pier of bridge!.piers) {
      expect(pier.bottom).toBeLessThanOrEqual(Math.min(90, bed) - PIER_EMBED_M + 1e-9);
      expect(pier.top).toBeCloseTo(100 + OFFSET - 1, 6); // sous le tablier d'1 m
    }
    // Le mesh descend bien jusque-là.
    const lowest = Math.min(...vertices(group.getObjectByName('route-ponts')).map((v) => v.altitude));
    expect(lowest).toBeCloseTo(Math.min(...bridge!.piers.map((p) => p.bottom)), 6);
  });

  it('pose les piles sur le terrain hors de l’eau, enfoncées sous le point le plus bas de leur emprise', () => {
    const slope = gridRelief((x, y) => (Math.abs(x) < 60 ? 80 + 0.1 * y : 100), 300, 5);
    const group = buildRoads([road(across(-80, 80), { bridge: true, width: 8 })], slope);
    for (const pier of bridgeList(group)[0]!.piers) {
      const floor = Math.min(...pier.footprint.map((p) => slope.heightAt(p.x, p.y)));
      expect(pier.bottom).toBeCloseTo(floor - PIER_EMBED_M, 6);
    }
  });

  it('ne laisse aucun pont sans appui : pas de travée plus longue que 1,5 travée type', () => {
    for (const half of [10, 30, 80, 140, 270]) {
      // Vallée de 40 m de creux, berges à 5 m des bouts du pont.
      const wide = gridRelief((x) => (Math.abs(x) < half - 5 ? 60 : 100), 300, 5);
      const group = buildRoads([road(across(-half, half), { bridge: true })], wide);
      const [bridge] = bridgeList(group);
      if (half >= 30) expect(bridge!.piers.length).toBeGreaterThan(0);
      const supports = [0, ...bridge!.piers.map((p) => p.center.x + half), 2 * half].sort((a, b) => a - b);
      for (let i = 1; i < supports.length; i++) {
        expect(supports[i]! - supports[i - 1]!).toBeLessThanOrEqual(1.5 * BEAM_SPAN_M);
      }
    }
  });

  it('ne construit pas de pile là où le tablier touche presque le sol', () => {
    const group = buildRoads([road(across(-80, 80), { bridge: true })], gridRelief(() => 100, 300, 5));
    expect(bridgeList(group)[0]!.piers).toHaveLength(0);
  });

  it('répartit des ouvertures égales et des piles entre elles', () => {
    const { openings, piers } = layoutSpans(100, 4, 2);
    expect(piers).toEqual([24.5, 50, 75.5]);
    for (const o of openings) expect(o.to - o.from).toBeCloseTo(23.5);
    expect(openings[0]!.from).toBe(0);
    expect(openings[3]!.to).toBeCloseTo(100);
    // Trop d'ouvertures pour la longueur : réduites.
    expect(layoutSpans(10, 8, 2).openings.length).toBeLessThan(8);
  });
});

describe('ponts : arches en maçonnerie', () => {
  it('reconnaît la maçonnerie d’après bridge:structure et le matériau', () => {
    expect(isMasonryBridge({ 'bridge:structure': 'arch' })).toBe(true);
    expect(isMasonryBridge({ 'bridge:material': 'brick' })).toBe(true);
    expect(isMasonryBridge({ material: 'stone' })).toBe(true);
    expect(isMasonryBridge({ bridge: 'aqueduct' })).toBe(true);
    expect(isMasonryBridge({ 'bridge:structure': 'beam', material: 'stone' })).toBe(false);
    expect(isMasonryBridge({ bridge: 'yes' })).toBe(false);
    expect(isMasonryBridge({ material: 'concrete' })).toBe(false);
  });

  it('place les arches sous le tablier, au-dessus de l’eau', () => {
    const group = buildRoads([road(across(-80, 80), { bridge: true, width: 8, tags: arch })], valley, {}, planes);
    const [bridge] = bridgeList(group);
    expect(bridge!.structure).toBe('arches');
    const arches = bridge!.openings.filter((o) => o.spring !== undefined);
    expect(arches.length).toBeGreaterThanOrEqual(8);
    const deckBottom = 100 + OFFSET - 1;
    const water = planes[0]!.level + DEFAULT_GROUND_OFFSETS.eau;
    for (const o of arches) {
      expect(o.kind).toBe('plein-cintre');
      expect(o.crown!).toBeLessThan(deckBottom);
      expect(o.spring!).toBeLessThan(o.crown!);
      expect(o.spring!).toBeGreaterThan(water);
    }
    // Rien au-dessus du tablier (pas de parapet sur un pont ordinaire).
    for (const v of vertices(group.getObjectByName('route-ponts'))) {
      expect(v.altitude).toBeLessThanOrEqual(100 + OFFSET + 1e-4); // positions en float32
    }
    // Sous la clé d'une arche, au milieu de l'ouverture : le vide (aucun sommet entre l'eau et l'intrados).
    const o = arches[Math.floor(arches.length / 2)]!;
    const mid = -80 + (o.from + o.to) / 2;
    const under = vertices(group.getObjectByName('route-ponts')).filter(
      (v) => Math.abs(v.x - mid) < 0.5 && v.altitude > water && v.altitude < o.crown! - 1e-3,
    );
    expect(under).toHaveLength(0);
  });

  it('mure une ouverture de rive trop basse pour une arche, jusqu’au sol', () => {
    const group = buildRoads([road(across(-80, 80), { bridge: true, width: 8, tags: arch })], valley, {}, planes);
    const [bridge] = bridgeList(group);
    expect(bridge!.openings[0]!.kind).toBe('mur');
    expect(bridge!.openings[bridge!.openings.length - 1]!.kind).toBe('mur');
  });
});

describe('ponts : raccord aux routes', () => {
  it('raccorde le tablier aux routes à ses deux bouts, sans marche', () => {
    const relief = gridRelief((x) => (Math.abs(x) < 60 ? 90 : x < 0 ? 100 : 104), 300, 5);
    const group = buildRoads(
      [
        road([{ x: -120, y: 0 }, { x: -80, y: 0 }]),
        road(across(-80, 80), { bridge: true, osmId: 'way/9' }),
        road([{ x: 80, y: 0 }, { x: 120, y: 0 }]),
      ],
      relief,
      { simplifyTolerance: 0 },
    );
    const [bridge] = bridgeList(group);
    expect(bridge!.deckEnds[0]).toBeCloseTo(100 + OFFSET, 6);
    expect(bridge!.deckEnds[1]).toBeCloseTo(104 + OFFSET, 6);
    const roadsAt = (x: number) => vertices(group.getObjectByName('route-routes')).filter((v) => Math.abs(v.x - x) < 1e-6);
    const deckAt = (x: number) =>
      Math.max(...vertices(group.getObjectByName('route-ponts')).filter((v) => Math.abs(v.x - x) < 1e-6).map((v) => v.altitude));
    for (const x of [-80, 80]) {
      const roadTop = roadsAt(x);
      expect(roadTop.length).toBeGreaterThan(0);
      for (const v of roadTop) expect(v.altitude).toBeCloseTo(deckAt(x), 6);
    }
  });

  it('enchaîne les chemins d’un même pont : le tablier ne plonge pas à leur jonction', () => {
    const group = buildRoads(
      [
        road(across(-80, 0), { bridge: true, osmId: 'way/1' }),
        road(across(80, 0), { bridge: true, osmId: 'way/2' }), // saisi à l'envers
      ],
      valley,
      {},
      planes,
    );
    const list = bridgeList(group);
    expect(list).toHaveLength(1);
    expect([...list[0]!.osmIds].sort()).toEqual(['way/1', 'way/2']);
    const top = Math.max(
      ...vertices(group.getObjectByName('route-ponts'))
        .filter((v) => Math.abs(v.x) < 1e-6)
        .map((v) => v.altitude),
    );
    expect(top).toBeCloseTo(100 + OFFSET, 4); // positions en float32
  });

  it('garde séparés trois chemins qui se rejoignent en un point (fourche)', () => {
    const items = [across(-50, 0), across(0, 50), [{ x: 0, y: 0 }, { x: 0, y: 50 }]].map((line) => ({
      road: road(line, { bridge: true }),
      line,
      width: 5,
    }));
    expect(chainBridges(items)).toHaveLength(3);
  });
});

// --- Pont-Vieux --------------------------------------------------------------------

/** Repère autour du centre d'Albi et tracé OSM réel du Pont-Vieux (chemin 34007318). */
const albiFrame = createLocalFrame({ west: 2.138, south: 43.926, east: 2.152, north: 43.936 });
const pontVieuxLine = [
  albiFrame.fromLonLat({ lon: 2.1449901, lat: 43.9305968 }),
  albiFrame.fromLonLat({ lon: 2.1441324, lat: 43.9318233 }),
];
const pontNeufLine = [
  albiFrame.fromLonLat({ lon: 2.1467528, lat: 43.9328913 }),
  albiFrame.fromLonLat({ lon: 2.1471136, lat: 43.9313749 }),
];
const PONT_VIEUX_TAGS = {
  bridge: 'yes',
  highway: 'tertiary',
  layer: '1',
  lanes: '1',
  name: 'Pont Vieux',
  'ref:mhs': 'PA00095481',
  wikidata: 'Q3396772',
  wikipedia: 'fr:Pont Vieux (Albi)',
};

function bridgeRoad(line: LocalPoint[], tags: Record<string, string>, extra: Partial<OsmRoad> = {}): OsmRoad {
  return road(line, {
    bridge: tags.bridge !== undefined,
    tags,
    type: tags.highway ?? 'residential',
    ...(tags.name === undefined ? {} : { name: tags.name }),
    ...extra,
  });
}

describe('Pont-Vieux : identification', () => {
  const nameOnly = { bridge: 'yes', highway: 'tertiary', name: 'Pont Vieux' };

  it('reconnaît le Pont-Vieux par wikidata, ref:mhs ou wikipedia, même sans repère', () => {
    expect(isPontVieux(bridgeRoad(pontVieuxLine, PONT_VIEUX_TAGS))).toBe(true);
    expect(isPontVieux(bridgeRoad(pontNeufLine, { bridge: 'yes', wikidata: 'Q3396772' }))).toBe(true);
    expect(isPontVieux(bridgeRoad(pontNeufLine, { bridge: 'yes', 'ref:mhs': 'PA00095481' }))).toBe(true);
    expect(isPontVieux(bridgeRoad(pontNeufLine, { bridge: 'yes', wikipedia: 'fr:Pont_Vieux_(Albi)' }))).toBe(true);
  });

  it('reconnaît le Pont-Vieux par son nom et sa position', () => {
    expect(isPontVieux(bridgeRoad(pontVieuxLine, nameOnly), albiFrame)).toBe(true);
    expect(isPontVieux(bridgeRoad(pontVieuxLine, { ...nameOnly, name: 'Pont-Vieux' }), albiFrame)).toBe(true);
  });

  it('ne prend pas un autre pont pour le Pont-Vieux (pas de faux positif)', () => {
    // Nom seul, sans repère : impossible de vérifier la position.
    expect(isPontVieux(bridgeRoad(pontVieuxLine, nameOnly))).toBe(false);
    // Le Pont Vieux de Montauban, sur le Tarn lui aussi.
    const montauban = createLocalFrame({ west: 1.345, south: 44.01, east: 1.36, north: 44.02 });
    const line = [montauban.fromLonLat({ lon: 1.3497, lat: 44.0159 }), montauban.fromLonLat({ lon: 1.3515, lat: 44.0147 })];
    expect(isPontVieux(bridgeRoad(line, nameOnly), montauban)).toBe(false);
    expect(isPontVieux(bridgeRoad(line, { ...nameOnly, wikidata: 'Q3396777' }), montauban)).toBe(false);
    // Le Pont Neuf (pont du 22-Août), voisin, et un autre nom au même endroit.
    expect(isPontVieux(bridgeRoad(pontNeufLine, { bridge: 'yes', name: 'Pont Neuf', highway: 'primary' }), albiFrame)).toBe(false);
    expect(isPontVieux(bridgeRoad(pontVieuxLine, { ...nameOnly, name: 'Passerelle' }), albiFrame)).toBe(false);
    // Un autre wikidata l'emporte sur le nom et la position.
    expect(isPontVieux(bridgeRoad(pontVieuxLine, { ...nameOnly, wikidata: 'Q42' }), albiFrame)).toBe(false);
    // Le quai qui porte l'étiquette, mais n'est pas un pont.
    expect(isPontVieux(road(pontVieuxLine, { tags: { highway: 'tertiary', wikidata: 'Q3396772' } }))).toBe(false);
  });
});

describe('Pont-Vieux : modèle', () => {
  // Le Tarn coule d'ouest en est sous le pont (axe sud-sud-est – nord-nord-ouest, 136 m
  // de dénivelé en y) : lit à 126 m sur 120 m de large, berges à 140 m.
  const mid = { x: (pontVieuxLine[0]!.x + pontVieuxLine[1]!.x) / 2, y: (pontVieuxLine[0]!.y + pontVieuxLine[1]!.y) / 2 };
  const tarn = gridRelief((_, y) => (Math.abs(y - mid.y) < 60 ? 126 : 140), 500, 5);
  const tarnWater = waterPlanes(
    [
      waterArea({
        outer: [
          { x: mid.x - 400, y: mid.y - 58 },
          { x: mid.x + 400, y: mid.y - 58 },
          { x: mid.x + 400, y: mid.y + 58 },
          { x: mid.x - 400, y: mid.y + 58 },
        ],
        holes: [],
      }),
    ],
    tarn,
  );
  const group = buildRoads(
    [bridgeRoad(pontVieuxLine, PONT_VIEUX_TAGS, { width: 3.25 }), bridgeRoad(pontNeufLine, { bridge: 'yes', highway: 'primary', name: 'Pont Neuf' })],
    tarn,
    { geoFrame: albiFrame },
    tarnWater,
  );
  const vieux = bridgeList(group).find((b) => b.monument === 'Pont-Vieux')!;

  it('construit 8 arches, 7 brisées et une en plein cintre au bout nord, sur 7 piles', () => {
    expect(vieux).toBeDefined();
    expect(vieux.length).toBeCloseTo(152.7, 0);
    expect(vieux.openings.map((o) => o.kind)).toEqual([...Array(7).fill('brise'), 'plein-cintre']);
    expect(vieux.piers).toHaveLength(PONT_VIEUX_DIMENSIONS.arches - 1);
    const water = tarnWater[0]!.level + DEFAULT_GROUND_OFFSETS.eau;
    for (const o of vieux.openings) {
      expect(o.spring!).toBeGreaterThan(water);
      expect(o.crown!).toBeLessThan(vieux.deckEnds[0] - PONT_VIEUX_DIMENSIONS.deckThickness);
    }
    for (const p of vieux.piers) expect(p.bottom).toBeLessThan(tarnWater[0]!.level - TERRAIN_WATER_DEPTH_M);
  });

  it('pose le Pont-Vieux en monument, les autres ponts en route', () => {
    const monument = group.getObjectByName('monument-pont-vieux') as Mesh;
    const ponts = group.getObjectByName('route-ponts') as Mesh;
    expect(monument.userData).toMatchObject({
      category: 'monument',
      source: 'osm',
      kind: 'pont-vieux',
      featureCount: 1,
      wikidata: PONT_VIEUX_ALBI.wikidata,
    });
    expect(ponts.userData).toMatchObject({ category: 'route', source: 'osm', kind: 'ponts', featureCount: 1 });
    for (const mesh of [monument, ponts]) {
      expect(mesh.material).toBeInstanceOf(MeshStandardMaterial);
      expect((mesh.material as MeshStandardMaterial).flatShading).toBe(true);
    }
    expect((monument.material as MeshStandardMaterial).color.getHex()).toBe(PALETTE.monument);
    expect((ponts.material as MeshStandardMaterial).color.getHex()).toBe(PALETTE.route);
  });

  it('a des avant-becs qui débordent des piles, et des parapets au-dessus du tablier', () => {
    const monument = group.getObjectByName('monument-pont-vieux')!;
    const box = new Box3().setFromObject(monument);
    // Le pont va du sud au nord : sa largeur se lit en x (à la rotation près du tracé).
    const width = box.getSize(new Vector3()).x;
    expect(width).toBeGreaterThan(PONT_VIEUX_DIMENSIONS.deckWidth + 2 * PONT_VIEUX_DIMENSIONS.cutwaterLength * 0.8);
    expect(box.max.y).toBeCloseTo(Math.max(...vieux.deckEnds) + PONT_VIEUX_DIMENSIONS.parapetHeight, 3);
  });

  it('ne reconnaît pas le Pont Neuf voisin', () => {
    const neuf = bridgeList(group).find((b) => b.name === 'Pont Neuf')!;
    expect(neuf.monument).toBeUndefined();
    expect(neuf.structure).toBe('tablier');
    expect(neuf.piers.length).toBeGreaterThan(0);
  });
});

// --- Volumes ---------------------------------------------------------------------

describe('volumes fermés', () => {
  const frame: SpanFrame = { origin: { x: 3, y: -2 }, axis: { x: 0.6, y: 0.8 } };

  it('ferme un prisme, quel que soit le sens de son emprise, dessus incliné compris', () => {
    for (const footprint of [
      [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }, { x: 0, y: 2 }],
      [{ x: 0, y: 0 }, { x: 0, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 0 }],
    ]) {
      const out = new TriangleBuffer();
      addPrism(out, footprint, -3, 5);
      expectClosed(out);
    }
    const tri = new TriangleBuffer();
    addPrism(tri, [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 3 }], 0, [5, 5, 4]);
    expectClosed(tri);
  });

  it('ferme les tympans d’arche de chaque forme', () => {
    for (const [shape, rise] of [
      ['plein-cintre', 5],
      ['brise', 6],
      ['brise', 3.5], // arc brisé surbaissé
      ['surbaisse', 2],
    ] as const) {
      const profile = archProfile(5, rise, shape, 8);
      const out = new TriangleBuffer();
      addSpandrel(
        out,
        frame,
        4,
        profile.points.map((p) => ({ t: 5 + p.dx, y: 10 + p.dy })),
        (t) => 17 + 0.01 * t,
      );
      expectClosed(out);
    }
  });

  it('ferme le tablier, même sur un tracé coudé', () => {
    const line = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 35, y: 12 }];
    const out = new TriangleBuffer();
    addDeck(ribbonSections(line, 3), [10, 11, 12], 1, out);
    expectClosed(out);
  });
});

describe('archProfile', () => {
  it('dessine un plein cintre sur le demi-cercle', () => {
    const { shape, points } = archProfile(5, 5, 'plein-cintre', 6);
    expect(shape).toBe('plein-cintre');
    expect(points).toHaveLength(7);
    for (const p of points) expect(Math.hypot(p.dx, p.dy)).toBeCloseTo(5, 6);
    expect(points[3]).toEqual({ dx: 0, dy: 5 });
  });

  it('dessine une arche brisée symétrique, en pointe à la clé', () => {
    const { shape, points } = archProfile(5, 6, 'brise', 8);
    expect(shape).toBe('brise');
    expect(points[0]).toEqual({ dx: -5, dy: 0 });
    expect(points[8]).toEqual({ dx: 5, dy: 0 });
    expect(points[4]).toEqual({ dx: 0, dy: 6 });
    for (let k = 0; k <= 8; k++) {
      expect(points[k]!.dx).toBeCloseTo(-points[8 - k]!.dx, 9);
      expect(points[k]!.dy).toBeCloseTo(points[8 - k]!.dy, 9);
    }
    // Pointe : la pente ne s'annule pas à la clé.
    expect(points[4]!.dy - points[3]!.dy).toBeGreaterThan(0.1);
  });

  it('garde la pointe d’une arche brisée moins haute qu’une demi-ouverture (arc brisé surbaissé)', () => {
    const { shape, points } = archProfile(7.5, 6, 'brise', 8);
    expect(shape).toBe('brise');
    expect(points[0]).toEqual({ dx: -7.5, dy: 0 });
    expect(points[4]).toEqual({ dx: 0, dy: 6 });
    // Chaque moitié bombe au-dessus de sa corde, et la clé reste en pointe.
    for (let k = 1; k < 4; k++) expect(points[k]!.dy).toBeGreaterThan((6 * (points[k]!.dx + 7.5)) / 7.5);
    expect(points[4]!.dy - points[3]!.dy).toBeGreaterThan(0.1);
    for (let k = 0; k <= 8; k++) expect(points[k]!.dx).toBeCloseTo(-points[8 - k]!.dx, 9);
  });

  it('surbaisse une arche trop basse pour sa forme', () => {
    expect(archProfile(5, 1.5, 'brise', 8).shape).toBe('surbaisse');
    expect(archProfile(5, 3, 'plein-cintre', 8).shape).toBe('surbaisse');
    const { points } = archProfile(5, 3, 'surbaisse', 8);
    expect(points[4]).toEqual({ dx: 0, dy: 3 });
    for (const p of points) expect(p.dy).toBeGreaterThanOrEqual(-1e-9);
  });
});
