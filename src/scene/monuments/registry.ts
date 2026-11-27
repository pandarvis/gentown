/**
 * Registre des monuments : les bâtiments connus remplacés par un modèle low poly détaillé.
 * Pour en ajouter un, voir `README.md` (« Ajouter un monument »).
 */
import { SAINTE_CECILE_ALBI } from './albi/sainteCecile';
import type { MonumentDefinition } from './types';

/** Monuments reconnus par défaut, dans l'ordre de priorité. */
export const MONUMENTS: readonly MonumentDefinition[] = [SAINTE_CECILE_ALBI];
