/**
 * Fonds de la carte 2D : gratuits et sans clé.
 *
 * - Plan IGN et photographies aériennes : flux WMTS de la Géoplateforme de l'IGN
 *   (https://data.geopf.fr/wmts), en pseudo-Mercator (TILEMATRIXSET=PM), comme les tuiles
 *   OpenStreetMap. Couches vérifiées dans le GetCapabilities du service (novembre 2026) :
 *   `GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2` (PNG) et `ORTHOIMAGERY.ORTHOPHOTOS` (JPEG),
 *   style `normal`, niveaux 0 à 19. Données sous Licence Ouverte Etalab 2.0.
 * - OpenStreetMap (https://tile.openstreetmap.org), en secours, avec l'attribution
 *   demandée par la fondation OpenStreetMap (données ODbL).
 *
 * Module pur : pas de Leaflet ici, seulement les réglages.
 */

export const IGN_WMTS_URL = 'https://data.geopf.fr/wmts';

export interface Basemap {
  /** Nom affiché dans le sélecteur de fond de carte. */
  readonly label: string;
  /** Modèle d'URL des tuiles, avec `{z}`, `{x}` et `{y}` (format Leaflet). */
  readonly url: string;
  /** Mention des sources, obligatoire, affichée en bas de la carte (HTML). */
  readonly attribution: string;
  /** Dernier niveau de zoom fourni par le service ; au-delà, les tuiles sont agrandies. */
  readonly maxNativeZoom: number;
}

/** URL d'une couche WMTS de la Géoplateforme, au format Leaflet (`{z}`, `{x}`, `{y}`). */
export function ignWmtsUrl(layer: string, format: 'image/png' | 'image/jpeg'): string {
  const params = [
    'SERVICE=WMTS',
    'REQUEST=GetTile',
    'VERSION=1.0.0',
    `LAYER=${layer}`,
    'STYLE=normal',
    'TILEMATRIXSET=PM',
    'TILEMATRIX={z}',
    'TILEROW={y}',
    'TILECOL={x}',
    `FORMAT=${format}`,
  ];
  return `${IGN_WMTS_URL}?${params.join('&')}`;
}

const IGN_ATTRIBUTION =
  '<a href="https://www.ign.fr/" target="_blank" rel="noopener">© IGN</a> – ' +
  '<a href="https://geoservices.ign.fr/" target="_blank" rel="noopener">Géoplateforme</a>';

export const PLAN_IGN: Basemap = {
  label: 'Plan IGN',
  url: ignWmtsUrl('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png'),
  attribution: IGN_ATTRIBUTION,
  maxNativeZoom: 19,
};

export const PHOTOS_IGN: Basemap = {
  label: 'Photos aériennes IGN',
  url: ignWmtsUrl('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg'),
  attribution: IGN_ATTRIBUTION,
  maxNativeZoom: 19,
};

export const OPENSTREETMAP: Basemap = {
  label: 'OpenStreetMap',
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution:
    '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">les contributeurs d’OpenStreetMap</a>',
  maxNativeZoom: 19,
};

/** Fonds proposés, le premier étant affiché par défaut. */
export const BASEMAPS: readonly Basemap[] = [PLAN_IGN, PHOTOS_IGN, OPENSTREETMAP];

/** Zoom maximal de la carte (un cran d'agrandissement au-delà des tuiles). */
export const MAP_MAX_ZOOM = 20;
