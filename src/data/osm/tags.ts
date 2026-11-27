/**
 * Lecture des étiquettes OSM : quelle catégorie, quel type, quelle largeur.
 *
 * Module pur : il ne regarde que les étiquettes, jamais la géométrie.
 */
import type { OsmTags, VegetationType, WidthSource } from './types';

// --- Routes --------------------------------------------------------------------------

/**
 * Largeur totale estimée par type de voie (`highway`), en mètres, quand ni `width`
 * ni `lanes` ne sont renseignés. Valeurs moyennes pour une ville française, chaussée
 * seule (sans trottoirs, souvent cartographiés à part en `footway`) :
 * - grands axes : 2 × 3,5 m de voies (autoroutes et voies rapides sont en général
 *   saisies par sens de circulation, d'où une seule chaussée par chemin) ;
 * - rues de centre ancien : 4 à 5 m, souvent sans marquage ;
 * - chemins piétons, pistes cyclables : 1,5 à 2,5 m.
 * Un type absent de la table prend `DEFAULT_ROAD_WIDTH`.
 */
export const ROAD_WIDTHS: Readonly<Record<string, number>> = {
  motorway: 10,
  trunk: 9,
  primary: 8,
  secondary: 7,
  tertiary: 6,
  motorway_link: 5,
  trunk_link: 5,
  primary_link: 5,
  secondary_link: 5,
  tertiary_link: 4.5,
  unclassified: 5,
  residential: 5,
  road: 5,
  living_street: 4,
  pedestrian: 5,
  service: 3.5,
  busway: 3.5,
  track: 3,
  cycleway: 2,
  footway: 2,
  bridleway: 2,
  steps: 2,
  path: 1.5,
};

/** Largeur d'un type de voie inconnu de `ROAD_WIDTHS`, en mètres. */
export const DEFAULT_ROAD_WIDTH = 4;

/** Largeur d'une voie de circulation, pour `lanes=*` (m). Voies urbaines françaises : 3 à 3,5 m. */
export const LANE_WIDTH = 3.25;

/**
 * Valeurs de `highway` ignorées : pas de voie construite (projet, chantier, abandonnée),
 * ou objet qui n'est pas une voie (quai de bus, ascenseur, aire de service, couloir
 * intérieur).
 */
export const IGNORED_HIGHWAYS: ReadonlySet<string> = new Set([
  'proposed',
  'construction',
  'abandoned',
  'disused',
  'razed',
  'platform',
  'bus_stop',
  'elevator',
  'rest_area',
  'services',
  'corridor',
  'emergency_access_point',
  'raceway',
]);

/** Informations de voie tirées des étiquettes, ou `null` si ce n'est pas une voie à dessiner. */
export interface RoadTags {
  readonly type: string;
  readonly width: number;
  readonly widthSource: WidthSource;
  readonly bridge: boolean;
  readonly tunnel: boolean;
  readonly steps: boolean;
  readonly layer: number;
}

/**
 * Lit une voie. Ignore les types de `IGNORED_HIGHWAYS` et les places piétonnes
 * saisies en surface (`area=yes`) : elles ne sont pas des lignes.
 */
export function readRoadTags(tags: OsmTags): RoadTags | null {
  const type = tags.highway;
  if (type === undefined || IGNORED_HIGHWAYS.has(type) || tags.area === 'yes') {
    return null;
  }
  const { width, source } = estimateRoadWidth(tags);
  return {
    type,
    width,
    widthSource: source,
    bridge: isYesLike(tags.bridge),
    tunnel: isYesLike(tags.tunnel),
    steps: type === 'steps',
    layer: parseLayer(tags.layer),
  };
}

/**
 * Largeur d'une voie, dans l'ordre : étiquette `width` (en mètres), sinon
 * `lanes` × `LANE_WIDTH`, sinon la largeur type de `ROAD_WIDTHS`.
 */
