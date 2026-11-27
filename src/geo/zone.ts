/**
 * Zone à modéliser : contraintes de taille, conversions rectangle ↔ `GeoBBox`,
 * zone proposée par défaut, textes affichés.
 *
 * Module pur : ni DOM, ni Leaflet, ni réseau. Toutes les mesures en mètres passent
 * par `localFrame` (`zoneSize`, `createLocalFrame`), pour ne jamais calculer deux fois
 * la même chose de deux façons différentes.
 */
import { LAMBERT93_AREA_OF_USE, assertValidBBox, bboxCenter, createLocalFrame, zoneSize } from './localFrame';
import type { GeoBBox, LonLat, ZoneSize } from './types';

/** Limites de taille d'une zone, en mètres de côté. */
export interface ZoneLimits {
  /** Plus petit côté accepté (m). */
  readonly minSide: number;
  /** Plus grand côté accepté (m) : au-delà, on demanderait trop de données aux services IGN. */
  readonly maxSide: number;
}

/**
 * LA constante qui fixe la taille permise d'une zone : 100 m à 6 km de côté.
 * À modifier ici seulement.
 *
 * 6 km (au lieu de 3 km jusqu'en novembre 2026) d'après les mesures faites à Albi, à 4, 5
 * et 6 km de côté (`src/data/zone/README.md`) : à 6 km, les trois sources se chargent sans
 * erreur en moins d'une minute (Overpass reste le plus long, autant qu'à 3 km), la ville
 * fait 1,34 million de triangles, se construit en 2,1 s et tourne à 60 images / s.
 * 5 km n'apportait rien de plus en fiabilité.
 */
export const ZONE_LIMITS: ZoneLimits = { minSide: 100, maxSide: 6_000 };

/**
 * Au-delà de ce côté (m), la zone est « grande » : la carte prévient que le premier
 * chargement sera plus long (`largeZoneNotice`). C'était l'ancienne taille maximale.
 */
export const LARGE_ZONE_SIDE = 3_000;

/** Côté de la zone proposée au centre de la commune (m). */
export const DEFAULT_ZONE_SIDE = 1_000;

/**
 * Marge de tolérance (m) lors des contrôles de taille : les dimensions sont affichées
 * au mètre près, une zone affichée « 3 000 m » ne doit pas être refusée pour 3 cm.
 */
export const ZONE_SIZE_TOLERANCE = 0.5;

// --- Conversions rectangle ↔ GeoBBox ---------------------------------------------------

/** Emprise du rectangle défini par deux coins opposés, donnés dans n'importe quel ordre. */
export function bboxFromCorners(a: LonLat, b: LonLat): GeoBBox {
  return {
    west: Math.min(a.lon, b.lon),
    south: Math.min(a.lat, b.lat),
    east: Math.max(a.lon, b.lon),
    north: Math.max(a.lat, b.lat),
  };
}

/** Les quatre coins d'une emprise. */
export interface BBoxCorners {
  readonly southWest: LonLat;
  readonly southEast: LonLat;
  readonly northEast: LonLat;
  readonly northWest: LonLat;
}

export type CornerName = keyof BBoxCorners;

export const CORNER_NAMES: readonly CornerName[] = ['southWest', 'southEast', 'northEast', 'northWest'];

/** Coins d'une emprise (l'inverse de `bboxFromCorners`). */
export function bboxCorners(bbox: GeoBBox): BBoxCorners {
  return {
    southWest: { lon: bbox.west, lat: bbox.south },
    southEast: { lon: bbox.east, lat: bbox.south },
    northEast: { lon: bbox.east, lat: bbox.north },
    northWest: { lon: bbox.west, lat: bbox.north },
  };
}

/** Coin opposé : celui qui reste fixe quand on tire sur `corner`. */
export function oppositeCorner(corner: CornerName): CornerName {
  const opposite: Record<CornerName, CornerName> = {
    southWest: 'northEast',
    southEast: 'northWest',
    northEast: 'southWest',
    northWest: 'southEast',
  };
  return opposite[corner];
}

