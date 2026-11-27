import { describe, expect, it } from 'vitest';
import { bboxCenter, zoneSize } from './localFrame';
import type { GeoBBox, LonLat } from './types';
import {
  DEFAULT_ZONE_SIDE,
  LARGE_ZONE_SIDE,
  ZONE_LIMITS,
  ZONE_MESSAGES,
  adjustmentMessage,
  bboxCorners,
  bboxFromCorners,
  checkZone,
  constrainZone,
  defaultZone,
  describeZoneSize,
  formatArea,
  formatLength,
  formatMeters,
  isInMetropolitanFrance,
  isLargeZone,
  largeZoneNotice,
  moveZone,
  oppositeCorner,
  sameBBox,
  tooLargeMessage,
  tooSmallMessage,
  zoneAround,
} from './zone';

/** Centre de la commune d'Albi selon geo.api.gouv.fr. */
const ALBI_CENTRE: LonLat = { lon: 2.1323, lat: 43.929 };
/** Cathédrale Sainte-Cécile. */
const CATHEDRALE: LonLat = { lon: 2.142778, lat: 43.928611 };
/** Centre historique d'Albi : cathédrale, Berbie, Pont-Vieux, berges du Tarn. */
const VIEIL_ALBI: GeoBBox = { west: 2.136, south: 43.924, east: 2.152, north: 43.934 };
const SAINT_DENIS_REUNION: LonLat = { lon: 55.45, lat: -20.88 };

/** Écart toléré sur les mesures (m). */
const CM = 0.01;

describe('bboxFromCorners / bboxCorners', () => {
  it('accepte les deux coins dans n’importe quel ordre', () => {
    const expected: GeoBBox = { west: 2.1, south: 43.9, east: 2.2, north: 44 };
    expect(bboxFromCorners({ lon: 2.1, lat: 43.9 }, { lon: 2.2, lat: 44 })).toEqual(expected);
    expect(bboxFromCorners({ lon: 2.2, lat: 44 }, { lon: 2.1, lat: 43.9 })).toEqual(expected);
    expect(bboxFromCorners({ lon: 2.1, lat: 44 }, { lon: 2.2, lat: 43.9 })).toEqual(expected);
  });

  it('fait l’aller-retour coins ↔ emprise', () => {
    const corners = bboxCorners(VIEIL_ALBI);
    expect(corners.southWest).toEqual({ lon: VIEIL_ALBI.west, lat: VIEIL_ALBI.south });
    expect(corners.northEast).toEqual({ lon: VIEIL_ALBI.east, lat: VIEIL_ALBI.north });
    expect(bboxFromCorners(corners.northWest, corners.southEast)).toEqual(VIEIL_ALBI);
    expect(bboxFromCorners(corners.southWest, corners.northEast)).toEqual(VIEIL_ALBI);
  });

  it('donne le coin opposé de chaque poignée', () => {
    expect(oppositeCorner('southWest')).toBe('northEast');
    expect(oppositeCorner('northEast')).toBe('southWest');
    expect(oppositeCorner('southEast')).toBe('northWest');
    expect(oppositeCorner('northWest')).toBe('southEast');
  });

  it('compare deux emprises par leurs valeurs', () => {
    expect(sameBBox(VIEIL_ALBI, { ...VIEIL_ALBI })).toBe(true);
    expect(sameBBox(VIEIL_ALBI, { ...VIEIL_ALBI, east: 2.153 })).toBe(false);
    expect(sameBBox(null, null)).toBe(true);
    expect(sameBBox(VIEIL_ALBI, null)).toBe(false);
  });
});

