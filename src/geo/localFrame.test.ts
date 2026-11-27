import { describe, expect, it } from 'vitest';
import {
  assertValidBBox,
  bboxCenter,
  bboxToLambert93,
  createLocalFrame,
  lambert93ToLonLat,
  lonLatToLambert93,
  localBounds,
  zoneSize,
} from './localFrame';
import type { GeoBBox, LonLat } from './types';

/*
 * Valeurs de référence calculées avec PROJ 9 (pyproj, EPSG:4326 → EPSG:2154 et géodésiques
 * GRS80 de Karney), une implémentation indépendante de proj4js.
 * Cathédrale Sainte-Cécile d'Albi : 43°55′43″ N, 2°08′34″ E (Wikipédia).
 */
const CATHEDRALE: LonLat = { lon: 2.142778, lat: 43.928611 };
const CATHEDRALE_L93 = { x: 631160.7247, y: 6314774.4492 };
const PONT_VIEUX: LonLat = { lon: 2.1447, lat: 43.9306 };
/** Distance géodésique cathédrale – Pont-Vieux : 269,557 m. */
const CATHEDRALE_PONT_VIEUX_M = 269.557;
/** Points à 1 000,000 m de la cathédrale (géodésique), plein est, plein nord, au nord-est. */
const KM_EAST: LonLat = { lon: 2.155230943201504, lat: 43.9286103214636 };
const KM_NORTH: LonLat = { lon: 2.142778, lat: 43.93761101417294 };
const KM_NORTH_EAST: LonLat = { lon: 2.1515844996147684, lat: 43.93497463320918 };

/** Zone d'Albi : vieille ville et berges du Tarn. */
const ALBI: GeoBBox = { west: 2.12, south: 43.91, east: 2.17, north: 43.94 };
/** Zone de Brest, loin du méridien 3° E : forte convergence (≈ 5,4°). */
const BREST: GeoBBox = { west: -4.51, south: 48.37, east: -4.46, north: 48.41 };

const CM = 0.01;
const MM = 0.001;

/** Écart en mètres au sol entre deux positions WGS84 proches (approximation locale). */
function lonLatGapMeters(a: LonLat, b: LonLat): number {
  const metersPerDegLat = 111_132;
  const metersPerDegLon = metersPerDegLat * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((a.lon - b.lon) * metersPerDegLon, (a.lat - b.lat) * metersPerDegLat);
}

describe('lonLatToLambert93 / lambert93ToLonLat', () => {
  it('place la cathédrale Sainte-Cécile comme PROJ (à 1 cm près)', () => {
    const p = lonLatToLambert93(CATHEDRALE);
    expect(Math.abs(p.x - CATHEDRALE_L93.x)).toBeLessThan(CM);
    expect(Math.abs(p.y - CATHEDRALE_L93.y)).toBeLessThan(CM);
  });

  it.each([
    [{ lon: 3, lat: 46.5 }, { x: 700000, y: 6600000 }], // origine de la projection
    [{ lon: 2.1, lat: 43.9 }, { x: 627689.3445, y: 6311633.6881 }],
    [{ lon: -4.4861, lat: 48.3904 }, { x: 146632.9785, y: 6836262.3267 }], // Brest
    [{ lon: 7.75, lat: 48.58 }, { x: 1050163.9436, y: 6841622.7155 }], // Strasbourg
  ])('convertit %o comme PROJ', (lonLat, expected) => {
    const p = lonLatToLambert93(lonLat);
    expect(Math.abs(p.x - expected.x)).toBeLessThan(CM);
    expect(Math.abs(p.y - expected.y)).toBeLessThan(CM);
  });

  it('revient sur la cathédrale depuis ses coordonnées Lambert-93', () => {
    const back = lambert93ToLonLat(CATHEDRALE_L93);
    expect(lonLatGapMeters(back, CATHEDRALE)).toBeLessThan(CM);
  });
});

