/** État de la construction de la ville 3D, tel que l'état de l'application le garde. */
import type { CityLayer } from './plan';

export interface CityBuildState {
  /** `construction` : en cours ; `prete` : affichée ; `erreur` : rien n'a pu être construit. */
  readonly status: 'construction' | 'prete' | 'erreur';
  /** Pendant la construction : couche en cours. */
  readonly layer?: CityLayer;
  /** Pendant la construction : numéro de l'étape (à partir de 1) et nombre d'étapes. */
  readonly step?: number;
  readonly steps?: number;
  /** Début de la construction (ms depuis 1970). */
  readonly startedAt: number;
  /** Durée de la construction (ms), une fois finie. */
  readonly durationMs: number | null;
  /** Une fois prête : triangles de la ville. */
  readonly triangles?: number;
  /** Ce qui manque (sources absentes, couches en échec), en français. */
  readonly notes: readonly string[];
  /** Message d'erreur, en français, quand `status` vaut `erreur`. */
  readonly message?: string;
}
