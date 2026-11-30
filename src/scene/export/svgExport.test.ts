import { describe, expect, it } from 'vitest';
import type { ScenePoint } from '../../geo/sceneAxes';
import { PALETTE, type SceneCategory } from '../palette';
import { collectFacets } from './collectFacets';
import { cubeBuilding, gridTriangles, testCity, testFrame, testMesh } from './export.fixtures';
import { facetType, slug } from './facetType';
import { mm, SVG_CATEGORY_ORDER, xml } from './svg';
import { buildSvg, exportSvg, stackedShapes, svgFileName } from './svgExport';

type Triangle = readonly [ScenePoint, ScenePoint, ScenePoint];

function quad(x0: number, y0: number, x1: number, y1: number, z: number): Triangle[] {
  const p = (x: number, y: number): ScenePoint => ({ x, y, z });
  return [
    [p(x0, y0), p(x1, y0), p(x1, y1)],
    [p(x0, y0), p(x1, y1), p(x0, y1)],
  ];
}

const sheet = (triangles: Triangle[], category: SceneCategory, kind?: string) =>
  testMesh(triangles, { category, source: 'osm', ...(kind ? { kind } : {}) }, {}, `${category}-${kind ?? 'x'}`);

/** Orthographique, de face, pièce A4 paysage (297 × 210 mm) : 14,85 mm par mètre en hauteur. */
const A4 = testFrame({
  projection: 'orthographique',
  position: { x: 0, y: 0, z: 50 },
  target: { x: 0, y: 0, z: 0 },
  halfHeight: 7.07070707,
  widthMm: 297,
  heightMm: 210,
});

const COMMUNE = { nom: 'Albi', codeInsee: '81004' };
const NOW = new Date(2026, 10, 30, 14, 5, 0);

/** Deux carrés qui se recouvrent (relief derrière, route devant) et un bâtiment cubique vu de face. */
function scene() {
  const back = sheet(quad(-8, -5, 0, 3, 0), 'relief');
  const front = sheet(quad(-4, -6, 2, 0, 3), 'route', 'ponts');
  const house = cubeBuilding(1.5, { buildingIds: ['BATIMENT0000000000000042'], modelNames: { BATIMENT0000000000000042: 'Cathédrale Sainte-Cécile d’Albi & co' } }, 'monument');
  house.position.set(6, 2, 0);
  return collectFacets(testCity(back, front, house), A4);
}