describe('assertValidBBox', () => {
  it('accepte une zone française', () => {
    expect(() => assertValidBBox(ALBI)).not.toThrow();
  });

  it.each([
    ['côtés inversés est-ouest', { west: 2.17, south: 43.91, east: 2.12, north: 43.94 }],
    ['côtés inversés nord-sud', { west: 2.12, south: 43.94, east: 2.17, north: 43.91 }],
    ['zone vide', { west: 2.12, south: 43.91, east: 2.12, north: 43.94 }],
    ['valeur non numérique', { west: Number.NaN, south: 43.91, east: 2.17, north: 43.94 }],
    ['hors de France (Réunion)', { west: 55.2, south: -21.4, east: 55.8, north: -20.9 }],
    ['hors de France (Londres)', { west: -0.2, south: 51.45, east: 0, north: 51.6 }],
  ])('refuse une emprise invalide : %s', (_label, bbox) => {
    expect(() => assertValidBBox(bbox)).toThrow(RangeError);
    expect(() => createLocalFrame(bbox)).toThrow(RangeError);
  });
});

describe('createLocalFrame', () => {
  const frame = createLocalFrame(ALBI);

  it('a pour origine le centre de la zone', () => {
    expect(frame.origin).toEqual(bboxCenter(ALBI));
    expect(frame.origin.lon).toBeCloseTo(2.145, 12);
    expect(frame.origin.lat).toBeCloseTo(43.925, 12);
    const o = frame.fromLonLat(frame.origin);
    expect(Math.abs(o.x)).toBeLessThan(MM);
    expect(Math.abs(o.y)).toBeLessThan(MM);
  });

  it('copie la zone, sans garder de référence vers l’objet reçu', () => {
    const bbox = { ...ALBI };
    const f = createLocalFrame(bbox);
    expect(f.bbox).toEqual(ALBI);
    expect(f.bbox).not.toBe(bbox);
  });

  it('mesure la convergence et l’échelle de Lambert-93 comme PROJ', () => {
    // PROJ, à la cathédrale : convergence 0,622°, facteur d'échelle 1,0000542.
    const atCathedrale = createLocalFrame({
      west: CATHEDRALE.lon - 0.01,
      south: CATHEDRALE.lat - 0.01,
      east: CATHEDRALE.lon + 0.01,
      north: CATHEDRALE.lat + 0.01,
    });
    expect((atCathedrale.convergence * 180) / Math.PI).toBeCloseTo(0.622, 3);
    expect(atCathedrale.scaleFactor).toBeCloseTo(1.0000541637, 8);
  });

  describe('orientation des axes', () => {
    it('un point au nord a un y positif et un x nul', () => {
      const p = frame.fromLonLat({ lon: frame.origin.lon, lat: frame.origin.lat + 0.005 });
      expect(p.y).toBeGreaterThan(500);
      expect(Math.abs(p.x)).toBeLessThan(MM);
    });

    it('un point à l’est a un x positif et un y quasi nul', () => {
      const p = frame.fromLonLat({ lon: frame.origin.lon + 0.005, lat: frame.origin.lat });
      expect(p.x).toBeGreaterThan(300);
      // Le parallèle est une courbe : il s'écarte de la tangente de quelques centimètres.
      expect(Math.abs(p.y)).toBeLessThan(0.05);
    });

    it('un point au sud-ouest a x et y négatifs', () => {
      const p = frame.fromLonLat({ lon: ALBI.west, lat: ALBI.south });
      expect(p.x).toBeLessThan(0);
      expect(p.y).toBeLessThan(0);
    });

    it('aligne y sur le nord vrai même loin du méridien 3° E (Brest)', () => {
      const brest = createLocalFrame(BREST);
      // Brest est à l'ouest de 3° E, comme Albi : même signe, mais 5,43° (PROJ).
      expect((brest.convergence * 180) / Math.PI).toBeCloseTo(5.43, 2);
      const north = brest.fromLonLat({ lon: brest.origin.lon, lat: brest.origin.lat + 0.01 });
      expect(Math.abs(north.x)).toBeLessThan(MM);
      expect(north.y).toBeGreaterThan(1000);
    });
  });

  describe('distances réelles', () => {
    it.each([
      ['plein est', KM_EAST],
      ['plein nord', KM_NORTH],
      ['au nord-est', KM_NORTH_EAST],
    ])('mesure 1 km %s à 1 cm près', (_label, target) => {
      const a = frame.fromLonLat(CATHEDRALE);
      const b = frame.fromLonLat(target);
      expect(Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - 1000)).toBeLessThan(CM);
    });

    it('mesure la distance cathédrale – Pont-Vieux (269,557 m) à 1 cm près', () => {
      const a = frame.fromLonLat(CATHEDRALE);
      const b = frame.fromLonLat(PONT_VIEUX);
      expect(Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - CATHEDRALE_PONT_VIEUX_M)).toBeLessThan(CM);
    });

    it('donne le nord-est de la cathédrale à 45° (à 0,01° près)', () => {
      const a = frame.fromLonLat(CATHEDRALE);
      const b = frame.fromLonLat(KM_NORTH_EAST);
      const azimuthDeg = (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI;
      expect(azimuthDeg).toBeCloseTo(45, 2);
    });

    it('garde les distances justes à Brest malgré la convergence', () => {
      const brest = createLocalFrame(BREST);
      const a = brest.fromLonLat({ lon: -4.4861, lat: 48.3904 });
      // 0,009° de latitude ≈ 1 000,2 m à cette latitude : on compare au méridien local.
      const b = brest.fromLonLat({ lon: -4.4861, lat: 48.3994 });
      expect(Math.abs(b.x - a.x)).toBeLessThan(0.05);
      expect(b.y - a.y).toBeGreaterThan(999.5);
      expect(b.y - a.y).toBeLessThan(1001);
    });
  });

  describe('aller-retour sans dérive (< 1 cm)', () => {
    const samples: LonLat[] = [
      CATHEDRALE,
      PONT_VIEUX,
      { lon: ALBI.west, lat: ALBI.south },
      { lon: ALBI.east, lat: ALBI.north },
      { lon: ALBI.west, lat: ALBI.north },
      { lon: ALBI.east, lat: ALBI.south },
    ];

    it.each(samples)('WGS84 → local → WGS84 : %o', (p) => {
      const back = frame.toLonLat(frame.fromLonLat(p));
      expect(lonLatGapMeters(back, p)).toBeLessThan(CM);
    });

    it.each(samples)('local → WGS84 → local : %o', (p) => {
      const local = frame.fromLonLat(p);
      const again = frame.fromLonLat(frame.toLonLat(local));
      expect(Math.hypot(again.x - local.x, again.y - local.y)).toBeLessThan(CM);
    });

    it('Lambert-93 → local → Lambert-93, répété 1 000 fois', () => {
      let p = CATHEDRALE_L93;
      for (let i = 0; i < 1000; i++) p = frame.toLambert93(frame.fromLambert93(p));
      expect(Math.abs(p.x - CATHEDRALE_L93.x)).toBeLessThan(MM);
      expect(Math.abs(p.y - CATHEDRALE_L93.y)).toBeLessThan(MM);
    });

    it('WGS84 → local → WGS84, répété 100 fois', () => {
      let p = PONT_VIEUX;
      for (let i = 0; i < 100; i++) p = frame.toLonLat(frame.fromLonLat(p));
      expect(lonLatGapMeters(p, PONT_VIEUX)).toBeLessThan(CM);
    });
  });

  it('donne la même position depuis WGS84 ou depuis Lambert-93', () => {
    const viaLonLat = frame.fromLonLat(CATHEDRALE);
    const viaLambert = frame.fromLambert93(CATHEDRALE_L93);
    expect(Math.hypot(viaLonLat.x - viaLambert.x, viaLonLat.y - viaLambert.y)).toBeLessThan(CM);
    const l93 = frame.toLambert93(viaLonLat);
    expect(Math.abs(l93.x - CATHEDRALE_L93.x)).toBeLessThan(CM);
    expect(Math.abs(l93.y - CATHEDRALE_L93.y)).toBeLessThan(CM);
  });
});

