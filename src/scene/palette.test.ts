import { BufferGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { BUILDING_COLORS } from './buildings';
import { GROUND_COLORS, TREE_TRUNK_COLOR } from './ground';
import {
  applyPalette,
  isSceneCategory,
  PALETTE,
  PALETTE_KIND_COLORS,
  paletteColorOf,
  SCENE_CATEGORIES,
  type SceneCategory,
} from './palette';
import { TERRAIN_COLOR } from './terrain';

function mesh(userData: Record<string, unknown>, color = 0x000000): Mesh<BufferGeometry, MeshStandardMaterial> {
  const m = new Mesh(new BufferGeometry(), new MeshStandardMaterial({ color, flatShading: true }));
  m.userData = userData;
  return m;
}

describe('PALETTE', () => {
  it('donne une couleur distincte à chacune des sept catégories', () => {
    expect(Object.keys(PALETTE).sort()).toEqual([...SCENE_CATEGORIES].sort());
    expect(new Set(Object.values(PALETTE)).size).toBe(SCENE_CATEGORIES.length);
  });

  it('va du plus clair au plus foncé : maison, immeuble, monument (bois clair → merisier)', () => {
    const luminance = (hex: number): number => 0.2126 * (hex >> 16) + 0.7152 * ((hex >> 8) & 0xff) + 0.0722 * (hex & 0xff);
    expect(luminance(PALETTE.maison)).toBeGreaterThan(luminance(PALETTE.immeuble));
    expect(luminance(PALETTE.immeuble)).toBeGreaterThan(luminance(PALETTE.monument));
  });

  it('est la source des couleurs par défaut des modules terrain, bâtiments et sol', () => {
    expect(TERRAIN_COLOR).toBe(PALETTE.relief);
    expect(BUILDING_COLORS).toEqual({ maison: PALETTE.maison, immeuble: PALETTE.immeuble, monument: PALETTE.monument });
    expect(GROUND_COLORS).toEqual({ route: PALETTE.route, eau: PALETTE.eau, vegetation: PALETTE.vegetation });
    expect(TREE_TRUNK_COLOR).toBe(PALETTE_KIND_COLORS.troncs);
  });
});

describe('paletteColorOf', () => {
  it.each(SCENE_CATEGORIES)('donne la couleur de la catégorie %s', (category) => {
    expect(paletteColorOf({ category })).toBe(PALETTE[category]);
  });

  it('donne la couleur du sous-type quand il en a une (troncs)', () => {
    expect(paletteColorOf({ category: 'vegetation', kind: 'troncs' })).toBe(PALETTE_KIND_COLORS.troncs);
    expect(paletteColorOf({ category: 'vegetation', kind: 'arbres' })).toBe(PALETTE.vegetation);
  });

  it('renvoie null sans catégorie connue', () => {
    expect(paletteColorOf({})).toBeNull();
    expect(paletteColorOf({ category: 'autre' })).toBeNull();
    expect(isSceneCategory('relief')).toBe(true);
    expect(isSceneCategory(42)).toBe(false);
  });

  it('prend une palette partielle, complétée par la palette par défaut', () => {
    expect(paletteColorOf({ category: 'eau' }, { eau: 0x123456 })).toBe(0x123456);
    expect(paletteColorOf({ category: 'route' }, { eau: 0x123456 })).toBe(PALETTE.route);
  });
});

describe('applyPalette', () => {
  it('repeint chaque mesh d’après son userData.category, dans tout le sous-arbre', () => {
    const root = new Group();
    const inner = new Group();
    const categories: SceneCategory[] = ['maison', 'eau', 'relief'];
    const meshes = categories.map((category) => mesh({ category }));
    root.add(meshes[0]!, inner);
    inner.add(meshes[1]!, meshes[2]!);

    const report = applyPalette(root);

    expect(report).toEqual({ painted: 3, skipped: 0 });
    meshes.forEach((m, i) => expect(m.material.color.getHex()).toBe(PALETTE[categories[i]!]));
  });

  it('laisse les objets sans catégorie connue', () => {
    const root = new Group();
    const unknown = mesh({ source: 'osm' }, 0xff0000);
    root.add(unknown, mesh({ category: 'route' }));

    expect(applyPalette(root)).toEqual({ painted: 1, skipped: 1 });
    expect(unknown.material.color.getHex()).toBe(0xff0000);
  });

  it('peint aussi les tableaux de matériaux et accepte une palette personnalisée', () => {
    const m = new Mesh(new BufferGeometry(), [new MeshStandardMaterial(), new MeshBasicMaterial()]);
    m.userData = { category: 'monument' };
    applyPalette(m, { monument: 0x112233 });
    for (const material of m.material) expect(material.color.getHex()).toBe(0x112233);
  });
});
