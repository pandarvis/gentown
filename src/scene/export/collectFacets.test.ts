import { describe, expect, it } from 'vitest';
import { buildCity } from '../city';
import { albiZoneData } from '../city/city.fixtures';
import { collectFacets, collectFacetsAsync, collectFacetsWithStats, type ExportFacet } from './collectFacets';
import { boxTriangles, cubeBuilding, gridTriangles, testCity, testFrame, testMesh } from './export.fixtures';
import { facetSourcesOf } from './sources';

/** Aire signée sur la pièce (négative : sens trigonométrique vu sur la pièce, y descendant). */
function signedArea(ring: readonly { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j]!.x - ring[i]!.x) * (ring[j]!.y + ring[i]!.y);
  return s / 2;
}

function bounds(f: ExportFacet): { minX: number; maxX: number; minY: number; maxY: number } {
  const xs = f.outer.map((p) => p.x);
  const ys = f.outer.map((p) => p.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

describe('collectFacets : cube vu de face', () => {
  it('perspective, de face : une seule facette, le carré attendu en mm, profondeur 25 m', () => {
    const frame = testFrame({ position: { x: 0, y: 0, z: 30 }, target: { x: 0, y: 0, z: 0 }, fovDeg: 30 });
    const facets = collectFacets(testCity(cubeBuilding(5)), frame);
    expect(facets).toHaveLength(1);
    const [f] = facets;
    expect(f!.outer).toHaveLength(4);
    expect(f!.normal).toEqual({ x: 0, y: 0, z: 1 });
    // Demi-hauteur vue à 25 m : 25 × tan 15° ; le côté de 10 m en occupe 5 / (25 tan 15°).
    const half = 5 / (25 * Math.tan((15 * Math.PI) / 180));
    const b = bounds(f!);
    expect(b.minX).toBeCloseTo(((1 - half) / 2) * 300, 6);
    expect(b.maxX).toBeCloseTo(((1 + half) / 2) * 300, 6);
    expect(b.minY).toBeCloseTo(((1 - half) / 2) * 300, 6);
    expect(b.maxY).toBeCloseTo(((1 + half) / 2) * 300, 6);
    expect(f!.depth.min).toBeCloseTo(25, 9);
    expect(f!.depth.max).toBeCloseTo(25, 9);
    for (const p of f!.outer) expect(p.depth).toBeCloseTo(25, 9);
    expect(f!.areaMm2).toBeCloseTo((half * 300) ** 2, 4);
    expect(f!.clipped).toBe(false);
    // Contour fermé, dans le sens trigonométrique vu sur la pièce (aire signée négative, y descendant).
    expect(signedArea(f!.outer)).toBeLessThan(0);
  });

  it('perspective, de biais : trois faces au plus, jamais celles de derrière', () => {
    const positions = [
      { x: 20, y: 15, z: 30 },
      { x: -25, y: 10, z: -20 },
      { x: 0, y: 40, z: 0.001 },
      { x: 6, y: 0, z: 6 },
      { x: 0, y: 0, z: 6 }, // tout près : les faces voisines sont vues par la tranche
    ];
    for (const position of positions) {
      const frame = testFrame({ position, target: { x: 0, y: 0, z: 0 }, fovDeg: 90, near: 0.1 });
      const facets = collectFacets(testCity(cubeBuilding(5)), frame);
      expect(facets.length).toBeGreaterThanOrEqual(1);
      expect(facets.length).toBeLessThanOrEqual(3);
      for (const f of facets) {
        // Faces tournées vers la caméra uniquement.
        const c = f.polygon3d.outer[0]!;
        const toCamera = (position.x - c.x) * f.normal.x + (position.y - c.y) * f.normal.y + (position.z - c.z) * f.normal.z;
        expect(toCamera).toBeGreaterThan(0);
      }
    }
    const oblique = collectFacets(testCity(cubeBuilding(5)), testFrame({ position: positions[0]!, target: { x: 0, y: 0, z: 0 } }));
    expect(oblique.map((f) => f.normal)).toEqual(
      expect.arrayContaining([
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
        { x: 0, y: 0, z: 1 },
      ]),
    );
    expect(oblique).toHaveLength(3);
  });

  it('orthographique, de face : la face fait 10 m sur 20 m de hauteur vue, soit la moitié de la pièce', () => {
    const frame = testFrame({ projection: 'orthographique', position: { x: 0, y: 0, z: 30 }, target: { x: 0, y: 0, z: 0 }, halfHeight: 10, widthMm: 400, heightMm: 200 });
    const [f, ...rest] = collectFacets(testCity(cubeBuilding(5)), frame);
    expect(rest).toHaveLength(0);
    const b = bounds(f!);
    // Demi-largeur vue : 10 × 2 = 20 m sur 400 mm ; 10 m → 100 mm de large, 100 mm de haut.
    expect(b.minX).toBeCloseTo(150, 6);
    expect(b.maxX).toBeCloseTo(250, 6);
    expect(b.minY).toBeCloseTo(50, 6);
    expect(b.maxY).toBeCloseTo(150, 6);
    expect(f!.depth.mean).toBeCloseTo(25, 9);
  });

  it('orthographique, de biais : trois faces, celles de derrière éliminées selon le regard', () => {
    const frame = testFrame({ projection: 'orthographique', position: { x: 20, y: 15, z: 30 }, target: { x: 0, y: 0, z: 0 } });
    const facets = collectFacets(testCity(cubeBuilding(5)), frame);
    expect(facets).toHaveLength(3);
    // En orthographique, une face parallèle au regard (vue par la tranche) est éliminée.
    const side = testFrame({ projection: 'orthographique', position: { x: 0, y: 0, z: 30 }, target: { x: 0, y: 0, z: 0 } });
    expect(collectFacets(testCity(cubeBuilding(5)), side)).toHaveLength(1);
  });
});

describe('collectFacets : fusion des triangles', () => {
  const above = testFrame({ projection: 'orthographique', position: { x: 0, y: 50, z: 0 }, target: { x: 0, y: 0, z: 0 }, halfHeight: 20 });

  it('deux triangles coplanaires → un quadrilatère', () => {
    const [a, b] = gridTriangles(-5, 5, 1);
    const stats = collectFacetsWithStats(testCity(testMesh([a!, b!], { category: 'route', source: 'osm', kind: 'routes' })), above);
    expect(stats.facets).toHaveLength(1);
    expect(stats.facets[0]!.outer).toHaveLength(4);
    expect(stats.facets[0]!.triangles).toBe(2);
    expect(stats.stats).toMatchObject({ trianglesInView: 2, mergedFacets: 1, facets: 1, fallbackGroups: 0 });
  });

  it('une grille plane → un seul polygone, sommets alignés retirés ; une maille vide → un trou', () => {
    const plain = collectFacets(testCity(testMesh(gridTriangles(-5, 5, 10), { category: 'relief', source: 'relief' })), above);
    expect(plain).toHaveLength(1);
    expect(plain[0]!.outer).toHaveLength(4);
    expect(plain[0]!.triangles).toBe(200);

    const holed = collectFacets(
      testCity(testMesh(gridTriangles(-5, 5, 10, 0, (i, j) => i === 4 && j === 4), { category: 'eau', source: 'osm', kind: 'surfaces' })),
      above,
    );
    expect(holed).toHaveLength(1);
    expect(holed[0]!.holes).toHaveLength(1);
    expect(holed[0]!.holes[0]).toHaveLength(4);
    // Trou dans l'autre sens que le contour.
    expect(signedArea(holed[0]!.holes[0]!)).toBeGreaterThan(0);
    // 10 m de côté sur 40 m de hauteur vue → 75 mm ; trou de 1 m → 7,5 mm.
    expect(holed[0]!.areaMm2).toBeCloseTo(75 * 75 - 7.5 * 7.5, 6);
  });

  it('deux pans pliés au-delà de la tolérance restent deux facettes ; en deçà, une seule', () => {
    const fold = (deg: number) => {
      const h = 5 * Math.tan((deg * Math.PI) / 180);
      const a = { x: -5, y: 0, z: -5 };
      const b = { x: -5, y: 0, z: 5 };
      const c = { x: 0, y: 0, z: 5 };
      const d = { x: 0, y: 0, z: -5 };
      const e = { x: 5, y: h, z: 5 };
      const f = { x: 5, y: h, z: -5 };
      return testMesh(
        [
          [a, b, c],
          [a, c, d],
          [d, c, e],
          [d, e, f],
        ],
        { category: 'relief', source: 'relief' },
      );
    };
    expect(collectFacets(testCity(fold(10)), above)).toHaveLength(2);
    expect(collectFacets(testCity(fold(0.1)), above, { tolerances: { distanceToleranceM: 0.05 } })).toHaveLength(1);
    expect(collectFacets(testCity(fold(0.1)), above, { tolerances: { angleToleranceDeg: 0.05 } })).toHaveLength(2);
  });

  it('deux carrés qui se touchent par un sommet → deux polygones simples', () => {
    // x, z ∈ [−5, 0] et x, z ∈ [0, 5] : contact au seul sommet (0, 0, 0).
    const touching = [...gridTriangles(-5, 0, 1), ...gridTriangles(0, 5, 1)];
    const facets = collectFacets(testCity(testMesh(touching, { category: 'vegetation', source: 'osm' })), above);
    expect(facets).toHaveLength(2);
    for (const f of facets) expect(f.outer).toHaveLength(4);
  });

  it('un sommet posé sur l’arête d’un voisin (jonction en T) : repli triangle par triangle, sans polygone dégénéré', () => {
    // Un grand triangle et deux petits qui coupent son arête en son milieu.
    const a = { x: -5, y: 0, z: -5 };
    const b = { x: -5, y: 0, z: 5 };
    const c = { x: 5, y: 0, z: 5 };
    const m = { x: 0, y: 0, z: 0 }; // milieu de a–c
    const d = { x: 5, y: 0, z: -5 };
    const mesh = testMesh(
      [
        [a, b, c],
        [a, m, d],
        [m, c, d],
      ],
      { category: 'relief', source: 'relief' },
    );
    const result = collectFacetsWithStats(testCity(mesh), above);
    const total = result.facets.reduce((s, f) => s + f.areaMm2, 0);
    expect(total).toBeCloseTo(75 * 75, 6);
    for (const f of result.facets) {
      expect(f.outer.length).toBeGreaterThanOrEqual(3);
      expect(f.areaMm2).toBeGreaterThan(0);
    }
  });

  it('bâtiments : un polygone par facette (facetIndex), même avec un toit en plusieurs triangles', () => {
    const facets = collectFacets(testCity(cubeBuilding(5)), testFrame({ position: { x: 20, y: 15, z: 30 }, target: { x: 0, y: 0, z: 0 } }));
    for (const f of facets) {
      expect(f.outer).toHaveLength(4);
      expect(f.triangles).toBe(2);
    }
  });
});

describe('collectFacets : découpe et élimination', () => {
  it('un sol plus grand que le cadre devient le rectangle de la pièce, fermé, profondeurs aux coins', () => {
    const frame = testFrame({ position: { x: 0, y: 50, z: 30 }, target: { x: 0, y: 0, z: 0 }, widthMm: 297, heightMm: 210 });
    const [f, ...rest] = collectFacets(testCity(testMesh(gridTriangles(-500, 500, 4), { category: 'relief', source: 'relief' })), frame);
    expect(rest).toHaveLength(0);
    expect(f!.clipped).toBe(true);
    expect(f!.outer).toHaveLength(4);
    const corners = f!.outer.map((p) => [Math.round(p.x * 1e6) / 1e6, Math.round(p.y * 1e6) / 1e6]);
    expect(corners).toEqual(expect.arrayContaining([[0, 0], [297, 0], [297, 210], [0, 210]]));
    // Perspective plongeante : le haut de la pièce est plus loin que le bas.
    const top = f!.outer.filter((p) => p.y < 1);
    const bottom = f!.outer.filter((p) => p.y > 209);
    expect(Math.min(...top.map((p) => p.depth))).toBeGreaterThan(Math.max(...bottom.map((p) => p.depth)));
    // Profondeur exacte au centre de l'image : le point visé, à √(50² + 30²) m.
    expect(f!.depth.min).toBeLessThan(Math.hypot(50, 30));
    expect(f!.depth.max).toBeGreaterThan(Math.hypot(50, 30));
  });

  it('une forme en U qui sort par un bord du cadre donne deux morceaux, chacun fermé', () => {
    // U vu d'en haut, 20 m de côté, mailles de 2 m : creux de x = −4 à 4, ouvert au nord
    // (z de −10 à 4) ; le fond du U (z de 4 à 10) est hors du cadre (z de −10 à 2).
    const notch = (i: number, j: number) => i >= 3 && i <= 6 && j <= 6;
    const mesh = testMesh(gridTriangles(-10, 10, 10, 0, notch), { category: 'eau', source: 'osm' });
    const frame = testFrame({ projection: 'orthographique', position: { x: 0, y: 50, z: -4 }, target: { x: 0, y: 0, z: -4 }, halfHeight: 6 });
    const facets = collectFacets(testCity(mesh), frame);
    expect(facets).toHaveLength(2);
    for (const f of facets) {
      expect(f.clipped).toBe(true);
      expect(signedArea(f.outer)).toBeLessThan(0);
      for (const p of f.outer) {
        expect(p.x).toBeGreaterThanOrEqual(-1e-9);
        expect(p.x).toBeLessThanOrEqual(300 + 1e-9);
        expect(p.y).toBeGreaterThanOrEqual(-1e-9);
        expect(p.y).toBeLessThanOrEqual(300 + 1e-9);
      }
    }
  });

  it('hors du cadre, derrière la caméra, au-delà du plan lointain : rien', () => {
    const frame = testFrame({ position: { x: 0, y: 0, z: 30 }, target: { x: 0, y: 0, z: 0 }, far: 100 });
    const behind = cubeBuilding(5);
    behind.position.set(0, 0, 60);
    const aside = cubeBuilding(5);
    aside.position.set(100, 0, 0);
    const far = cubeBuilding(5);
    far.position.set(0, 0, -200);
    expect(collectFacets(testCity(behind, aside, far), frame)).toHaveLength(0);
  });

  it('un triangle tourné vers l’arrière est éliminé, retourné il est gardé', () => {
    const frame = testFrame({ position: { x: 0, y: 0, z: 30 }, target: { x: 0, y: 0, z: 0 } });
    const a = { x: -1, y: -1, z: 0 };
    const b = { x: 1, y: -1, z: 0 };
    const c = { x: 0, y: 1, z: 0 };
    expect(collectFacets(testCity(testMesh([[a, c, b]], { category: 'route', source: 'osm' })), frame)).toHaveLength(0);
    expect(collectFacets(testCity(testMesh([[a, b, c]], { category: 'route', source: 'osm' })), frame)).toHaveLength(1);
  });

  it('plan proche : un sol qui passe sous la caméra est coupé, aucune profondeur sous near', () => {
    const frame = testFrame({ position: { x: 0, y: 1.6, z: 0 }, target: { x: 0, y: 0, z: -20 }, fovDeg: 60, near: 0.5, far: 200 });
    const facets = collectFacets(testCity(testMesh(gridTriangles(-50, 50, 2), { category: 'relief', source: 'relief' })), frame);
    expect(facets.length).toBeGreaterThanOrEqual(1);
    for (const f of facets) {
      expect(f.clipped).toBe(true);
      expect(f.depth.min).toBeGreaterThanOrEqual(0.5 - 1e-9);
      expect(f.depth.max).toBeLessThanOrEqual(200 + 1e-9);
    }
    // Le sol couvre tout le bas de la pièce : la profondeur minimale est au bas du cadre, sur le sol.
    const bottom = facets.flatMap((f) => f.outer).filter((p) => p.y > 299.999);
    expect(bottom.length).toBeGreaterThan(0);
  });

  it('plan lointain : un sol coupé au loin garde des profondeurs au plus far', () => {
    const frame = testFrame({ position: { x: 0, y: 1.6, z: 0 }, target: { x: 0, y: 1.6, z: -20 }, fovDeg: 60, near: 0.5, far: 30 });
    const facets = collectFacets(testCity(testMesh(gridTriangles(-50, 50, 2), { category: 'relief', source: 'relief' })), frame);
    expect(facets.length).toBeGreaterThanOrEqual(1);
    for (const f of facets) expect(f.depth.max).toBeLessThanOrEqual(30 + 1e-9);
  });
});

describe('collectFacets : catégories et identifiants', () => {
  it('bâtiment, monument à modèle, sol OSM, Pont-Vieux : catégorie, source et identifiants conservés', () => {
    const frame = testFrame({ position: { x: 0, y: 60, z: 60 }, target: { x: 0, y: 0, z: 0 }, fovDeg: 60 });
    const house = cubeBuilding(3);
    house.position.set(-10, 0, 0);
    const cathedral = cubeBuilding(3, { buildingIds: ['BATIMENT0000000339387174'], modelNames: { BATIMENT0000000339387174: "Cathédrale Sainte-Cécile d'Albi" } }, 'monument');
    cathedral.position.set(10, 0, 0);
    const road = testMesh(gridTriangles(-20, 20, 2, -4), { category: 'route', source: 'osm', kind: 'routes', featureCount: 1 }, {}, 'route-routes');
    const bridge = testMesh(gridTriangles(-2, 2, 1, -2), { category: 'monument', source: 'osm', kind: 'pont-vieux', featureCount: 1 }, {}, 'monument-pont-vieux');
    const facets = collectFacets(testCity(house, cathedral, road, bridge), frame);

    const houseFacets = facets.filter((f) => f.category === 'maison');
    expect(houseFacets.length).toBeGreaterThan(0);
    for (const f of houseFacets) {
      expect(f).toMatchObject({ source: 'batiments', buildingId: 'BATIMENT0000000000000001' });
      expect(f.monumentName).toBeUndefined();
    }
    const monument = facets.filter((f) => f.buildingId === 'BATIMENT0000000339387174');
    expect(monument.length).toBeGreaterThan(0);
    for (const f of monument) expect(f).toMatchObject({ category: 'monument', monumentName: "Cathédrale Sainte-Cécile d'Albi" });
    expect(facets.find((f) => f.kind === 'routes')).toMatchObject({ category: 'route', source: 'osm' });
    expect(facets.find((f) => f.kind === 'pont-vieux')).toMatchObject({ category: 'monument', source: 'osm', monumentName: 'Pont-Vieux' });
    // Numérotation : rang dans la liste.
    facets.forEach((f, i) => expect(f.id).toBe(i));
  });

  it('les meshes masqués et sans catégorie sont ignorés', () => {
    const hidden = cubeBuilding(5);
    hidden.visible = false;
    const helper = testMesh(boxTriangles({ x: -1, y: -1, z: -1 }, { x: 1, y: 1, z: 1 }).triangles, { category: 'maison', source: 'x' });
    helper.userData = {};
    const city = testCity(hidden, helper);
    expect(facetSourcesOf(city)).toHaveLength(0);
    expect(collectFacets(city, testFrame({ position: { x: 0, y: 0, z: 30 }, target: { x: 0, y: 0, z: 0 } }))).toHaveLength(0);
  });
});

describe('collectFacets : ville d’Albi (données enregistrées)', () => {
  const city = buildCity(albiZoneData());
  const extent = city.userData.extent!;
  const center = { x: (extent.min.x + extent.max.x) / 2, y: extent.min.y, z: (extent.min.z + extent.max.z) / 2 };

  for (const projection of ['perspective', 'orthographique'] as const) {
    it(`cadrage d'ensemble en ${projection} : facettes dans la pièce, entre near et far, toutes catégorisées`, () => {
      const frame = testFrame({
        projection,
        position: { x: center.x, y: center.y + 600, z: center.z + 500 },
        target: center,
        fovDeg: 40,
        halfHeight: 300,
        near: 2,
        far: 5000,
        widthMm: 420,
        heightMm: 297,
      });
      const { facets, stats } = collectFacetsWithStats(city, frame);
      expect(facets.length).toBeGreaterThan(100);
      expect(stats.mergedFacets).toBeLessThan(stats.trianglesInView);
      expect(stats.trianglesInView).toBeLessThan(stats.triangles);
      expect(stats.byCategory.maison + stats.byCategory.immeuble).toBeGreaterThan(0);
      expect(stats.byCategory.relief).toBeGreaterThan(0);
      for (const f of facets) {
        expect(f.outer.length).toBeGreaterThanOrEqual(3);
        expect(f.areaMm2).toBeGreaterThan(0);
        for (const p of [...f.outer, ...f.holes.flat()]) {
          expect(p.x).toBeGreaterThanOrEqual(-1e-6);
          expect(p.x).toBeLessThanOrEqual(420 + 1e-6);
          expect(p.y).toBeGreaterThanOrEqual(-1e-6);
          expect(p.y).toBeLessThanOrEqual(297 + 1e-6);
          expect(p.depth).toBeGreaterThanOrEqual(2 - 1e-6);
          expect(p.depth).toBeLessThanOrEqual(5000);
        }
        expect(f.depth.min).toBeLessThanOrEqual(f.depth.mean);
        expect(f.depth.mean).toBeLessThanOrEqual(f.depth.max);
        if (f.source === 'batiments') expect(f.buildingId).toMatch(/^BATIMENT/);
      }
    });
  }

  it('par lots (collectFacetsAsync) : même résultat, annulable', async () => {
    const frame = testFrame({ position: { x: center.x, y: center.y + 300, z: center.z + 300 }, target: center, fovDeg: 40, near: 2, far: 3000 });
    const sync = collectFacets(city, frame);
    const progress: number[] = [];
    const result = await collectFacetsAsync(city, frame, { pause: async () => {}, batchSize: 100, onProgress: (p) => progress.push(p) });
    expect(result.facets).toEqual(sync);
    expect(progress.at(-1)).toBe(1);
    const controller = new AbortController();
    controller.abort();
    await expect(collectFacetsAsync(city, frame, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
