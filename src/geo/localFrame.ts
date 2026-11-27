/**
 * Repère géographique local : place toute donnée géographique en mètres autour de la zone.
 *
 * Module pur : ni three.js, ni DOM. Seule dépendance : proj4.
 *
 * ## Construction du repère
 *
 * 1. Tout passe par Lambert-93 (EPSG:2154), la projection officielle de l'IGN :
 *    la BD TOPO et le RGE ALTI y sont déjà, et proj4 la calcule au millimètre.
 * 2. L'origine est le centre de la zone (milieu de la `GeoBBox` en lon/lat).
 * 3. Lambert-93 → local est une similitude fixe, calculée une fois à l'origine :
 *    - translation sur l'origine ;
 *    - rotation de la convergence des méridiens : en Lambert-93, le nord du quadrillage
 *      n'est le nord vrai que sur le méridien 3° E (écart de 0,6° à Albi, 5,4° à Brest).
 *      Après rotation, `y` pointe vers le nord vrai, comme sur OpenStreetMap ;
 *    - division par le facteur d'échelle de Lambert-93 à l'origine (jusqu'à ±1 m par km
 *      selon la latitude). Après correction, un mètre local est un mètre au sol,
 *      à la même échelle que les altitudes.
 *
 * Pourquoi une similitude plutôt qu'une simple translation : sans rotation, une ville
 * de Bretagne serait tournée de plusieurs degrés par rapport au nord ; sans échelle,
 * les longueurs seraient fausses de 0,1 % par rapport aux hauteurs. La similitude garde
 * la conversion Lambert-93 → local linéaire (rapide pour des millions de sommets BD TOPO)
 * et l'erreur résiduelle reste de l'ordre du centimètre sur une zone de quelques km.
 */
import proj4 from 'proj4';
import type {
  GeoBBox,
  Lambert93BBox,
  Lambert93Point,
  LocalBBox,
  LocalPoint,
  LonLat,
  ZoneSize,
} from './types';

/** Définition proj4 de Lambert-93 (EPSG:2154), RGF93 assimilé à WGS84 (écart < 1 m, comme l'IGN). */
export const LAMBERT93_PROJ4 =
  '+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 ' +
  '+ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';

/**
 * Domaine de validité de Lambert-93 (France métropolitaine, Corse comprise),
 * d'après le registre EPSG. Hors de ce domaine, la projection se dégrade.
 */
export const LAMBERT93_AREA_OF_USE: GeoBBox = {
  west: -9.86,
  south: 41.15,
  east: 10.38,
  north: 51.56,
};

const WGS84_PROJ4 = '+proj=longlat +datum=WGS84 +no_defs';
const toLambert93 = proj4(WGS84_PROJ4, LAMBERT93_PROJ4);

/** Demi-grand axe et aplatissement de l'ellipsoïde GRS80 (celui de Lambert-93). */
const GRS80_A = 6_378_137;
const GRS80_F = 1 / 298.257222101;
const GRS80_E2 = GRS80_F * (2 - GRS80_F);

const DEG = Math.PI / 180;

/** Nombre de points par côté pour suivre les bords courbes d'une emprise projetée. */
const EDGE_SAMPLES = 16;

/** Convertit une position WGS84 en Lambert-93. */
export function lonLatToLambert93(p: LonLat): Lambert93Point {
  const [x, y] = toLambert93.forward([p.lon, p.lat]);
  return { x: x!, y: y! };
}

/** Convertit une position Lambert-93 en WGS84. */
export function lambert93ToLonLat(p: Lambert93Point): LonLat {
  const [lon, lat] = toLambert93.inverse([p.x, p.y]);
  return { lon: lon!, lat: lat! };
}

/**
 * Vérifie qu'une emprise est utilisable : nombres finis, côtés dans le bon ordre,
 * entièrement dans le domaine de Lambert-93. Lève une `RangeError` sinon.
 */
export function assertValidBBox(bbox: GeoBBox): void {
  const { west, south, east, north } = bbox;
  if (![west, south, east, north].every(Number.isFinite)) {
    throw new RangeError('Emprise invalide : coordonnées non numériques.');
  }
  if (!(west < east) || !(south < north)) {
    throw new RangeError(
      `Emprise invalide : il faut west < east et south < north (reçu ${west}, ${south}, ${east}, ${north}).`,
    );
  }
  const area = LAMBERT93_AREA_OF_USE;
  if (west < area.west || east > area.east || south < area.south || north > area.north) {
    throw new RangeError(
      'Emprise hors de la France métropolitaine : Lambert-93 (EPSG:2154) ne la couvre pas.',
    );
  }
}

/** Centre d'une emprise (milieu en longitude et en latitude). */
export function bboxCenter(bbox: GeoBBox): LonLat {
  return { lon: (bbox.west + bbox.east) / 2, lat: (bbox.south + bbox.north) / 2 };
}

/**
 * Contour d'une emprise, parcouru dans le sens trigonométrique depuis le coin sud-ouest,
 * avec `EDGE_SAMPLES` points par côté : une fois projetés, les parallèles sont courbes.
 */
function bboxOutline(bbox: GeoBBox): LonLat[] {
  const { west, south, east, north } = bbox;
  const corners: LonLat[] = [
    { lon: west, lat: south },
    { lon: east, lat: south },
    { lon: east, lat: north },
    { lon: west, lat: north },
  ];
  const outline: LonLat[] = [];
  corners.forEach((from, i) => {
    const to = corners[(i + 1) % corners.length]!;
    for (let s = 0; s < EDGE_SAMPLES; s++) {
      const t = s / EDGE_SAMPLES;
      outline.push({ lon: from.lon + (to.lon - from.lon) * t, lat: from.lat + (to.lat - from.lat) * t });
    }
  });
  return outline;
}

