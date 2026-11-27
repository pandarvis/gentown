/**
 * Erreurs du chargement du relief, avec des messages en français prêts à afficher.
 */

export type TerrainErrorKind =
  | 'zone-invalide'
  | 'zone-trop-grande'
  | 'reseau'
  | 'delai-depasse'
  | 'service-sature'
  | 'service-indisponible'
  | 'reponse-invalide'
  | 'hors-couverture';

export const TERRAIN_MESSAGES = {
  zoneInvalide: "La zone choisie n'est pas valide pour charger le relief.",
  zoneTropGrande:
    'La zone est trop grande pour charger le relief à cette résolution. Choisissez une zone plus petite.',
  reseau:
    "Impossible de joindre le service du relief de l'IGN. Vérifiez la connexion à Internet, puis réessayez.",
  delaiDepasse:
    "Le service du relief de l'IGN met trop de temps à répondre. Réessayez dans quelques instants.",
  serviceSature:
    "Le service du relief de l'IGN reçoit trop de demandes. Réessayez dans quelques secondes.",
  serviceIndisponible:
    "Le service du relief de l'IGN ne répond pas correctement pour le moment. Réessayez dans quelques instants.",
  reponseInvalide:
    "Le service du relief de l'IGN a renvoyé des altitudes illisibles. Réessayez plus tard.",
  horsCouverture:
    "Aucune altitude n'est disponible sur cette zone : le relief de l'IGN couvre seulement la France.",
} as const;

/** Erreur de chargement du relief. Son `message` s'affiche tel quel à l'utilisatrice. */
export class TerrainError extends Error {
  readonly kind: TerrainErrorKind;

  constructor(kind: TerrainErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TerrainError';
    this.kind = kind;
  }
}

/** Vrai si l'erreur vient d'une annulation demandée (et non d'une panne). */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name: unknown }).name === 'AbortError'
  );
}

export function abortError(): DOMException {
  return new DOMException('Chargement du relief annulé.', 'AbortError');
}