/** Vrai si deux emprises sont identiques (même objet ou mêmes valeurs). */
export function sameBBox(a: GeoBBox | null, b: GeoBBox | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.west === b.west && a.south === b.south && a.east === b.east && a.north === b.north;
}

/** Vrai si la position est dans le domaine de Lambert-93 (France métropolitaine, Corse). */
export function isInMetropolitanFrance(p: LonLat): boolean {
  const area = LAMBERT93_AREA_OF_USE;
  return p.lon >= area.west && p.lon <= area.east && p.lat >= area.south && p.lat <= area.north;
}

// --- Construction d'une zone en mètres -------------------------------------------------

/**
 * Zone de `width` × `height` mètres réels centrée sur `centre`.
 * Lève une `RangeError` hors de France métropolitaine.
 */
export function zoneAround(centre: LonLat, width: number, height: number): GeoBBox {
  if (!(width > 0) || !(height > 0)) {
    throw new RangeError(`Dimensions de zone invalides : ${width} × ${height} m.`);
  }
  // Repère local dont l'origine est `centre` : une emprise minuscule autour de lui.
  const eps = 1e-6;
  const frame = createLocalFrame({
    west: centre.lon - eps,
    south: centre.lat - eps,
    east: centre.lon + eps,
    north: centre.lat + eps,
  });
  const west = frame.toLonLat({ x: -width / 2, y: 0 });
  const east = frame.toLonLat({ x: width / 2, y: 0 });
  const south = frame.toLonLat({ x: 0, y: -height / 2 });
  const north = frame.toLonLat({ x: 0, y: height / 2 });
  return fitToSize({ west: west.lon, south: south.lat, east: east.lon, north: north.lat }, width, height);
}

/**
 * Ajuste une emprise pour que `zoneSize` mesure exactement `width` × `height`,
 * en gardant son centre. Quelques itérations suffisent : largeur et hauteur ne
 * dépendent presque que de l'écart en longitude et en latitude.
 */
function fitToSize(bbox: GeoBBox, width: number, height: number): GeoBBox {
  let current = bbox;
  for (let i = 0; i < 4; i++) {
    const size = zoneSize(current);
    if (Math.abs(size.width - width) < 1e-4 && Math.abs(size.height - height) < 1e-4) break;
    const { lon, lat } = bboxCenter(current);
    const halfLon = ((current.east - current.west) / 2) * (width / size.width);
    const halfLat = ((current.north - current.south) / 2) * (height / size.height);
    current = { west: lon - halfLon, south: lat - halfLat, east: lon + halfLon, north: lat + halfLat };
  }
  return current;
}

/**
 * Zone proposée quand une commune vient d'être choisie : un carré de
 * `DEFAULT_ZONE_SIDE` mètres (borné par les limites) centré sur la commune.
 * `null` hors de France métropolitaine, où gentown ne sait pas encore travailler.
 */
export function defaultZone(centre: LonLat, limits: ZoneLimits = ZONE_LIMITS): GeoBBox | null {
  if (!isInMetropolitanFrance(centre)) return null;
  const side = clamp(DEFAULT_ZONE_SIDE, limits.minSide, limits.maxSide);
  try {
    return zoneAround(centre, side, side);
  } catch {
    // Commune collée à la limite du domaine de Lambert-93.
    return null;
  }
}

/** Déplace une zone sans changer ses dimensions réelles : son centre vient en `centre`. */
export function moveZone(bbox: GeoBBox, centre: LonLat): GeoBBox {
  const size = zoneSize(bbox);
  return zoneAround(centre, size.width, size.height);
}

// --- Contraintes de taille --------------------------------------------------------------

/** Ce qui a été corrigé par `constrainZone` pour respecter les limites. */
export type ZoneAdjustment = 'agrandie' | 'reduite' | null;

export interface ConstrainedZone {
  readonly bbox: GeoBBox;
  /** `'reduite'` si un côté dépassait le maximum, `'agrandie'` s'il était sous le minimum. */
  readonly adjustment: ZoneAdjustment;
}

