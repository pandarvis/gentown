import { describe, expect, it } from 'vitest';
import type { ScenePoint } from '../../geo/sceneAxes';
import type { SceneCategory } from '../palette';
import { ClipperLib, type IntPath } from './clipper';
import { collectFacets, type ExportFacet } from './collectFacets';
import { cubeBuilding, gridTriangles, testCity, testFrame, testMesh } from './export.fixtures';
import { CLIPPER_SCALE, removeHiddenParts, removeHiddenPartsAsync, type VisibleFacet, type VisiblePiece } from './hidden';
import { ExportView } from './view';

type Triangle = readonly [ScenePoint, ScenePoint, ScenePoint];

/** Rectangle tourné vers +z (vers une caméra placée en z > 0), `z(x, y)` donne sa hauteur. */
function quad(x0: number, y0: number, x1: number, y1: number, z: (x: number, y: number) => number): Triangle[] {
  const p = (x: number, y: number): ScenePoint => ({ x, y, z: z(x, y) });
  return [
    [p(x0, y0), p(x1, y0), p(x1, y1)],
    [p(x0, y0), p(x1, y1), p(x0, y1)],
  ];
}

function sheet(triangles: Triangle[], category: SceneCategory = 'relief', name = 'feuille') {
  return testMesh(triangles, { category, source: 'osm' }, {}, name);
}

/**
 * Orthographique, de face (regard −z) : 20 m de haut sur 300 mm, soit 15 mm par mètre.
 * x = (X + 10) × 15, y = (10 − Y) × 15.
 */
const ORTHO = testFrame({ projection: 'orthographique', position: { x: 0, y: 0, z: 50 }, target: { x: 0, y: 0, z: 0 }, halfHeight: 10 });
const M2 = 15 * 15; // mm² par m²

function pieces(v: readonly VisibleFacet[]): VisiblePiece[] {
  return v.flatMap((f) => f.pieces);
}

function intPath(ring: readonly { x: number; y: number }[]): IntPath {
  return ring.map((p) => ({ X: Math.round(p.x * CLIPPER_SCALE), Y: Math.round(p.y * CLIPPER_SCALE) }));
}

/** Aire (mm²) de l'intersection de deux morceaux (Clipper, entiers). */
function overlapArea(a: VisiblePiece, b: VisiblePiece): number {
  const c = new ClipperLib.Clipper();
  c.AddPaths([a.outer, ...a.holes].map(intPath), ClipperLib.PolyType.ptSubject, true);
  c.AddPaths([b.outer, ...b.holes].map(intPath), ClipperLib.PolyType.ptClip, true);
  const out: IntPath[] = [];
  c.Execute(ClipperLib.ClipType.ctIntersection, out, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd);
  return out.reduce((s, p) => s + ClipperLib.Clipper.Area(p), 0) / CLIPPER_SCALE ** 2;
}

/** Aire (mm²) de la réunion des facettes (avant parties cachées). */
function unionArea(facets: readonly ExportFacet[]): number {
  const c = new ClipperLib.Clipper();
  for (const f of facets) c.AddPaths([f.outer, ...f.holes].map(intPath), ClipperLib.PolyType.ptSubject, true);
  const out: IntPath[] = [];
  c.Execute(ClipperLib.ClipType.ctUnion, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return out.reduce((s, p) => s + ClipperLib.Clipper.Area(p), 0) / CLIPPER_SCALE ** 2;
}

function perimeter(piece: VisiblePiece): number {
  let s = 0;
  for (const ring of [piece.outer, ...piece.holes]) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += Math.hypot(ring[i]!.x - ring[j]!.x, ring[i]!.y - ring[j]!.y);
  }
  return s;
}

/**
 * Aucun recouvrement, à la grille de calcul près : les sommets créés par une découpe sont
 * arrondis au centième de mm, un bord commun peut donc s'écarter de 0,005 mm au plus.
 */
function expectNoOverlap(all: readonly VisiblePiece[]): void {
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const limit = 0.01 * Math.min(perimeter(all[i]!), perimeter(all[j]!));
      expect(Math.abs(overlapArea(all[i]!, all[j]!))).toBeLessThan(limit);
    }
  }
}

const byName = (v: readonly VisibleFacet[], z: number): VisibleFacet | undefined =>
  v.find((f) => Math.abs(f.facet.polygon3d.outer[0]!.z - z) < 1e-6);