describe('zoneSize', () => {
  it('mesure la zone d’Albi comme les géodésiques de PROJ', () => {
    // PROJ : 4 015,358 m sur le parallèle central, 3 333,323 m sur le méridien central,
    // 13,384 km² pour le quadrilatère géodésique.
    const size = zoneSize(ALBI);
    expect(Math.abs(size.width - 4015.358)).toBeLessThan(CM);
    expect(Math.abs(size.height - 3333.323)).toBeLessThan(CM);
    expect(Math.abs(size.area - 13_384_486) / 13_384_486).toBeLessThan(1e-4);
  });

  it('donne une surface proche de largeur × hauteur', () => {
    const size = zoneSize(ALBI);
    expect(size.area / (size.width * size.height)).toBeCloseTo(1, 3);
  });

  it('refuse une emprise invalide', () => {
    expect(() => zoneSize({ west: 1, south: 2, east: 0, north: 3 })).toThrow(RangeError);
  });
});

describe('bboxToLambert93', () => {
  const l93 = bboxToLambert93(ALBI);

  it('contient toute la zone, coins et milieux des bords', () => {
    const { west, south, east, north } = ALBI;
    const center = bboxCenter(ALBI);
    const borderPoints: LonLat[] = [
      { lon: west, lat: south },
      { lon: east, lat: south },
      { lon: east, lat: north },
      { lon: west, lat: north },
      { lon: center.lon, lat: south },
      { lon: center.lon, lat: north },
      { lon: west, lat: center.lat },
      { lon: east, lat: center.lat },
      CATHEDRALE,
    ];
    for (const p of borderPoints) {
      const q = lonLatToLambert93(p);
      expect(q.x).toBeGreaterThanOrEqual(l93.minX);
      expect(q.x).toBeLessThanOrEqual(l93.maxX);
      expect(q.y).toBeGreaterThanOrEqual(l93.minY);
      expect(q.y).toBeLessThanOrEqual(l93.maxY);
    }
  });

  it('reste serrée autour de la zone (quelques dizaines de mètres de marge au plus)', () => {
    const size = zoneSize(ALBI);
    const width = l93.maxX - l93.minX;
    const height = l93.maxY - l93.minY;
    // La zone est tournée de 0,6° dans le quadrillage : l'emprise déborde un peu.
    expect(width).toBeGreaterThan(size.width);
    expect(width).toBeLessThan(size.width + 50);
    expect(height).toBeGreaterThan(size.height);
    expect(height).toBeLessThan(size.height + 50);
  });

  it('refuse une emprise invalide', () => {
    expect(() => bboxToLambert93({ west: 1, south: 2, east: 0, north: 3 })).toThrow(RangeError);
  });
});

describe('localBounds', () => {
  it('encadre la zone autour de l’origine', () => {
    const frame = createLocalFrame(ALBI);
    const bounds = localBounds(frame);
    const size = zoneSize(ALBI);
    expect(bounds.minX).toBeLessThan(0);
    expect(bounds.minY).toBeLessThan(0);
    expect(bounds.maxX).toBeGreaterThan(0);
    expect(bounds.maxY).toBeGreaterThan(0);
    // Le bord sud est plus long que le parallèle central (≈ 1,05 m ici) : les méridiens convergent.
    expect(bounds.maxX - bounds.minX).toBeGreaterThanOrEqual(size.width);
    expect(bounds.maxX - bounds.minX).toBeLessThan(size.width + 1.5);
    expect(bounds.maxY - bounds.minY).toBeGreaterThanOrEqual(size.height - CM);
    expect(bounds.maxY - bounds.minY).toBeLessThan(size.height + 1);
  });
});
