/**
 * Hasard stable : les détails inventés d'un bâtiment (pente d'un toit sans donnée, et
 * plus tard fenêtres, cheminées…) sont tirés d'une graine, l'identifiant IGN. Même
 * bâtiment → mêmes détails, d'une construction à l'autre et d'une machine à l'autre.
 */

/** Empreinte FNV-1a 32 bits d'une chaîne. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Nombre pseudo-aléatoire dans [0, 1), stable pour un même couple (identifiant, usage) :
 * `buildingRandom('BATIMENT0000000339387174', 'pente')`. `salt` sépare les tirages d'un
 * même bâtiment (pente, forme, fenêtres…) pour qu'ils restent indépendants.
 */
export function buildingRandom(id: string, salt: string): number {
  // Un pas de mulberry32 sur l'empreinte : mélange les bits de poids faible.
  let t = (fnv1a(`${salt}:${id}`) + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
