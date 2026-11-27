/** Construction d'un `ZoneData` à partir des sources chargées. */
import type { LocalFrame } from '../../geo/localFrame';
import type { GeoBBox } from '../../geo/types';
import { attributionsFor } from './attributions';
import {
  ZONE_SOURCES,
  type SourceInfo,
  type ZoneData,
  type ZoneSource,
  type ZoneSourceError,
  type ZoneSourceValues,
} from './types';

export interface ZoneDataParts {
  readonly zone: GeoBBox;
  readonly frame: LocalFrame;
  readonly values: Partial<ZoneSourceValues>;
  readonly sources: Partial<Record<ZoneSource, SourceInfo>>;
  readonly errors: Partial<Record<ZoneSource, ZoneSourceError>>;
  readonly loadedAt: Date;
}

/** Assemble un `ZoneData` ; les attributions sont celles des sources présentes. */
export function assembleZoneData(parts: ZoneDataParts): ZoneData {
  const present = ZONE_SOURCES.filter((source) => parts.values[source] !== undefined);
  return {
    zone: parts.zone,
    frame: parts.frame,
    buildings: parts.values.batiments ?? null,
    osm: parts.values.osm ?? null,
    terrain: parts.values.relief ?? null,
    loadedAt: parts.loadedAt,
    sources: { ...parts.sources },
    errors: { ...parts.errors },
    attributions: attributionsFor(present),
  };
}

/** Valeurs présentes d'un `ZoneData`, par source. */
export function zoneDataValues(data: ZoneData): Partial<ZoneSourceValues> {
  const values: { -readonly [S in keyof ZoneSourceValues]?: ZoneSourceValues[S] } = {};
  if (data.buildings) values.batiments = data.buildings;
  if (data.osm) values.osm = data.osm;
  if (data.terrain) values.relief = data.terrain;
  return values;
}
