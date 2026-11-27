/**
 * Réponses Overpass enregistrées, réduites, pour les tests (sans réseau).
 *
 * Tirées de la réponse réelle pour le centre d'Albi (novembre 2026) : mêmes identifiants
 * et mêmes étiquettes que dans OSM, géométrie simplifiée à quelques nœuds pour que les
 * résultats attendus se vérifient à la main. Format : `out body; >; out skel qt;`.
 *
 * Zone de test `ZONE_ALBI` : environ 400 m × 445 m autour du Pont-Vieux.
 * Le Tarn la traverse d'ouest en est, entre les latitudes 43,9284 et 43,9301.
 */
import type { GeoBBox } from '../../geo/types';

export const ZONE_ALBI: GeoBBox = { west: 2.14, south: 43.927, east: 2.145, north: 43.931 };

type Element = Record<string, unknown>;

const node = (id: number, lat: number, lon: number, tags?: Record<string, string>): Element =>
  tags === undefined ? { type: 'node', id, lat, lon } : { type: 'node', id, lat, lon, tags };
const way = (id: number, nodes: number[], tags?: Record<string, string>): Element =>
  tags === undefined ? { type: 'way', id, nodes } : { type: 'way', id, nodes, tags };

/**
 * Le Tarn : relation multipolygone 1364862, en plusieurs morceaux.
 *
 * Anneau extérieur (une bande ouest-est qui déborde des deux côtés de la zone) en trois
 * chemins, dans le désordre, dont un à l'envers et un sans rôle :
 * - 94088009 : rive sud, d'ouest en est (S1 → S4) ;
 * - 94088010 : bout est puis début de la rive nord, saisi à l'envers (N2 → N1 → S4) ;
 * - 94088011 : rive nord, d'est en ouest, puis bout ouest (N2 → N3 → N4 → S1), sans rôle.
 * Îlot 591020267 : entièrement dans la zone, un chemin fermé.
 * Îlot 94088018 + 94088008 : à cheval sur la limite est de la zone, en deux chemins.
 */
const TARN_NODES: Element[] = [
  node(101, 43.9285, 2.138), // S1
  node(102, 43.9284, 2.141), // S2
  node(103, 43.9286, 2.144), // S3
  node(104, 43.9287, 2.147), // S4
  node(105, 43.9301, 2.147), // N1
  node(106, 43.93, 2.144), // N2
  node(107, 43.9299, 2.141), // N3
  node(108, 43.93, 2.138), // N4
  // Îlot intérieur.
  node(111, 43.9291, 2.1415),
  node(112, 43.929, 2.1425),
  node(113, 43.9293, 2.143),
  node(114, 43.9294, 2.142),
  // Îlot coupé par la limite est (longitude 2,145).
  node(121, 43.9292, 2.1445),
  node(122, 43.9291, 2.1455),
  node(123, 43.9293, 2.1458),
  node(124, 43.9296, 2.1452),
];

export const TARN_RELATION: Element = {
  type: 'relation',
  id: 1364862,
  members: [
    { type: 'way', ref: 94088018, role: 'inner' },
    { type: 'way', ref: 94088010, role: 'outer' },
    { type: 'way', ref: 591020267, role: 'inner' },
    { type: 'way', ref: 94088009, role: 'outer' },
    { type: 'way', ref: 94088008, role: 'inner' },
    { type: 'way', ref: 94088011, role: '' },
  ],
  tags: { natural: 'water', type: 'multipolygon', water: 'river' },
};

const TARN_WAYS: Element[] = [
  way(94088009, [101, 102, 103, 104]),
  way(94088010, [106, 105, 104]),
  way(94088011, [106, 107, 108, 101]),
  way(591020267, [111, 112, 113, 114, 111]),
  way(94088018, [121, 122, 123]),
  way(94088008, [123, 124, 121]),
];