describe('removeHiddenParts', () => {
  it('deux carrés qui se recouvrent : celui de derrière est découpé, celui de devant intact', () => {
    const back = sheet(quad(-5, -5, 5, 5, () => 0), 'relief', 'derriere');
    const front = sheet(quad(0, 0, 8, 8, () => 5), 'route', 'devant');
    const facets = collectFacets(testCity(back, front), ORTHO);
    expect(facets).toHaveLength(2);
    const { facets: visible, stats } = removeHiddenParts(facets, ORTHO);
    expect(stats.visibleFacets).toBe(2);
    const b = byName(visible, 0)!;
    const f = byName(visible, 5)!;
    expect(f.pieces).toHaveLength(1);
    expect(f.pieces[0]!.areaMm2).toBeCloseTo(64 * M2, 6);
    expect(f.pieces[0]!.outer).toHaveLength(4);
    // Le carré de derrière perd son quart haut-droit : un L de six sommets.
    expect(b.pieces).toHaveLength(1);
    expect(b.pieces[0]!.areaMm2).toBeCloseTo(75 * M2, 6);
    expect(b.pieces[0]!.outer).toHaveLength(6);
    expect(b.pieces[0]!.holes).toHaveLength(0);
    expectNoOverlap(pieces(visible));
  });

  it('l’ordre d’entrée ne change rien (la profondeur décide)', () => {
    const back = sheet(quad(-5, -5, 5, 5, () => 0), 'relief', 'derriere');
    const front = sheet(quad(0, 0, 8, 8, () => 5), 'route', 'devant');
    const a = removeHiddenParts(collectFacets(testCity(back, front), ORTHO), ORTHO).facets;
    const b = removeHiddenParts(collectFacets(testCity(front.clone(), back.clone()), ORTHO), ORTHO).facets;
    const area = (v: VisibleFacet[], z: number): number => byName(v, z)!.pieces.reduce((s, p) => s + p.areaMm2, 0);
    expect(area(a, 0)).toBeCloseTo(area(b, 0), 6);
    expect(area(a, 5)).toBeCloseTo(area(b, 5), 6);
  });

  it('une facette entièrement cachée est absente', () => {
    const back = sheet(quad(-2, -2, 2, 2, () => -3), 'eau', 'cachee');
    const front = sheet(quad(-5, -5, 5, 5, () => 0), 'relief', 'devant');
    const facets = collectFacets(testCity(back, front), ORTHO);
    expect(facets).toHaveLength(2);
    const { facets: visible, stats } = removeHiddenParts(facets, ORTHO);
    expect(visible).toHaveLength(1);
    expect(visible[0]!.facet.category).toBe('relief');
    expect(stats.hiddenFacets).toBe(1);
  });

  it('trou conservé : celui de la facette, et celui que fait une facette posée devant', () => {
    // Grille horizontale vue d'en haut, maille centrale retirée : une facette à trou.
    const top = testFrame({ projection: 'orthographique', position: { x: 0, y: 50, z: 0 }, target: { x: 0, y: 0, z: 0 }, halfHeight: 10 });
    const ground = testMesh(gridTriangles(-6, 6, 3, 0, (i, j) => i === 1 && j === 1), { category: 'relief', source: 'relief' });
    const facets = collectFacets(testCity(ground), top);
    expect(facets).toHaveLength(1);
    expect(facets[0]!.holes).toHaveLength(1);
    const [piece] = pieces(removeHiddenParts(facets, top).facets);
    expect(piece!.holes).toHaveLength(1);
    expect(piece!.areaMm2).toBeCloseTo((144 - 16) * M2, 6);

    // Un petit carré devant un grand : le grand garde un trou à sa place.
    const back = sheet(quad(-5, -5, 5, 5, () => 0), 'relief', 'grand');
    const front = sheet(quad(-1, -1, 1, 1, () => 2), 'maison', 'petit');
    const v = removeHiddenParts(collectFacets(testCity(back, front), ORTHO), ORTHO).facets;
    const big = byName(v, 0)!;
    expect(big.pieces).toHaveLength(1);
    expect(big.pieces[0]!.holes).toHaveLength(1);
    expect(big.pieces[0]!.areaMm2).toBeCloseTo(96 * M2, 6);
    expectNoOverlap(pieces(v));
  });

  it('facettes qui se traversent : chacune visible là où elle est devant (découpe exacte le long de l’intersection)', () => {
    const p = sheet(quad(-5, -5, 5, 5, (x) => 0.5 * x), 'immeuble', 'p');
    const q = sheet(quad(-5, -5, 5, 5, (x) => -0.5 * x), 'maison', 'q');
    const facets = collectFacets(testCity(p, q), ORTHO);
    const visible = removeHiddenParts(facets, ORTHO).facets;
    expect(visible).toHaveLength(2);
    for (const v of visible) {
      expect(v.pieces).toHaveLength(1);
      // À la bande d'égalité (1 mm de profondeur, soit 0,03 mm ici) et à la grille de 0,01 mm près.
      expect(Math.abs(v.pieces[0]!.areaMm2 - 50 * M2)).toBeLessThan(5);
      const xs = v.pieces[0]!.outer.map((pt) => pt.x);
      // P (montante) est devant à droite (x > 150 mm), Q à gauche.
      if (v.facet.category === 'immeuble') expect(Math.min(...xs)).toBeCloseTo(150, 1);
      else expect(Math.max(...xs)).toBeCloseTo(150, 1);
    }
    expect(pieces(visible).reduce((s, pc) => s + pc.areaMm2, 0)).toBeCloseTo(100 * M2, -1);
    expectNoOverlap(pieces(visible));
  });

  it('perspective : le sol derrière un cube est découpé, sans recouvrement, sommets au centième de mm', () => {
    const frame = testFrame({ position: { x: 18, y: 14, z: 24 }, target: { x: 0, y: 0, z: 0 }, fovDeg: 50 });
    const ground = testMesh(gridTriangles(-20, 20, 4, -5), { category: 'relief', source: 'relief' });
    const facets = collectFacets(testCity(cubeBuilding(5), ground), frame);
    const { facets: visible, stats } = removeHiddenParts(facets, frame);
    expect(stats.visibleFacets).toBeGreaterThanOrEqual(4);
    const cube = visible.filter((v) => v.facet.category === 'maison');
    expect(cube).toHaveLength(3);
    // Les faces du cube ne sont pas touchées : rien n'est devant elles.
    // (À l'arrondi au centième de mm près des sommets.)
    for (const v of cube) expect(Math.abs(v.pieces.reduce((s, p) => s + p.areaMm2, 0) - v.facet.areaMm2)).toBeLessThan(2);
    // Le sol a perdu une partie de sa surface, et rien ne manque : la somme des morceaux visibles
    // est l'aire de la réunion de toutes les facettes (la vue entière, sans trou ni recouvrement).
    const groundBefore = facets.filter((f) => f.category === 'relief').reduce((s, f) => s + f.areaMm2, 0);
    const groundAfter = visible.filter((v) => v.facet.category === 'relief').reduce((s, v) => s + v.pieces.reduce((t, p) => t + p.areaMm2, 0), 0);
    expect(groundAfter).toBeLessThan(groundBefore - 1000);
    const total = pieces(visible).reduce((s, p) => s + p.areaMm2, 0);
    expect(Math.abs(total - unionArea(facets)) / total).toBeLessThan(1e-3);
    const all = pieces(visible);
    expectNoOverlap(all);
    for (const piece of all) {
      for (const pt of [piece.outer, ...piece.holes].flat()) {
        expect(Math.abs(pt.x * 100 - Math.round(pt.x * 100))).toBeLessThan(1e-6);
        expect(Math.abs(pt.y * 100 - Math.round(pt.y * 100))).toBeLessThan(1e-6);
      }
    }
  });

  it('miettes : un morceau visible sous le seuil disparaît, le seuil est réglable', () => {
    // Le carré de derrière ne dépasse que d'un liseré de 0,01 m × 10 m (0,15 mm × 150 mm = 22,5 mm²).
    const back = sheet(quad(-5, -5, 5.01, 5, () => 0), 'relief', 'derriere');
    const front = sheet(quad(-5, -5, 5, 5, () => 1), 'maison', 'devant');
    const facets = collectFacets(testCity(back, front), ORTHO);
    expect(removeHiddenParts(facets, ORTHO).facets).toHaveLength(2);
    const strict = removeHiddenParts(facets, ORTHO, { minAreaMm2: 30 });
    expect(strict.facets).toHaveLength(1);
    expect(strict.stats.crumbs).toBe(1);
  });

  it('par tranches : même résultat, avancement jusqu’à 1, annulable', async () => {
    const frame = testFrame({ position: { x: 18, y: 14, z: 24 }, target: { x: 0, y: 0, z: 0 }, fovDeg: 50 });
    const ground = testMesh(gridTriangles(-20, 20, 6, -5), { category: 'relief', source: 'relief' });
    const facets = collectFacets(testCity(cubeBuilding(5), ground), frame);
    const sync = removeHiddenParts(facets, frame);
    const progress: number[] = [];
    const asyncResult = await removeHiddenPartsAsync(facets, frame, { sliceMs: 0, pause: async () => {}, onProgress: (f) => progress.push(f) });
    expect(asyncResult.facets).toEqual(sync.facets);
    expect(progress.at(-1)).toBe(1);
    const controller = new AbortController();
    controller.abort();
    await expect(removeHiddenPartsAsync(facets, frame, { signal: controller.signal })).rejects.toThrow(/annulé/);
  });
});

describe('ExportView.planeNearness', () => {
  it('donne la proximité du plan en tout point de la pièce (−profondeur en orthographique, 1 / profondeur en perspective)', () => {
    const normal = { x: 0.3, y: 0.8, z: 0.52 };
    const l = Math.hypot(normal.x, normal.y, normal.z);
    const n = { x: normal.x / l, y: normal.y / l, z: normal.z / l };
    for (const projection of ['perspective', 'orthographique'] as const) {
      const frame = testFrame({ projection, position: { x: 30, y: 40, z: 50 }, target: { x: 0, y: 0, z: 0 }, widthMm: 400, heightMm: 250 });
      const view = new ExportView(frame);
      const offset = 2;
      const k = view.planeNearness(n, offset)!;
      for (const [x, y] of [
        [0, 0],
        [400, 0],
        [120, 200],
        [333, 77],
      ] as const) {
        const ndc = view.mmToNdc(x, y);
        const depth = view.depthOnPlane(ndc.x, ndc.y, n, offset)!;
        const expected = projection === 'perspective' ? 1 / depth : -depth;
        expect(k.a * x + k.b * y + k.c).toBeCloseTo(expected, 9);
      }
    }
  });
});
