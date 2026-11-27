/**
 * Décodage du format BIL (« band interleaved by line ») renvoyé par le WMS raster
 * de la Géoplateforme avec `FORMAT=image/x-bil;bits=32`.
 *
 * Ce que le service renvoie réellement (vérifié sur data.geopf.fr, novembre 2026) :
 * - aucun en-tête : `largeur × hauteur` nombres flottants IEEE 754 sur 32 bits, une seule bande ;
 * - octets dans l'ordre petit-boutiste (little-endian) : 152,9 m s'écrit `d9 ea 18 43` ;
 * - lignes du nord vers le sud, colonnes de l'ouest vers l'est (ordre d'une image) ;
 * - hors de la couverture du RGE ALTI (mer, étranger), la valeur vaut −99 999.
 */

/** Valeur « pas de donnée » du RGE ALTI dans les réponses du WMS. */
export const RGE_ALTI_NO_DATA = -99_999;

/**
 * Altitudes plausibles en France, en mètres. Une valeur hors de cet intervalle est
 * traitée comme « pas de donnée » : elle viendrait d'un mélange avec −99 999 au bord
 * de la couverture, ou d'un octet corrompu.
 */
export const PLAUSIBLE_ELEVATION = { min: -200, max: 5_000 } as const;

export interface BilOptions {
  /** Ordre des octets : petit-boutiste par défaut (celui du service). */
  readonly littleEndian?: boolean;
  /** Valeur « pas de donnée » de la source (−99 999 par défaut). */
  readonly noDataValue?: number;
}

/**
 * Décode un BIL flottant 32 bits d'une bande. Les cellules sans donnée (valeur
 * `noDataValue`, valeur non finie ou hors de `PLAUSIBLE_ELEVATION`) deviennent `NaN`.
 * Lève une `RangeError` si la taille ne correspond pas à `width × height`.
 */
export function decodeBil32(
  buffer: ArrayBuffer,
  width: number,
  height: number,
  options: BilOptions = {},
): Float32Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`Dimensions BIL invalides : ${width} × ${height}.`);
  }
  const expected = width * height * 4;
  if (buffer.byteLength !== expected) {
    throw new RangeError(
      `Taille BIL inattendue : ${buffer.byteLength} octets reçus, ${expected} attendus (${width} × ${height} × 4).`,
    );
  }
  const littleEndian = options.littleEndian ?? true;
  const noData = options.noDataValue ?? RGE_ALTI_NO_DATA;
  const view = new DataView(buffer);
  const values = new Float32Array(width * height);
  for (let i = 0; i < values.length; i++) {
    const value = view.getFloat32(i * 4, littleEndian);
    values[i] =
      value === noData || !Number.isFinite(value) || value < PLAUSIBLE_ELEVATION.min || value > PLAUSIBLE_ELEVATION.max
        ? NaN
        : value;
  }
  return values;
}