export function estimateRoadWidth(tags: OsmTags): { width: number; source: WidthSource } {
  const width = parseWidth(tags.width);
  if (width !== undefined) {
    return { width, source: 'width' };
  }
  const lanes = parseLanes(tags.lanes);
  if (lanes !== undefined) {
    return { width: lanes * LANE_WIDTH, source: 'lanes' };
  }
  return { width: ROAD_WIDTHS[tags.highway ?? ''] ?? DEFAULT_ROAD_WIDTH, source: 'type' };
}

// --- Eau -----------------------------------------------------------------------------

/** Cours d'eau linéaires retenus. */
export const WATERWAY_LINES: ReadonlySet<string> = new Set(['river', 'stream', 'canal']);

/** Largeur estimée d'un cours d'eau linéaire sans `width`, en mètres. */
export const WATERWAY_WIDTHS: Readonly<Record<string, number>> = {
  river: 20,
  canal: 12,
  stream: 3,
};

/** Type d'une surface d'eau, ou `undefined` si les étiquettes ne décrivent pas de l'eau. */
export function waterAreaType(tags: OsmTags): string | undefined {
  const isWater = tags.natural === 'water' || tags.waterway === 'riverbank' || tags.water === 'river';
  if (!isWater) return undefined;
  if (tags.water !== undefined) return tags.water;
  return tags.waterway === 'riverbank' ? 'riverbank' : 'water';
}

/** Cours d'eau linéaire : type et largeur, ou `null`. */
export function readWaterwayLine(
  tags: OsmTags,
): { type: string; width: number; widthSource: WidthSource; tunnel: boolean } | null {
  const type = tags.waterway;
  if (type === undefined || !WATERWAY_LINES.has(type)) return null;
  const width = parseWidth(tags.width);
  return {
    type,
    width: width ?? WATERWAY_WIDTHS[type]!,
    widthSource: width === undefined ? 'type' : 'width',
    tunnel: isYesLike(tags.tunnel),
  };
}

// --- Végétation ----------------------------------------------------------------------

const VEGETATION_BY_KEY: readonly (readonly [string, readonly VegetationType[]])[] = [
  ['natural', ['wood', 'scrub', 'grassland']],
  ['landuse', ['grass', 'forest', 'meadow']],
  ['leisure', ['park', 'garden']],
];

/** Type d'une surface végétale (`natural`, puis `landuse`, puis `leisure`), ou `undefined`. */
export function vegetationAreaType(tags: OsmTags): Exclude<VegetationType, 'tree'> | undefined {
  for (const [key, values] of VEGETATION_BY_KEY) {
    const value = tags[key] as VegetationType | undefined;
    if (value !== undefined && values.includes(value)) {
      return value as Exclude<VegetationType, 'tree'>;
    }
  }
  return undefined;
}

// --- Valeurs -------------------------------------------------------------------------

/** `yes`, `viaduct`, `building_passage`… : tout sauf absent et `no`. */
function isYesLike(value: string | undefined): boolean {
  return value !== undefined && value !== 'no';
}

function parseLayer(value: string | undefined): number {
  const layer = Number.parseInt(value ?? '', 10);
  return Number.isFinite(layer) ? layer : 0;
}

/**
 * Lit une largeur ou une hauteur OSM en mètres : « 5 », « 5.5 m », « 3,5 » (virgule
 * française), « 12' » ou « 6'6" » (pieds et pouces). `undefined` si illisible ou hors
 * de 0–200 m.
 */
export function parseWidth(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const text = value.trim().replace(',', '.');
  const feet = /^(\d+(?:\.\d+)?)\s*'(?:\s*(\d+(?:\.\d+)?)\s*")?$/.exec(text);
  let meters: number;
  if (feet) {
    meters = Number(feet[1]) * 0.3048 + Number(feet[2] ?? 0) * 0.0254;
  } else {
    const metric = /^(\d+(?:\.\d+)?)\s*(m|km)?$/.exec(text);
    if (!metric) return undefined;
    meters = Number(metric[1]) * (metric[2] === 'km' ? 1000 : 1);
  }
  return meters > 0 && meters <= 200 ? meters : undefined;
}

function parseLanes(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value.trim())) return undefined;
  const lanes = Number(value);
  return lanes >= 1 && lanes <= 12 ? lanes : undefined;
}