describe('zoneAround / defaultZone', () => {
  it('construit une zone de la taille demandée, mesurée par localFrame', () => {
    const bbox = zoneAround(CATHEDRALE, 1_200, 800);
    const size = zoneSize(bbox);
    expect(Math.abs(size.width - 1_200)).toBeLessThan(CM);
    expect(Math.abs(size.height - 800)).toBeLessThan(CM);
    const centre = bboxCenter(bbox);
    expect(centre.lon).toBeCloseTo(CATHEDRALE.lon, 7);
    expect(centre.lat).toBeCloseTo(CATHEDRALE.lat, 7); // ≈ 1 cm
  });

  it('refuse des dimensions nulles ou négatives', () => {
    expect(() => zoneAround(CATHEDRALE, 0, 100)).toThrow(RangeError);
    expect(() => zoneAround(CATHEDRALE, 100, -5)).toThrow(RangeError);
  });

  it('propose 1 km × 1 km au centre de la commune', () => {
    expect(DEFAULT_ZONE_SIDE).toBe(1_000);
    const bbox = defaultZone(ALBI_CENTRE);
    expect(bbox).not.toBeNull();
    const size = zoneSize(bbox!);
    expect(Math.abs(size.width - 1_000)).toBeLessThan(CM);
    expect(Math.abs(size.height - 1_000)).toBeLessThan(CM);
    expect(bbox!.west).toBeLessThan(ALBI_CENTRE.lon);
    expect(bbox!.east).toBeGreaterThan(ALBI_CENTRE.lon);
    expect(checkZone(bbox!).ok).toBe(true);
  });

  it('borne la zone proposée par les limites', () => {
    const size = zoneSize(defaultZone(ALBI_CENTRE, { minSide: 50, maxSide: 400 })!);
    expect(Math.abs(size.width - 400)).toBeLessThan(CM);
  });

  it('ne propose rien hors de France métropolitaine', () => {
    expect(isInMetropolitanFrance(ALBI_CENTRE)).toBe(true);
    expect(isInMetropolitanFrance(SAINT_DENIS_REUNION)).toBe(false);
    expect(defaultZone(SAINT_DENIS_REUNION)).toBeNull();
  });
});

describe('moveZone', () => {
  it('déplace la zone sans changer ses dimensions réelles', () => {
    const zone = zoneAround(ALBI_CENTRE, ZONE_LIMITS.maxSide, 2_000);
    // Déplacement d'un demi-degré vers le nord : les méridiens se resserrent.
    const target: LonLat = { lon: ALBI_CENTRE.lon + 0.2, lat: ALBI_CENTRE.lat + 0.5 };
    const moved = moveZone(zone, target);
    const size = zoneSize(moved);
    expect(Math.abs(size.width - ZONE_LIMITS.maxSide)).toBeLessThan(CM);
    expect(Math.abs(size.height - 2_000)).toBeLessThan(CM);
    expect(bboxCenter(moved).lon).toBeCloseTo(target.lon, 9);
    expect(checkZone(moved).ok).toBe(true);
  });
});