/** Réponse complète de la zone de test. */
export const RESPONSE_ALBI = {
  version: 0.6,
  generator: 'Overpass API 0.7.62.11 87bfad18',
  osm3s: {
    timestamp_osm_base: '2026-11-27T18:00:02Z',
    copyright:
      'The data included in this document is from www.openstreetmap.org. The data is made available under ODbL.',
  },
  elements: [
    // --- out body : objets trouvés, avec étiquettes ---
    // Arbres : deux dans la zone (dont un avec hauteur), un au nord, hors zone.
    node(2663757933, 43.928, 2.1427529, { natural: 'tree' }),
    node(2663757938, 43.928068, 2.1427951, { natural: 'tree', source: 'Bing', height: '12 m' }),
    node(2604252573, 43.9315, 2.1458641, { natural: 'tree' }),
    // Pont Vieux : pont, 1 voie, traverse le Tarn du sud au nord.
    way(34007318, [201, 202], {
      bicycle: 'yes',
      bridge: 'yes',
      highway: 'tertiary',
      lanes: '1',
      layer: '1',
      name: 'Pont Vieux',
      oneway: 'yes',
      surface: 'sett',
      wikidata: 'Q3396772',
    }),
    // Rue qui sort de la zone par l'ouest puis y revient : deux morceaux.
    way(35000001, [211, 212, 213, 214], { highway: 'residential', name: 'Rue de la Visitation' }),
    // Escalier couvert.
    way(653712359, [221, 222], { handrail: 'yes', highway: 'steps', step_count: '19', tunnel: 'yes' }),
    // Parvis : largeur avec virgule décimale.
    way(1437022380, [231, 232], { highway: 'footway', name: "parvis de l'église", width: '3,5' }),
    // Ignorés : ascenseur, place piétonne en surface.
    way(1000000001, [241, 242], { highway: 'elevator' }),
    way(1000000002, [251, 252, 253, 251], { area: 'yes', highway: 'pedestrian', name: 'Place Savène' }),
    // Le Tarn en ligne : déborde des deux côtés.
    way(322969627, [261, 262, 263], {
      boundary: 'political',
      name: 'Le Tarn',
      note: 'FIXME approximation',
      waterway: 'river',
    }),
    // Ruisseau qui finit dans la zone.
    way(382641380, [271, 272], { name: 'Ruisseau de Caussels', waterway: 'stream' }),
    // Bassin : surface d'eau en chemin fermé.
    way(260816265, [281, 282, 283, 284, 281], { landuse: 'basin', natural: 'water', water: 'pond' }),
    // Parc qui déborde au sud de la zone.
    way(38880845, [291, 292, 293, 294, 291], { leisure: 'park', name: 'Jardin National' }),
    // Pelouse entièrement dans la zone.
    way(1000000003, [301, 302, 303, 301], { landuse: 'grass' }),
    TARN_RELATION,
    // --- > ; out skel qt : nœuds et chemins membres, sans étiquettes ---
    ...TARN_WAYS,
    ...TARN_NODES,
    node(201, 43.9275, 2.1418),
    node(202, 43.9305, 2.1424),
    node(211, 43.9275, 2.1405),
    node(212, 43.9278, 2.1395),
    node(213, 43.9281, 2.1395),
    node(214, 43.9283, 2.1405),
    node(221, 43.9276, 2.1430),
    node(222, 43.9277, 2.1431),
    node(231, 43.9279, 2.1426),
    node(232, 43.9279, 2.1429),
    node(241, 43.9278, 2.1433),
    node(242, 43.9278, 2.1434),
    node(251, 43.9306, 2.1430),
    node(252, 43.9306, 2.1435),
    node(253, 43.9308, 2.1432),
    node(261, 43.9292, 2.137),
    node(262, 43.92925, 2.1425),
    node(263, 43.9294, 2.148),
    node(271, 43.9320, 2.1440),
    node(272, 43.9301, 2.1440),
    node(281, 43.9304, 2.1405),
    node(282, 43.9304, 2.1407),
    node(283, 43.9306, 2.1407),
    node(284, 43.9306, 2.1405),
    node(291, 43.9265, 2.1435),
    node(292, 43.9265, 2.1445),
    node(293, 43.9274, 2.1445),
    node(294, 43.9274, 2.1435),
    node(301, 43.9279, 2.1410),
    node(302, 43.9279, 2.1414),
    node(303, 43.9282, 2.1412),
  ],
};

/** Même zone, mais un membre de la relation du Tarn manque : l'anneau extérieur reste ouvert. */
export const RESPONSE_TARN_INCOMPLETE = {
  version: 0.6,
  elements: [TARN_RELATION, ...TARN_WAYS.filter((w) => w.id !== 94088010), ...TARN_NODES],
};

/** Réponse d'Overpass quand la requête dépasse son délai : HTTP 200, mais tronquée. */
export const RESPONSE_RUNTIME_ERROR = {
  version: 0.6,
  elements: [],
  remark: 'runtime error: Query timed out in "query" at line 3 after 91 seconds.',
};
