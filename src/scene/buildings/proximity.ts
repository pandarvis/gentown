/**
 * Détail par proximité du mode Détaillé : la zone est découpée en tuiles carrées ; seuls
 * les bâtiments des tuiles proches du point visé reçoivent façades et petits volumes, les
 * autres gardent murs extrudés et toits détaillés. Voir « Détail par proximité » dans
 * `README.md`. La mise à jour dans la ville est dans `src/scene/city/detailTiles.ts`.
 *
 * Fonctions pures, sans WebGL.
 */
import type { Building } from '../../data/buildings';
import type { LocalPoint } from '../../geo/types';

/** Réglages du détail par proximité. */
export interface ProximitySettings {
  /** Côté des tuiles (m). Une tuile est construite (ou retirée) d'un bloc. */
  readonly tileSizeM: number;
  /**
   * Rayon (m) : une tuile dont le point le plus proche est à moins de ce rayon du point
   * visé est détaillée. Tout bâtiment dont le centre d'emprise est dans ce rayon l'est donc.
   */
  readonly radiusM: number;
  /**
   * Hystérésis (m) : une tuile déjà détaillée le reste jusqu'à `radiusM + hysteresisM`. Un
   * petit déplacement (aller-retour, vue qui tremble) ne construit ni ne retire rien.
   */
  readonly hysteresisM: number;
}

/**
 * Réglages par défaut. 200 m : la tuile la plus dense du centre d'Albi (environ 210
 * bâtiments, 120 000 triangles) se construit en 0,1 à 0,15 s, découpée en tranches de 8 ms,
 * et se termine (mesh) en une quinzaine de millisecondes ; 500 m de rayon : la rue, le
 * quartier et le bout de la ville qu'on regarde de près (mesures dans `README.md`).
 */
export const PROXIMITY_SETTINGS: ProximitySettings = { tileSizeM: 200, radiusM: 500, hysteresisM: 150 };

/** Une tuile : `"ix,iy"`, colonne et rangée de la grille (repère local, origine au centre de la zone). */
export type TileKey = string;

/** Tuile qui contient le point `(x, y)` (repère local). */
export function tileKeyAt(x: number, y: number, tileSizeM: number): TileKey {
  return `${Math.floor(x / tileSizeM)},${Math.floor(y / tileSizeM)}`;
}

/** Colonne et rangée d'une tuile. */
export function tileCoords(key: TileKey): { readonly ix: number; readonly iy: number } {
  const comma = key.indexOf(',');
  return { ix: Number(key.slice(0, comma)), iy: Number(key.slice(comma + 1)) };
}

/** Centre de l'emprise d'un bâtiment (milieu de son rectangle englobant). */
export function buildingCenter(building: Building): LocalPoint {
  return { x: (building.bounds.minX + building.bounds.maxX) / 2, y: (building.bounds.minY + building.bounds.maxY) / 2 };
}

/** Tuile d'un bâtiment : celle du centre de son emprise (entière, avant découpe). */
export function buildingTile(building: Building, tileSizeM: number): TileKey {
  const c = buildingCenter(building);
  return tileKeyAt(c.x, c.y, tileSizeM);
}

/** Distance (m) du point au carré de la tuile (0 dedans). */
export function tileDistance(key: TileKey, point: LocalPoint, tileSizeM: number): number {
  const { ix, iy } = tileCoords(key);
  const minX = ix * tileSizeM;
  const minY = iy * tileSizeM;
  const dx = Math.max(minX - point.x, 0, point.x - (minX + tileSizeM));
  const dy = Math.max(minY - point.y, 0, point.y - (minY + tileSizeM));
  return Math.hypot(dx, dy);
}

/**
 * Tuiles à détailler autour du point visé, parmi `tiles` (celles qui ont des bâtiments) :
 * à moins de `radiusM`, ou à moins de `radiusM + hysteresisM` si elles le sont déjà
 * (`current`). Sans point visé : toutes.
 */
export function selectDetailTiles(
  tiles: Iterable<TileKey>,
  focus: LocalPoint | null,
  settings: ProximitySettings = PROXIMITY_SETTINGS,
  current: ReadonlySet<TileKey> = new Set(),
): Set<TileKey> {
  const out = new Set<TileKey>();
  for (const key of tiles) {
    if (!focus) {
      out.add(key);
      continue;
    }
    const d = tileDistance(key, focus, settings.tileSizeM);
    if (d <= settings.radiusM || (current.has(key) && d <= settings.radiusM + settings.hysteresisM)) out.add(key);
  }
  return out;
}

/** Ce qu'il faut changer pour passer des tuiles détaillées `current` à `target`. */
export interface DetailTilesChange {
  /** Tuiles à construire, de la plus proche du point visé à la plus lointaine. */
  readonly add: readonly TileKey[];
  /** Tuiles à rendre à la version légère. */
  readonly remove: readonly TileKey[];
}

/** Tuiles à ajouter (les plus proches d'abord) et à retirer. */
export function detailTilesChange(
  current: ReadonlySet<TileKey>,
  target: ReadonlySet<TileKey>,
  focus: LocalPoint | null,
  tileSizeM: number,
): DetailTilesChange {
  const add = [...target].filter((key) => !current.has(key));
  if (focus) {
    const distance = new Map(add.map((key) => [key, tileDistance(key, focus, tileSizeM)]));
    add.sort((a, b) => distance.get(a)! - distance.get(b)! || (a < b ? -1 : a > b ? 1 : 0));
  }
  const remove = [...current].filter((key) => !target.has(key));
  return { add, remove };
}

/** Bâtiments rangés par tuile, dans l'ordre de `buildings` à l'intérieur de chaque tuile. */
export function buildingsByTile(buildings: readonly Building[], tileSizeM: number): Map<TileKey, Building[]> {
  const out = new Map<TileKey, Building[]>();
  for (const building of buildings) {
    const key = buildingTile(building, tileSizeM);
    const list = out.get(key);
    if (list) list.push(building);
    else out.set(key, [building]);
  }
  return out;
}

/**
 * Bâtiments triés par tuile (rangée par rangée, puis colonne), l'ordre d'origine gardé dans
 * chaque tuile : dans un mesh construit dans cet ordre, les triangles d'une tuile sont
 * contigus, et masquer quelques tuiles ne coupe le mesh qu'en quelques morceaux.
 */
export function sortByTile(buildings: readonly Building[], tileSizeM: number): Building[] {
  const keyed = buildings.map((building, index) => {
    const c = buildingCenter(building);
    return { building, index, iy: Math.floor(c.y / tileSizeM), ix: Math.floor(c.x / tileSizeM) };
  });
  keyed.sort((a, b) => a.iy - b.iy || a.ix - b.ix || a.index - b.index);
  return keyed.map((k) => k.building);
}
