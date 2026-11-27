/**
 * Vues enregistrées : un nom, un point de vue (caméra), une projection et un format, pour
 * revenir à un cadrage. Gardées dans `localStorage`, une liste par zone. Logique pure.
 */
import type { ScenePoint } from '../../geo/sceneAxes';
import type { GeoBBox } from '../../geo/types';
import type { NavigationMode } from '../navigation/settings';
import { parseFormatChoice, type FormatChoice } from './formats';
import { isProjection, type Projection } from './projection';

export interface SavedView {
  /** Identifiant unique (pour supprimer). */
  readonly id: string;
  readonly name: string;
  /** Date d'enregistrement (ISO 8601). */
  readonly savedAt: string;
  /** Vue du ciel ou vue piéton. */
  readonly mode: NavigationMode;
  /** Position de la caméra (scène, m). */
  readonly position: ScenePoint;
  /** Point visé : cible de la vue du ciel, ou point regardé en vue piéton (scène, m). */
  readonly target: ScenePoint;
  readonly projection: Projection;
  readonly format: FormatChoice;
}

/** Version du contenu stocké. */
export const SAVED_VIEWS_VERSION = 1;
/** Préfixe des clés de stockage : une clé par zone. */
export const SAVED_VIEWS_PREFIX = 'gentown.vues-enregistrees.';
/** Plus long nom de vue (caractères). */
export const VIEW_NAME_MAX = 60;
/** Au plus tant de vues par zone (les plus anciennes partent). */
export const MAX_SAVED_VIEWS = 50;

/**
 * Clé de stockage d'une zone : son emprise arrondie à 5 décimales (≈ 1 m), pour retrouver
 * les vues de la même zone validée de nouveau.
 */
export function savedViewsKey(zone: GeoBBox): string {
  const f = (v: number): string => v.toFixed(5);
  return `${SAVED_VIEWS_PREFIX}${f(zone.west)},${f(zone.south)},${f(zone.east)},${f(zone.north)}`;
}

/** Nom nettoyé (espaces resserrés, longueur bornée) ; vide si rien d'utile. */
export function normalizeViewName(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, VIEW_NAME_MAX).trim();
}

/** Nom proposé quand on n'en tape pas : « Vue 1 », « Vue 2 »… (le premier libre). */
export function defaultViewName(views: readonly Pick<SavedView, 'name'>[]): string {
  const taken = new Set(views.map((v) => v.name.toLocaleLowerCase('fr')));
  for (let n = 1; ; n++) {
    const name = `Vue ${n}`;
    if (!taken.has(name.toLocaleLowerCase('fr'))) return name;
  }
}

/**
 * Ajoute une vue en tête de liste. Une vue du même nom (sans tenir compte de la casse)
 * est remplacée. Au plus `MAX_SAVED_VIEWS` vues.
 */
export function addSavedView(views: readonly SavedView[], view: SavedView): SavedView[] {
  const key = view.name.toLocaleLowerCase('fr');
  return [view, ...views.filter((v) => v.name.toLocaleLowerCase('fr') !== key && v.id !== view.id)].slice(0, MAX_SAVED_VIEWS);
}

export function removeSavedView(views: readonly SavedView[], id: string): SavedView[] {
  return views.filter((v) => v.id !== id);
}

/** Identifiant d'une nouvelle vue (date et tirage au hasard). */
export function createViewId(now: Date, random: () => number = Math.random): string {
  return `${now.getTime().toString(36)}-${Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0')}`;
}

function scenePoint(value: unknown): ScenePoint | null {
  if (!value || typeof value !== 'object') return null;
  const p = value as Record<string, unknown>;
  const ok = [p.x, p.y, p.z].every((n) => typeof n === 'number' && Number.isFinite(n));
  return ok ? { x: p.x as number, y: p.y as number, z: p.z as number } : null;
}

/** Relit une vue enregistrée ; `null` si elle est abîmée. */
export function parseSavedView(value: unknown): SavedView | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const position = scenePoint(v.position);
  const target = scenePoint(v.target);
  const format = parseFormatChoice(v.format);
  if (typeof v.id !== 'string' || v.id === '' || typeof v.name !== 'string') return null;
  const name = normalizeViewName(v.name);
  if (!name || !position || !target || !format) return null;
  if (v.mode !== 'ciel' && v.mode !== 'pieton') return null;
  if (!isProjection(v.projection)) return null;
  if (Math.hypot(target.x - position.x, target.y - position.y, target.z - position.z) < 1e-6) return null;
  const savedAt = typeof v.savedAt === 'string' && !Number.isNaN(Date.parse(v.savedAt)) ? v.savedAt : new Date(0).toISOString();
  return { id: v.id, name, savedAt, mode: v.mode, position, target, projection: v.projection, format };
}

/** Texte stocké pour une liste de vues. */
export function serializeSavedViews(views: readonly SavedView[]): string {
  return JSON.stringify({ version: SAVED_VIEWS_VERSION, views });
}

/** Relit le texte stocké : les vues abîmées sont ignorées, un texte illisible donne une liste vide. */
export function parseSavedViews(text: string | null | undefined): SavedView[] {
  if (!text) return [];
  try {
    const data = JSON.parse(text) as { version?: unknown; views?: unknown };
    if (data?.version !== SAVED_VIEWS_VERSION || !Array.isArray(data.views)) return [];
    return data.views.map(parseSavedView).filter((v): v is SavedView => v !== null);
  } catch {
    return [];
  }
}

/** Vues enregistrées pour une zone (stockage absent ou refusé : aucune). */
export function readSavedViews(storage: Pick<Storage, 'getItem'> | null, zone: GeoBBox): SavedView[] {
  try {
    return parseSavedViews(storage?.getItem(savedViewsKey(zone)));
  } catch {
    return [];
  }
}

/** Enregistre la liste d'une zone (vide : la clé est retirée). Faux si le stockage refuse. */
export function writeSavedViews(
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null,
  zone: GeoBBox,
  views: readonly SavedView[],
): boolean {
  if (!storage) return false;
  try {
    if (views.length === 0) storage.removeItem(savedViewsKey(zone));
    else storage.setItem(savedViewsKey(zone), serializeSavedViews(views));
    return true;
  } catch {
    return false;
  }
}