describe('constrainZone', () => {
  it('garde tel quel un rectangle dans les limites', () => {
    const anchor = { lon: VIEIL_ALBI.west, lat: VIEIL_ALBI.south };
    const moving = { lon: VIEIL_ALBI.east, lat: VIEIL_ALBI.north };
    const result = constrainZone(anchor, moving);
    expect(result.adjustment).toBeNull();
    expect(result.bbox).toEqual(VIEIL_ALBI);
  });

  it('bloque le rectangle à la taille maximale, en gardant le coin fixe', () => {
    // Coin tiré à ~8 km au nord-est.
    const anchor = CATHEDRALE;
    const moving = { lon: CATHEDRALE.lon + 0.1, lat: CATHEDRALE.lat + 0.07 };
    const result = constrainZone(anchor, moving);
    expect(result.adjustment).toBe('reduite');
    expect(result.bbox.west).toBe(anchor.lon);
    expect(result.bbox.south).toBe(anchor.lat);
    const size = zoneSize(result.bbox);
    expect(Math.abs(size.width - ZONE_LIMITS.maxSide)).toBeLessThan(CM);
    expect(Math.abs(size.height - ZONE_LIMITS.maxSide)).toBeLessThan(CM);
    expect(checkZone(result.bbox).ok).toBe(true);
  });

  it('ne réduit que le côté trop long', () => {
    // 600 m vers l'ouest, ~8 km vers le sud.
    const anchor = CATHEDRALE;
    const square600 = zoneAround(CATHEDRALE, 600, 600);
    const moving = { lon: CATHEDRALE.lon - (square600.east - square600.west), lat: CATHEDRALE.lat - 0.07 };
    const result = constrainZone(anchor, moving);
    expect(result.adjustment).toBe('reduite');
    expect(result.bbox.east).toBe(anchor.lon);
    expect(result.bbox.north).toBe(anchor.lat);
    const size = zoneSize(result.bbox);
    // La largeur, mesurée sur le parallèle central, varie à peine quand la hauteur change.
    expect(Math.abs(size.width - 600)).toBeLessThan(0.5);
    expect(Math.abs(size.height - ZONE_LIMITS.maxSide)).toBeLessThan(CM);
  });

  it('agrandit un rectangle trop petit jusqu’à la taille minimale, du côté tiré', () => {
    const anchor = CATHEDRALE;
    const moving = { lon: CATHEDRALE.lon - 0.0001, lat: CATHEDRALE.lat + 0.0001 }; // ≈ 8 m × 11 m
    const result = constrainZone(anchor, moving);
    expect(result.adjustment).toBe('agrandie');
    expect(result.bbox.east).toBe(anchor.lon);
    expect(result.bbox.south).toBe(anchor.lat);
    const size = zoneSize(result.bbox);
    expect(Math.abs(size.width - ZONE_LIMITS.minSide)).toBeLessThan(CM);
    expect(Math.abs(size.height - ZONE_LIMITS.minSide)).toBeLessThan(CM);
  });

  it('donne la taille minimale à un simple clic (rectangle plat)', () => {
    const result = constrainZone(CATHEDRALE, CATHEDRALE);
    expect(result.adjustment).toBe('agrandie');
    const size = zoneSize(result.bbox);
    expect(Math.abs(size.width - ZONE_LIMITS.minSide)).toBeLessThan(CM);
    expect(Math.abs(size.height - ZONE_LIMITS.minSide)).toBeLessThan(CM);
  });

  it('respecte des limites personnalisées', () => {
    const limits = { minSide: 200, maxSide: 500 };
    const result = constrainZone(CATHEDRALE, { lon: CATHEDRALE.lon + 0.05, lat: CATHEDRALE.lat + 0.05 }, limits);
    const size = zoneSize(result.bbox);
    expect(Math.abs(size.width - 500)).toBeLessThan(CM);
    expect(checkZone(result.bbox, limits).ok).toBe(true);
  });

  it('rend le rectangle tel quel hors de France métropolitaine', () => {
    const moving = { lon: SAINT_DENIS_REUNION.lon + 0.5, lat: SAINT_DENIS_REUNION.lat + 0.5 };
    const result = constrainZone(SAINT_DENIS_REUNION, moving);
    expect(result.adjustment).toBeNull();
    expect(result.bbox).toEqual(bboxFromCorners(SAINT_DENIS_REUNION, moving));
  });
});

describe('checkZone', () => {
  it('accepte le centre historique d’Albi et donne ses dimensions', () => {
    const check = checkZone(VIEIL_ALBI);
    expect(check.ok).toBe(true);
    expect(check.problem).toBeNull();
    expect(check.message).toBeNull();
    expect(check.size).toEqual(zoneSize(VIEIL_ALBI));
    // ≈ 1 283 m × 1 112 m.
    expect(check.size!.width).toBeGreaterThan(1_250);
    expect(check.size!.width).toBeLessThan(1_320);
    expect(check.size!.height).toBeGreaterThan(1_080);
    expect(check.size!.height).toBeLessThan(1_140);
  });

  it('refuse une zone trop grande', () => {
    const check = checkZone(zoneAround(CATHEDRALE, 6_100, 1_000));
    expect(check.ok).toBe(false);
    expect(check.problem).toBe('trop-grande');
    expect(check.message).toBe(tooLargeMessage());
    expect(check.size).not.toBeNull();
  });

  it('refuse une zone trop petite', () => {
    const check = checkZone(zoneAround(CATHEDRALE, 1_000, 90));
    expect(check.ok).toBe(false);
    expect(check.problem).toBe('trop-petite');
    expect(check.message).toBe(tooSmallMessage());
  });

  it('tolère quelques centimètres autour des limites', () => {
    expect(checkZone(zoneAround(CATHEDRALE, 3_000.3, 99.7)).ok).toBe(true);
  });

  it('refuse une zone hors de France métropolitaine ou mal formée', () => {
    const reunion = bboxFromCorners(SAINT_DENIS_REUNION, { lon: 55.46, lat: -20.87 });
    expect(checkZone(reunion)).toMatchObject({ ok: false, problem: 'hors-france', message: ZONE_MESSAGES.horsFrance });
    const reversed: GeoBBox = { west: 2.2, south: 43.9, east: 2.1, north: 44 };
    expect(checkZone(reversed)).toMatchObject({ ok: false, problem: 'invalide', message: ZONE_MESSAGES.invalide });
    expect(checkZone({ ...VIEIL_ALBI, east: Number.NaN }).problem).toBe('invalide');
  });
});