function envelope(points: readonly { x: number; y: number }[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { x, y } of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Emprise Lambert-93 qui contient toute la zone, pour interroger la BD TOPO.
 * Les bords de la zone sont suivis point par point : l'emprise renvoyée englobe
 * les parallèles courbes, sans rien couper.
 */
export function bboxToLambert93(bbox: GeoBBox): Lambert93BBox {
  assertValidBBox(bbox);
  return envelope(bboxOutline(bbox).map(lonLatToLambert93));
}

/** Repère local d'une zone, avec ses conversions aller-retour. */
export interface LocalFrame {
  /** Zone à l'origine du repère. */
  readonly bbox: GeoBBox;
  /** Origine du repère (centre de la zone), en WGS84. */
  readonly origin: LonLat;
  /** Origine du repère, en Lambert-93. */
  readonly originLambert93: Lambert93Point;
  /**
   * Convergence des méridiens à l'origine, en radians : azimut du nord vrai
   * dans le quadrillage Lambert-93, compté positivement vers l'est.
   * Positive à l'ouest du méridien 3° E (Albi : ≈ +0,011 rad, soit +0,62°).
   */
  readonly convergence: number;
  /** Facteur d'échelle de Lambert-93 à l'origine (longueur projetée / longueur au sol). */
  readonly scaleFactor: number;

  /** WGS84 → local. */
  fromLonLat(p: LonLat): LocalPoint;
  /** Local → WGS84. */
  toLonLat(p: LocalPoint): LonLat;
  /** Lambert-93 → local. Linéaire : à utiliser en masse pour la BD TOPO. */
  fromLambert93(p: Lambert93Point): LocalPoint;
  /** Local → Lambert-93. */
  toLambert93(p: LocalPoint): Lambert93Point;
}

/**
 * Crée le repère local d'une zone. Origine : centre de la zone ;
 * `x` vers l'est vrai, `y` vers le nord vrai, en mètres au sol.
 * Lève une `RangeError` si l'emprise est invalide ou hors de France métropolitaine.
 */
export function createLocalFrame(bbox: GeoBBox): LocalFrame {
  assertValidBBox(bbox);
  const origin = bboxCenter(bbox);
  const originLambert93 = lonLatToLambert93(origin);

  // Tangente au méridien à l'origine, par différence centrée en Lambert-93.
  const halfStepDeg = 1e-4; // ≈ 11 m
  const below = lonLatToLambert93({ lon: origin.lon, lat: origin.lat - halfStepDeg });
  const above = lonLatToLambert93({ lon: origin.lon, lat: origin.lat + halfStepDeg });
  const dx = above.x - below.x;
  const dy = above.y - below.y;

  const convergence = Math.atan2(dx, dy);
  // Longueur au sol de cet arc de méridien : rayon de courbure méridien × angle.
  const sinLat = Math.sin(origin.lat * DEG);
  const meridianRadius = (GRS80_A * (1 - GRS80_E2)) / Math.pow(1 - GRS80_E2 * sinLat * sinLat, 1.5);
  const scaleFactor = Math.hypot(dx, dy) / (meridianRadius * 2 * halfStepDeg * DEG);

  // Rotation de +convergence (sens trigonométrique) puis division par l'échelle.
  const cos = Math.cos(convergence) / scaleFactor;
  const sin = Math.sin(convergence) / scaleFactor;
  // Inverse : rotation de −convergence puis multiplication par l'échelle.
  const invCos = Math.cos(convergence) * scaleFactor;
  const invSin = Math.sin(convergence) * scaleFactor;

  const fromLambert93 = (p: Lambert93Point): LocalPoint => {
    const ex = p.x - originLambert93.x;
    const ny = p.y - originLambert93.y;
    return { x: cos * ex - sin * ny, y: sin * ex + cos * ny };
  };
  const toLambert93Point = (p: LocalPoint): Lambert93Point => ({
    x: originLambert93.x + invCos * p.x + invSin * p.y,
    y: originLambert93.y - invSin * p.x + invCos * p.y,
  });

  return {
    bbox: { ...bbox },
    origin,
    originLambert93,
    convergence,
    scaleFactor,
    fromLonLat: (p) => fromLambert93(lonLatToLambert93(p)),
    toLonLat: (p) => lambert93ToLonLat(toLambert93Point(p)),
    fromLambert93,
    toLambert93: toLambert93Point,
  };
}

/** Emprise de la zone dans son repère local (bords courbes inclus). */
export function localBounds(frame: LocalFrame): LocalBBox {
  return envelope(bboxOutline(frame.bbox).map(frame.fromLonLat));
}

/**
 * Dimensions réelles d'une zone : largeur sur le parallèle central, hauteur sur
 * le méridien central, surface du contour projeté (bords suivis point par point).
 */
export function zoneSize(bbox: GeoBBox): ZoneSize {
  const frame = createLocalFrame(bbox);
  const { west, south, east, north } = bbox;
  const { lon, lat } = frame.origin;
  const westMid = frame.fromLonLat({ lon: west, lat });
  const eastMid = frame.fromLonLat({ lon: east, lat });
  const southMid = frame.fromLonLat({ lon, lat: south });
  const northMid = frame.fromLonLat({ lon, lat: north });

  const outline = bboxOutline(bbox).map(frame.fromLonLat);
  let twiceArea = 0;
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length]!;
    twiceArea += p.x * q.y - q.x * p.y;
  });

  return {
    width: Math.hypot(eastMid.x - westMid.x, eastMid.y - westMid.y),
    height: Math.hypot(northMid.x - southMid.x, northMid.y - southMid.y),
    area: Math.abs(twiceArea) / 2,
  };
}