/** Éléments (`<polygon>`, `<path>`) du fichier, avec leurs attributs. */
function elements(svg: string): { tag: string; attrs: Record<string, string> }[] {
  return [...svg.matchAll(/<(polygon|path) ([^>]*)\/>/g)].map((m) => ({
    tag: m[1]!,
    attrs: Object.fromEntries([...m[2]!.matchAll(/([a-z-]+)="([^"]*)"/g)].map((a) => [a[1]!, a[2]!])),
  }));
}

describe('buildSvg : fichier par défaut (parties visibles)', () => {
  const { svg, stats, fileName } = buildSvg(scene(), A4, { commune: COMMUNE, now: NOW });

  it('unités : largeur et hauteur en mm, viewBox en mm', () => {
    expect(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('width="297mm" height="210mm" viewBox="0 0 297 210"');
  });

  it('pas de couleur imposée : fill="none", trait noir fin, joints arrondis', () => {
    expect(svg).toContain('<g id="dessin" fill="none" stroke="#000000" stroke-width="0.1" stroke-linejoin="round"');
    expect(svg).not.toMatch(/fill="#/);
    expect(buildSvg(scene(), A4, { strokeWidthMm: 0.25 }).svg).toContain('stroke-width="0.25"');
  });

  it('un groupe par catégorie, dans l’ordre fixe, et chaque élément porte sa catégorie et son sous-type', () => {
    const ids = [...svg.matchAll(/<g id="([a-z]+)" data-categorie="([a-z]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual([...SVG_CATEGORY_ORDER]);
    expect(ids).toEqual(['relief', 'vegetation', 'eau', 'route', 'maison', 'immeuble', 'monument']);
    const els = elements(svg);
    expect(els.length).toBe(stats.elements);
    for (const { attrs } of els) {
      expect(attrs.class).toBe(attrs['data-categorie']);
      expect(SVG_CATEGORY_ORDER).toContain(attrs.class);
      expect(attrs['data-type']).toMatch(/^[a-z-]+$/);
      expect(attrs['data-facette']).toMatch(/^\d+$/);
    }
    // Chaque élément est dans le groupe de sa catégorie.
    for (const category of SVG_CATEGORY_ORDER) {
      const group = svg.split(`<g id="${category}"`)[1]!.split('</g>')[0]!;
      for (const { attrs } of elements(group)) expect(attrs.class).toBe(category);
    }
    const types = new Set(els.map((e) => `${e.attrs.class}/${e.attrs['data-type']}`));
    expect(types).toEqual(new Set(['relief/terrain', 'route/pont', 'monument/mur']));
    const monument = els.find((e) => e.attrs.class === 'monument')!;
    expect(monument.attrs['data-id']).toBe('BATIMENT0000000000000042');
    expect(monument.attrs['data-nom']).toBe('Cathédrale Sainte-Cécile d’Albi &amp; co');
  });

  it('polygones fermés : au moins trois sommets, premier point non répété (fermeture implicite)', () => {
    for (const { tag, attrs } of elements(svg)) {
      expect(tag).toBe('polygon');
      const points = attrs.points!.split(' ');
      expect(points.length).toBeGreaterThanOrEqual(3);
      expect(points[0]).not.toBe(points.at(-1));
      for (const p of points) expect(p).toMatch(/^-?\d+(\.\d{1,2})?,-?\d+(\.\d{1,2})?$/);
    }
  });

  it('aucun recouvrement : le relief est découpé par la route posée devant', () => {
    const relief = elements(svg).filter((e) => e.attrs.class === 'relief');
    expect(relief).toHaveLength(1);
    // Le carré de relief perd son coin bas-droit : un L de six sommets.
    expect(relief[0]!.attrs.points!.split(' ')).toHaveLength(6);
    expect(stats.hidden!.visibleFacets).toBe(stats.facets);
  });

  it('métadonnées : commune, zone, date, format, projection, détail, échelle, attributions', () => {
    expect(svg).toContain('<title>gentown – Albi – 29.7 × 21 cm</title>');
    expect(svg).toMatch(/<desc>Commune : Albi \(INSEE 81004\)\n/);
    expect(svg).toContain('Projection : orthographique');
    expect(svg).toContain('<metadata>');
    expect(svg).toContain(`date="${NOW.toISOString()}"`);
    expect(svg).toContain('zone="2.13640,43.92400,2.14880,43.93300"');
    expect(svg).toContain('largeur-mm="297" hauteur-mm="210"');
    expect(svg).toContain('mode="visible"');
    expect(svg).toContain('IGN');
    expect(svg).toContain('contributeurs d’OpenStreetMap');
    expect(svg).toContain('echelle="1 cm ≈ 1 m (1:100)"');
  });

  it('nom du fichier : gentown-<commune>-<date>-<format>.svg', () => {
    expect(fileName).toBe('gentown-albi-2026-11-30-297x210mm.svg');
    const a4 = { ...A4, format: { ...A4.format, id: 'a4-paysage' as const, label: 'A4 paysage' } };
    expect(svgFileName(a4, { nom: 'Saint-Juéry' }, NOW)).toBe('gentown-saint-juery-2026-11-30-a4-paysage.svg');
    expect(svgFileName(a4, null, NOW)).toBe('gentown-2026-11-30-a4-paysage.svg');
  });

  it('arrondis stables : même entrée, même fichier (octet pour octet)', () => {
    const again = buildSvg(scene(), A4, { commune: COMMUNE, now: NOW });
    expect(again.svg).toBe(svg);
    expect(stats.bytes).toBe(new TextEncoder().encode(svg).length);
  });
});

describe('buildSvg : trous', () => {
  it('une facette à trou devient un <path> à sous-chemins fermés, fill-rule="evenodd"', () => {
    const top = testFrame({ projection: 'orthographique', position: { x: 0, y: 50, z: 0 }, target: { x: 0, y: 0, z: 0 }, halfHeight: 10 });
    const ground = testMesh(gridTriangles(-6, 6, 3, 0, (i, j) => i === 1 && j === 1), { category: 'eau', source: 'osm', kind: 'surfaces' });
    const { svg, stats } = buildSvg(collectFacets(testCity(ground), top), top);
    const [el, ...rest] = elements(svg);
    expect(rest).toHaveLength(0);
    expect(el!.tag).toBe('path');
    expect(el!.attrs['fill-rule']).toBe('evenodd');
    expect(el!.attrs['data-type']).toBe('plan-d-eau');
    const subpaths = el!.attrs.d!.split(' Z').filter((s) => s.trim());
    expect(subpaths).toHaveLength(2);
    expect(el!.attrs.d!.endsWith('Z')).toBe(true);
    expect(stats.withHoles).toBe(1);
  });
});

describe('buildSvg : facettes empilées (option)', () => {
  it('facettes entières, de l’arrière vers l’avant, dans un seul groupe', () => {
    const facets = scene();
    const { svg, stats } = buildSvg(facets, A4, { mode: 'empile', commune: COMMUNE, now: NOW });
    expect(svg).toContain('<g id="facettes-empilees" data-ordre="arriere-vers-avant">');
    expect(svg).toContain('mode="empile"');
    expect(stats.hidden).toBeUndefined();
    const els = elements(svg);
    expect(els).toHaveLength(facets.length);
    // Ordre du peintre : profondeurs moyennes décroissantes.
    const depthOf = new Map(facets.map((f) => [f.facet, f.depth.mean]));
    const depths = els.map((e) => depthOf.get(Number(e.attrs['data-facette']))!);
    for (let i = 1; i < depths.length; i++) expect(depths[i]!).toBeLessThanOrEqual(depths[i - 1]!);
    // Le relief, derrière, vient en premier ; le relief garde son carré entier (4 sommets).
    expect(els[0]!.attrs.class).toBe('relief');
    expect(els[0]!.attrs.points!.split(' ')).toHaveLength(4);
    expect(stackedShapes(facets).map((s) => s.facet)).toEqual(els.map((e) => Number(e.attrs['data-facette'])));
  });
});

describe('buildSvg : aperçu en couleurs (option)', () => {
  it('remplit chaque catégorie de la couleur de la palette, troncs en bois foncé', () => {
    const trunk = sheet(quad(4, -6, 5, -4, 1), 'vegetation', 'troncs');
    const facets = [...scene(), ...collectFacets(testCity(trunk), A4)];
    const { svg } = buildSvg(facets, A4, { colorPreview: true });
    expect(svg).toContain(`<g id="relief" data-categorie="relief" fill="#${PALETTE.relief.toString(16)}">`);
    expect(svg).toMatch(/data-type="tronc"[^>]*fill="#7a5a3c"/);
    const stacked = buildSvg(facets, A4, { colorPreview: true, mode: 'empile' }).svg;
    expect(stacked).toMatch(/class="route"[^>]*fill="#948e85"/);
  });
});

describe('exportSvg : depuis la ville, par tranches', () => {
  it('collecte, parties cachées et fichier ; avancement jusqu’à 1 ; annulable', async () => {
    const back = sheet(quad(-8, -5, 0, 3, 0), 'relief');
    const front = sheet(quad(-4, -6, 2, 0, 3), 'route', 'routes');
    const city = testCity(back, front);
    const progress: [number, string][] = [];
    const result = await exportSvg(city, A4, { commune: COMMUNE, now: NOW, pause: async () => {}, onProgress: (f, phase) => progress.push([f, phase]) });
    expect(result.stats.elements).toBe(2);
    expect(result.stats.collect?.facets).toBe(2);
    expect(progress.at(-1)).toEqual([1, 'ecriture']);
    expect(progress.map((p) => p[1])).toContain('parties-cachees');
    for (let i = 1; i < progress.length; i++) expect(progress[i]![0]).toBeGreaterThanOrEqual(progress[i - 1]![0]);
    expect(result.svg).toBe(buildSvg(collectFacets(city, A4), A4, { commune: COMMUNE, now: NOW }).svg);

    const controller = new AbortController();
    controller.abort();
    await expect(exportSvg(city, A4, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('petits outils', () => {
  it('mm : arrondi au centième, sans zéros inutiles', () => {
    expect(mm(12)).toBe('12');
    expect(mm(12.5)).toBe('12.5');
    expect(mm(12.345)).toBe('12.35');
    expect(mm(0.004)).toBe('0');
    expect(mm(-0.07)).toBe('-0.07');
    expect(mm(3.1)).toBe('3.1');
    expect(mm(3.05)).toBe('3.05');
    expect(mm(296.999)).toBe('297');
  });

  it('xml : caractères réservés échappés', () => {
    expect(xml(`a<b>&"c'`)).toBe('a&lt;b&gt;&amp;&quot;c&apos;');
  });

  it('facetType : sous-types en français, sans accents', () => {
    const n = (y: number) => ({ x: Math.sqrt(1 - y * y), y, z: 0 });
    expect(facetType({ category: 'maison', source: 'batiments', normal: n(0) })).toBe('mur');
    expect(facetType({ category: 'immeuble', source: 'batiments', normal: n(0.7) })).toBe('toit');
    expect(facetType({ category: 'maison', source: 'batiments', normal: n(-0.9) })).toBe('dessous');
    expect(facetType({ category: 'maison', source: 'batiments', normal: n(0), part: 'ouverture' })).toBe('ouverture');
    expect(facetType({ category: 'maison', source: 'batiments', normal: n(1), part: 'cheminee' })).toBe('cheminee');
    expect(facetType({ category: 'relief', source: 'relief', normal: n(1) })).toBe('terrain');
    expect(facetType({ category: 'route', source: 'osm', kind: 'routes', normal: n(1) })).toBe('route');
    expect(facetType({ category: 'route', source: 'osm', kind: 'ponts', normal: n(0) })).toBe('pont');
    expect(facetType({ category: 'monument', source: 'osm', kind: 'pont-vieux', normal: n(0) })).toBe('pont');
    expect(facetType({ category: 'eau', source: 'osm', kind: 'cours-d-eau', normal: n(1) })).toBe('cours-d-eau');
    expect(facetType({ category: 'vegetation', source: 'osm', kind: 'arbres', normal: n(0.3) })).toBe('arbre');
    expect(facetType({ category: 'vegetation', source: 'osm', kind: 'surfaces', normal: n(1) })).toBe('espace-vert');
    expect(slug('Cathédrale Sainte-Cécile d’Albi')).toBe('cathedrale-sainte-cecile-d-albi');
  });
});