describe('textes', () => {
  const NBSP = String.fromCharCode(0x00a0);

  it('écrit les longueurs en français', () => {
    expect(formatLength(100)).toBe(`100${NBSP}m`);
    expect(formatLength(3_000)).toBe(`3${NBSP}km`);
    expect(formatLength(1_250)).toBe(`1,25${NBSP}km`);
    expect(formatMeters(1_283.4)).toBe(`1${NBSP}283${NBSP}m`);
  });

  it('écrit les surfaces en m², km² et hectares', () => {
    expect(formatArea(85_000)).toBe(`85${NBSP}000${NBSP}m² (8,5${NBSP}ha)`);
    expect(formatArea(1_000_000)).toBe(`1,00${NBSP}km² (100${NBSP}ha)`);
    expect(formatArea(999_999.7)).toBe(`1,00${NBSP}km² (100${NBSP}ha)`);
  });

  it('résume les dimensions', () => {
    expect(describeZoneSize({ width: 1_000, height: 800.4, area: 800_400 })).toBe(`1${NBSP}000${NBSP}m × 800${NBSP}m`);
  });

  it('explique les limites', () => {
    expect(tooLargeMessage()).toBe(`La zone est trop grande : chaque côté doit mesurer au plus 6${NBSP}km.`);
    expect(tooSmallMessage()).toBe(`La zone est trop petite : chaque côté doit mesurer au moins 100${NBSP}m.`);
    expect(adjustmentMessage('reduite')).toContain(`6${NBSP}km`);
    expect(adjustmentMessage('agrandie')).toContain(`100${NBSP}m`);
    expect(adjustmentMessage(null)).toBeNull();
  });
});

describe('limites de 6 km et grandes zones', () => {
  it('permet de 100 m à 6 km de côté ; au-delà de 3 km, la zone est « grande »', () => {
    expect(ZONE_LIMITS).toEqual({ minSide: 100, maxSide: 6_000 });
    expect(LARGE_ZONE_SIDE).toBe(3_000);
  });

  it('accepte une zone de 6 km × 6 km (à la tolérance d’affichage près), refuse au-delà', () => {
    expect(checkZone(zoneAround(CATHEDRALE, 6_000, 6_000)).ok).toBe(true);
    expect(checkZone(zoneAround(CATHEDRALE, 6_000.4, 5_000)).ok).toBe(true);
    expect(checkZone(zoneAround(CATHEDRALE, 6_001, 5_000)).problem).toBe('trop-grande');
    expect(checkZone(zoneAround(CATHEDRALE, 4_000, 6_200)).problem).toBe('trop-grande');
  });

  it('bloque le tracé à 6 km de côté', () => {
    const anchor = CATHEDRALE;
    const far = { lon: anchor.lon + 0.2, lat: anchor.lat + 0.2 };
    const { bbox, adjustment } = constrainZone(anchor, far);
    expect(adjustment).toBe('reduite');
    const size = zoneSize(bbox);
    expect(Math.abs(size.width - 6_000)).toBeLessThan(CM);
    expect(Math.abs(size.height - 6_000)).toBeLessThan(CM);
  });

  it('une zone de 3 km ou moins n’est pas grande ; au-delà, la carte prévient', () => {
    const small = zoneSize(zoneAround(CATHEDRALE, 3_000, 3_000));
    const tolerated = zoneSize(zoneAround(CATHEDRALE, 3_000.4, 1_000));
    const large = zoneSize(zoneAround(CATHEDRALE, 1_000, 3_100));
    expect(isLargeZone(small)).toBe(false);
    expect(isLargeZone(tolerated)).toBe(false);
    expect(isLargeZone(large)).toBe(true);
    expect(largeZoneNotice(small)).toBeNull();
    expect(largeZoneNotice(null)).toBeNull();
    expect(largeZoneNotice(large)).toBe(ZONE_MESSAGES.grandeZone);
    expect(ZONE_MESSAGES.grandeZone).toMatch(/premier chargement prendra environ 1 minute/);
  });

  it('la zone proposée reste de 1 km × 1 km', () => {
    const size = zoneSize(defaultZone(CATHEDRALE)!);
    expect(Math.abs(size.width - DEFAULT_ZONE_SIDE)).toBeLessThan(CM);
    expect(DEFAULT_ZONE_SIDE).toBe(1_000);
  });
});