/**
 * Rectangle tracé depuis le coin fixe `anchor` jusqu'au coin tiré `moving` (pendant un
 * tracé ou un redimensionnement), ramené dans les limites de taille : chaque côté trop
 * long est raccourci, chaque côté trop court est allongé, toujours en partant de `anchor`
 * vers `moving`. Le rectangle est ainsi « bloqué » à la taille maximale.
 *
 * Hors de France métropolitaine, aucune mesure n'est possible : le rectangle est rendu
 * tel quel (et `checkZone` le refusera).
 */
export function constrainZone(anchor: LonLat, moving: LonLat, limits: ZoneLimits = ZONE_LIMITS): ConstrainedZone {
  const dirLon = moving.lon >= anchor.lon ? 1 : -1;
  const dirLat = moving.lat >= anchor.lat ? 1 : -1;
  // Un rectangle plat ne se mesure pas : on lui donne une épaisseur infime (≈ 1 mm).
  let spanLon = Math.max(Math.abs(moving.lon - anchor.lon), 1e-8);
  let spanLat = Math.max(Math.abs(moving.lat - anchor.lat), 1e-8);
  const build = (): GeoBBox =>
    bboxFromCorners(anchor, { lon: anchor.lon + dirLon * spanLon, lat: anchor.lat + dirLat * spanLat });

  let bbox = build();
  let adjustment: ZoneAdjustment = null;
  try {
    const initial = zoneSize(bbox);
    const width = clamp(initial.width, limits.minSide, limits.maxSide);
    const height = clamp(initial.height, limits.minSide, limits.maxSide);
    if (width !== initial.width || height !== initial.height) {
      adjustment = width < initial.width || height < initial.height ? 'reduite' : 'agrandie';
      // Un côté corrigé vise sa limite ; l'autre garde sa longueur d'origine.
      let size = initial;
      for (let i = 0; i < 4; i++) {
        spanLon *= width / size.width;
        spanLat *= height / size.height;
        bbox = build();
        size = zoneSize(bbox);
        if (Math.abs(size.width - width) < 1e-4 && Math.abs(size.height - height) < 1e-4) break;
      }
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { bbox: bboxFromCorners(anchor, moving), adjustment: null };
  }
  return adjustment ? { bbox, adjustment } : { bbox: bboxFromCorners(anchor, moving), adjustment };
}

// --- Contrôle et textes -----------------------------------------------------------------

export type ZoneProblem = 'trop-petite' | 'trop-grande' | 'hors-france' | 'invalide';

export interface ZoneCheck {
  /** Vrai si la zone peut être validée. */
  readonly ok: boolean;
  /** Dimensions réelles, si la zone est mesurable. */
  readonly size: ZoneSize | null;
  readonly problem: ZoneProblem | null;
  /** Explication en français, à afficher telle quelle ; `null` si tout va bien. */
  readonly message: string | null;
}

/** Vérifie qu'une zone est mesurable et dans les limites de taille. */
export function checkZone(bbox: GeoBBox, limits: ZoneLimits = ZONE_LIMITS): ZoneCheck {
  let size: ZoneSize;
  try {
    assertValidBBox(bbox);
    size = zoneSize(bbox);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    const outside = [bbox.west, bbox.south, bbox.east, bbox.north].every(Number.isFinite) &&
      bbox.west < bbox.east && bbox.south < bbox.north;
    return outside
      ? { ok: false, size: null, problem: 'hors-france', message: ZONE_MESSAGES.horsFrance }
      : { ok: false, size: null, problem: 'invalide', message: ZONE_MESSAGES.invalide };
  }
  const longest = Math.max(size.width, size.height);
  const shortest = Math.min(size.width, size.height);
  if (longest > limits.maxSide + ZONE_SIZE_TOLERANCE) {
    return { ok: false, size, problem: 'trop-grande', message: tooLargeMessage(limits) };
  }
  if (shortest < limits.minSide - ZONE_SIZE_TOLERANCE) {
    return { ok: false, size, problem: 'trop-petite', message: tooSmallMessage(limits) };
  }
  return { ok: true, size, problem: null, message: null };
}

/** Vrai si un côté de la zone dépasse `LARGE_ZONE_SIDE` (au-delà de la tolérance d'affichage). */
export function isLargeZone(size: ZoneSize, largeSide: number = LARGE_ZONE_SIDE): boolean {
  return Math.max(size.width, size.height) > largeSide + ZONE_SIZE_TOLERANCE;
}

/**
 * Avertissement affiché sur la carte pour une grande zone (`null` sinon). L'ordre de
 * grandeur vient des mesures à Albi : environ 1 minute à 6 km, surtout pour
 * OpenStreetMap, et davantage quand son serveur est chargé.
 */
export function largeZoneNotice(size: ZoneSize | null, largeSide: number = LARGE_ZONE_SIDE): string | null {
  if (!size || !isLargeZone(size, largeSide)) return null;
  return ZONE_MESSAGES.grandeZone;
}

export const ZONE_MESSAGES = {
  grandeZone:
    'Grande zone : le premier chargement prendra environ 1 minute, parfois 2 ou 3 si le serveur ' +
    'OpenStreetMap est très demandé. Ensuite, la zone s’ouvrira en quelques secondes.',
  horsFrance:
    'gentown ne sait modéliser que la France métropolitaine (Corse comprise) pour le moment. Placez la zone en métropole.',
  invalide: 'Cette zone ne peut pas être mesurée. Tracez-la de nouveau.',
} as const;

export function tooLargeMessage(limits: ZoneLimits = ZONE_LIMITS): string {
  return `La zone est trop grande : chaque côté doit mesurer au plus ${formatLength(limits.maxSide)}.`;
}

export function tooSmallMessage(limits: ZoneLimits = ZONE_LIMITS): string {
  return `La zone est trop petite : chaque côté doit mesurer au moins ${formatLength(limits.minSide)}.`;
}

/** Message affiché quand `constrainZone` a dû corriger le tracé. */
export function adjustmentMessage(adjustment: ZoneAdjustment, limits: ZoneLimits = ZONE_LIMITS): string | null {
  if (adjustment === 'reduite') {
    return `Taille maximale atteinte : ${formatLength(limits.maxSide)} de côté au plus.`;
  }
  if (adjustment === 'agrandie') {
    return `Taille minimale : ${formatLength(limits.minSide)} de côté au moins.`;
  }
  return null;
}

const metersFormat = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const kmFormat = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const km2Format = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const haFormat = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

/** Espace insécable : jamais de retour à la ligne entre un nombre et son unité. */
const NBSP = String.fromCharCode(0x00a0);
/** Espace insécable fine, séparateur des milliers de certains moteurs. */
const NARROW_NBSP = String.fromCharCode(0x202f);

/** Uniformise les espaces insécables produits par Intl (fines ou non, selon le moteur). */
function normalizeSpaces(text: string): string {
  return text.split(NARROW_NBSP).join(NBSP);
}

/** « 850 m », « 3 km », « 1,25 km ». */
export function formatLength(meters: number): string {
  if (Math.round(meters) < 1_000) {
    return normalizeSpaces(`${metersFormat.format(meters)}${NBSP}m`);
  }
  return normalizeSpaces(`${kmFormat.format(meters / 1_000)}${NBSP}km`);
}

/** Longueur au mètre près, pour l'affichage en direct : « 1 000 m ». */
export function formatMeters(meters: number): string {
  return normalizeSpaces(`${metersFormat.format(meters)}${NBSP}m`);
}

/** « 85 000 m² (8,5 ha) », « 1,00 km² (100 ha) ». */
export function formatArea(squareMeters: number): string {
  const hectares = `${haFormat.format(squareMeters / 10_000)}${NBSP}ha`;
  const main =
    Math.round(squareMeters) < 1_000_000
      ? `${metersFormat.format(squareMeters)}${NBSP}m²`
      : `${km2Format.format(squareMeters / 1_000_000)}${NBSP}km²`;
  return normalizeSpaces(`${main} (${hectares})`);
}

/** Résumé d'une zone : « 1 000 m × 800 m ». */
export function describeZoneSize(size: ZoneSize): string {
  return `${formatMeters(size.width)} × ${formatMeters(size.height)}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
