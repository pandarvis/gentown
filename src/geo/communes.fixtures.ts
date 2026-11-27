/**
 * Réponses réalistes de https://geo.api.gouv.fr, relevées en novembre 2026,
 * pour les tests (aucun appel réseau réel dans les tests).
 */

function bboxPolygon(minLon: number, minLat: number, maxLon: number, maxLat: number) {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLon, minLat],
        [maxLon, minLat],
        [maxLon, maxLat],
        [minLon, maxLat],
        [minLon, minLat],
      ],
    ],
  };
}

/** GET /communes?nom=alb&fields=…&boost=population&limit=8 */
export const RESPONSE_ALB = [
  {
    nom: 'Albi',
    code: '81004',
    codesPostaux: ['81000'],
    codeDepartement: '81',
    centre: { type: 'Point', coordinates: [2.1323, 43.929] },
    bbox: bboxPolygon(2.052789, 43.888476, 2.211823, 43.96959),
    population: 51290,
    _score: 0.2957134954833219,
    departement: { code: '81', nom: 'Tarn' },
  },
  {
    nom: 'Albert',
    code: '80016',
    codesPostaux: ['80300'],
    codeDepartement: '80',
    centre: { type: 'Point', coordinates: [2.6515, 50.0035] },
    bbox: bboxPolygon(2.610784, 49.981391, 2.692278, 50.025706),
    population: 9521,
    _score: 0.21407123893733157,
    departement: { code: '80', nom: 'Somme' },
  },
  {
    nom: 'Albias',
    code: '82002',
    codesPostaux: ['82350'],
    codeDepartement: '82',
    centre: { type: 'Point', coordinates: [1.4508, 44.0845] },
    bbox: bboxPolygon(1.405862, 44.057568, 1.495795, 44.111428),
    population: 3240,
    _score: 0.20179431075218554,
    departement: { code: '82', nom: 'Tarn-et-Garonne' },
  },
  {
    nom: 'Albine',
    code: '81005',
    codesPostaux: ['81240'],
    codeDepartement: '81',
    centre: { type: 'Point', coordinates: [2.5299, 43.4478] },
    bbox: bboxPolygon(2.494377, 43.420354, 2.565445, 43.475218),
    population: 512,
    _score: 0.1964621247803533,
    departement: { code: '81', nom: 'Tarn' },
  },
];

/** GET /communes?nom=saint-martin&… : plusieurs communes homonymes. */
export const RESPONSE_SAINT_MARTIN = [
  {
    nom: 'Saint-Martin',
    code: '97801',
    codesPostaux: ['97150'],
    codeDepartement: '978',
    centre: { type: 'Point', coordinates: [-63.062, 18.0855] },
    bbox: bboxPolygon(-63.15332, 18.045903, -62.970711, 18.125195),
    population: 31160,
    departement: { code: '978', nom: 'Saint-Martin' },
  },
  {
    nom: 'Saint-Martin',
    code: '65392',
    codesPostaux: ['65360'],
    codeDepartement: '65',
    centre: { type: 'Point', coordinates: [0.0667, 43.1683] },
    bbox: bboxPolygon(0.037754, 43.148356, 0.095712, 43.188148),
    population: 436,
    departement: { code: '65', nom: 'Hautes-Pyrénées' },
  },
  {
    nom: 'Saint-Martin',
    code: '32389',
    codesPostaux: ['32300'],
    codeDepartement: '32',
    centre: { type: 'Point', coordinates: [0.3758, 43.5096] },
    bbox: bboxPolygon(0.349974, 43.49284, 0.401575, 43.526263),
    population: 434,
    departement: { code: '32', nom: 'Gers' },
  },
  {
    nom: 'Saint-Martin',
    code: '67426',
    codesPostaux: ['67220'],
    codeDepartement: '67',
    centre: { type: 'Point', coordinates: [7.2846, 48.3506] },
    bbox: bboxPolygon(7.263145, 48.339971, 7.306007, 48.361286),
    population: 374,
    departement: { code: '67', nom: 'Bas-Rhin' },
  },
];

/** GET /communes/81004?fields=…,contour (contour simplifié pour le test). */
export const RESPONSE_ALBI_DETAIL = {
  ...RESPONSE_ALB[0],
  contour: {
    type: 'Polygon',
    coordinates: [
      [
        [2.117258, 43.897583],
        [2.211823, 43.92],
        [2.15, 43.96959],
        [2.052789, 43.93],
        [2.117258, 43.897583],
      ],
    ],
  },
};
