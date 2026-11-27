/**
 * Palette centralisée de la ville 3D : une couleur par catégorie d'objet.
 *
 * Tons naturels, sobres, proches des essences de bois : la ville doit se lire en low poly
 * comme une maquette de bois clair, avec juste assez de contraste entre catégories pour
 * que l'ébéniste reconnaisse les volumes (et choisisse plus tard ses essences à l'export).
 *
 * Seule source des couleurs : les modules (`terrain`, `buildings`, `ground`) prennent
 * leurs couleurs par défaut ici, et `applyPalette` repeint une scène entière d'après le
 * `userData.category` de chaque mesh.
 *
 * Module pur : ni DOM ni WebGL.
 */
import type { Material, Object3D } from 'three';

/** Catégories des objets 3D de gentown (`userData.category`), celles de l'export SVG. */
export type SceneCategory = 'maison' | 'immeuble' | 'monument' | 'route' | 'eau' | 'vegetation' | 'relief';

/** Toutes les catégories, dans l'ordre d'affichage (légende, statistiques). */
export const SCENE_CATEGORIES: readonly SceneCategory[] = [
  'relief',
  'vegetation',
  'eau',
  'route',
  'maison',
  'immeuble',
  'monument',
];

/** Une couleur (hexadécimal `0xRRGGBB`) par catégorie. */
export type Palette = Readonly<Record<SceneCategory, number>>;

/**
 * Palette par défaut.
 *
 * - `maison` : érable très clair ; `immeuble` : chêne clair, un ton plus soutenu ;
 *   `monument` : merisier / brique, le plus foncé, pour que la cathédrale d'Albi
 *   (en brique) ressorte au-dessus des toits.
 * - `relief` : sable olivâtre pâle, distinct des bâtiments sans les écraser.
 * - `vegetation` : vert sauge ; `eau` : bleu ardoise doux ; `route` : pierre grise chaude.
 */
export const PALETTE: Palette = {
  maison: 0xf0e2c4,
  immeuble: 0xd8bb8e,
  monument: 0xa65f3a,
  route: 0x948e85,
  eau: 0x6f9ec0,
  vegetation: 0x8aa766,
  relief: 0xd3c6a0,
};

/**
 * Couleurs particulières d'un sous-type (`userData.kind`), à l'intérieur d'une catégorie :
 * les troncs d'arbres restent de catégorie `vegetation` (export SVG) mais en bois foncé.
 */
export const PALETTE_KIND_COLORS: Readonly<Record<string, number>> = {
  troncs: 0x7a5a3c,
};

/** Fond de la vue 3D (ciel clair, légèrement bleuté). */
export const BACKGROUND_COLOR = 0xe6edf0;

/** Vrai si `value` est une catégorie de scène connue. */
export function isSceneCategory(value: unknown): value is SceneCategory {
  return typeof value === 'string' && (SCENE_CATEGORIES as readonly string[]).includes(value);
}

/**
 * Couleur d'un objet d'après son `userData` : celle de son sous-type (`kind`) s'il en a
 * une, sinon celle de sa catégorie ; `null` si l'objet n'a pas de catégorie connue.
 */
export function paletteColorOf(
  userData: { readonly category?: unknown; readonly kind?: unknown },
  palette: Partial<Palette> = PALETTE,
  kindColors: Readonly<Record<string, number>> = PALETTE_KIND_COLORS,
): number | null {
  if (!isSceneCategory(userData.category)) return null;
  if (typeof userData.kind === 'string' && kindColors[userData.kind] !== undefined) {
    return kindColors[userData.kind]!;
  }
  return palette[userData.category] ?? PALETTE[userData.category];
}

/** Ce que `applyPalette` a fait. */
export interface PaletteReport {
  /** Meshes repeints. */
  readonly painted: number;
  /** Meshes sans catégorie connue, laissés tels quels. */
  readonly skipped: number;
}

function hasColor(material: Material): material is Material & { color: { setHex(hex: number): unknown } } {
  const color = (material as { color?: unknown }).color;
  return typeof color === 'object' && color !== null && typeof (color as { setHex?: unknown }).setHex === 'function';
}

/**
 * Repeint tous les meshes de `root` (lui compris) d'après leur `userData.category`
 * (et `userData.kind`, voir `PALETTE_KIND_COLORS`). Les matériaux sans couleur et les
 * objets sans catégorie connue ne sont pas touchés. Les matériaux partagés ne sont
 * repeints qu'une fois.
 */
export function applyPalette(
  root: Object3D,
  palette: Partial<Palette> = PALETTE,
  kindColors: Readonly<Record<string, number>> = PALETTE_KIND_COLORS,
): PaletteReport {
  let painted = 0;
  let skipped = 0;
  root.traverse((object) => {
    const material = (object as { material?: Material | Material[] }).material;
    if (!material) return;
    const color = paletteColorOf(object.userData, palette, kindColors);
    if (color === null) {
      skipped++;
      return;
    }
    for (const m of Array.isArray(material) ? material : [material]) {
      if (hasColor(m)) m.color.setHex(color);
    }
    painted++;
  });
  return { painted, skipped };
}
