/**
 * Catégorie préliminaire d'un bâtiment (`maison | immeuble | monument | autre`), déduite
 * des seuls attributs IGN. Règle volontairement simple, à affiner plus tard.
 *
 * Dans l'ordre, la première règle qui s'applique l'emporte :
 * 1. `nature` dans `MONUMENT_NATURES` (Eglise, Chapelle, Château, Monument, Tour, donjon,
 *    Arc de triomphe, Arène ou théâtre antique, Moulin à vent) → `monument` ;
 * 2. `nature` dans `AUTRE_NATURES` (Serre, Silo, Tribune, Fort, blockhaus, casemate)
 *    ou construction légère (abri, auvent, hangar ouvert) → `autre` ;
 * 3. bâtiment bas (au plus `MAISON_MAX_FLOORS` étages ; si les étages sont inconnus,
 *    au plus `MAISON_MAX_HEIGHT_M` de haut) dont l'usage principal est résidentiel,
 *    annexe, indifférencié ou inconnu → `maison` ;
 * 4. sinon → `immeuble` (logements collectifs, commerces, bureaux, bâtiments industriels…).
 *
 * Les valeurs IGN sont comparées sans tenir compte des accents ni de la casse
 * (« Eglise » et « Église » sont la même nature).
 */
import type { BuildingCategory } from './types';

/** Natures IGN rangées en `monument`. */
export const MONUMENT_NATURES: readonly string[] = [
  'Eglise',
  'Chapelle',
  'Château',
  'Monument',
  'Tour, donjon',
  'Arc de triomphe',
  'Arène ou théâtre antique',
  'Moulin à vent',
];

/** Natures IGN rangées en `autre` : ni habitation, ni immeuble, ni monument. */
export const AUTRE_NATURES: readonly string[] = ['Serre', 'Silo', 'Tribune', 'Fort, blockhaus, casemate'];

/** Usages principaux (`usage_1`) compatibles avec une maison. */
export const MAISON_USAGES: readonly string[] = ['Résidentiel', 'Annexe', 'Indifférencié'];

/** Nombre d'étages maximal d'une maison (rez-de-chaussée compris : R+1). */
export const MAISON_MAX_FLOORS = 2;

/** Hauteur maximale d'une maison (m) quand le nombre d'étages est inconnu. */
export const MAISON_MAX_HEIGHT_M = 7;

/** Attributs utiles à la catégorisation. */
export interface CategoryInput {
  readonly nature: string | null;
  readonly usage1: string | null;
  readonly floors: number | null;
  /** Hauteur retenue (mesurée ou estimée), en mètres. */
  readonly height: number;
  readonly lightweight: boolean;
}

/** Forme comparable d'une valeur IGN : sans accents, en minuscules, espaces normalisés. */
export function normalizeLabel(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const monumentNatures = new Set(MONUMENT_NATURES.map(normalizeLabel));
const autreNatures = new Set(AUTRE_NATURES.map(normalizeLabel));
const maisonUsages = new Set(MAISON_USAGES.map(normalizeLabel));

/** Catégorie préliminaire d'un bâtiment (voir la règle en tête de fichier). */
export function categorize(input: CategoryInput): BuildingCategory {
  const nature = input.nature === null ? '' : normalizeLabel(input.nature);
  if (monumentNatures.has(nature)) {
    return 'monument';
  }
  if (autreNatures.has(nature) || input.lightweight) {
    return 'autre';
  }
  // Usage inconnu : traité comme « Indifférencié ».
  const usage = normalizeLabel(input.usage1 ?? 'Indifférencié');
  const low = input.floors !== null ? input.floors <= MAISON_MAX_FLOORS : input.height <= MAISON_MAX_HEIGHT_M;
  if (low && maisonUsages.has(usage)) {
    return 'maison';
  }
  return 'immeuble';
}
