/**
 * Attributions des données d'une zone. Elles sont obligatoires dès que les données
 * sont affichées ou exportées : licence ouverte Etalab 2.0 pour l'IGN, ODbL pour
 * OpenStreetMap.
 */
import { OSM_ATTRIBUTION, OSM_ATTRIBUTION_URL } from '../osm';
import type { DataAttribution, ZoneSource } from './types';

export const IGN_ATTRIBUTION: DataAttribution = {
  producer: 'IGN',
  text: '© IGN – BD TOPO®, RGE ALTI®',
  url: 'https://geoservices.ign.fr/cgu-licences',
};

export const OSM_DATA_ATTRIBUTION: DataAttribution = {
  producer: 'OpenStreetMap',
  text: OSM_ATTRIBUTION,
  url: OSM_ATTRIBUTION_URL,
};

/** Attribution de chaque source. */
export const SOURCE_ATTRIBUTIONS: Readonly<Record<ZoneSource, DataAttribution>> = {
  batiments: IGN_ATTRIBUTION,
  osm: OSM_DATA_ATTRIBUTION,
  relief: IGN_ATTRIBUTION,
};

/** Attributions (sans doublon, IGN d'abord) des sources données. */
export function attributionsFor(sources: Iterable<ZoneSource>): DataAttribution[] {
  const used = new Set([...sources].map((source) => SOURCE_ATTRIBUTIONS[source]));
  return [IGN_ATTRIBUTION, OSM_DATA_ATTRIBUTION].filter((attribution) => used.has(attribution));
}
