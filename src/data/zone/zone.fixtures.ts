/**
 * Chargeurs factices pour les tests du chargement d'une zone, sans réseau : ils
 * renvoient des données construites à partir des réponses enregistrées à Albi.
 */
import { vi } from 'vitest';
import type { LocalFrame } from '../../geo/localFrame';
import type { GeoBBox } from '../../geo/types';
import { buildingsFromFeatures, type BuildingsResult } from '../buildings';
import { RESPONSE_ALBI_CENTRE, ZONE_ALBI_CENTRE } from '../buildings/batiment.fixtures';
import { buildOsmData, type OsmData } from '../osm';
import { RESPONSE_ALBI } from '../osm/overpass.fixtures';
import { createHeightmap, type Heightmap } from '../terrain';
import type { SourceLoadContext, ZoneLoaders } from './loadZoneData';

/** Centre d'Albi, avec des décimales au-delà du millionième (arrondies au chargement). */
export const ZONE: GeoBBox = {
  west: ZONE_ALBI_CENTRE.west + 1e-9,
  south: ZONE_ALBI_CENTRE.south,
  east: ZONE_ALBI_CENTRE.east,
  north: ZONE_ALBI_CENTRE.north - 2e-9,
};

export function fakeBuildings(frame: LocalFrame): BuildingsResult {
  return { ...buildingsFromFeatures(RESPONSE_ALBI_CENTRE.features, frame), frame };
}

export function fakeOsm(frame: LocalFrame): OsmData {
  return buildOsmData(RESPONSE_ALBI, frame);
}

/** Petite grille 4 × 3 au pas de 5 m, avec un nœud sans donnée. */
export function fakeHeightmap(): Heightmap {
  return createHeightmap({
    bounds: { minX: -10, minY: -5, maxX: 5, maxY: 5 },
    columns: 4,
    rows: 3,
    step: 5,
    heights: Float32Array.from([170.5, 171.25, 172, 173.125, 168, NaN, 169.5, 170, 160.75, 161, 162, 163.5]),
  });
}

/** Chargeur qui attend que le test le libère (ou que le signal l'annule). */
export function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Les trois chargeurs, espionnés, qui réussissent aussitôt. */
export function fakeLoaders() {
  return {
    batiments: vi.fn(async (_zone: GeoBBox, { frame, onProgress }: SourceLoadContext) => {
      const result = fakeBuildings(frame);
      onProgress(result.stats.received, result.stats.received);
      return result;
    }),
    osm: vi.fn(async (_zone: GeoBBox, { frame }: SourceLoadContext) => fakeOsm(frame)),
    relief: vi.fn(async (_zone: GeoBBox, { onProgress }: SourceLoadContext) => {
      onProgress(1, 1);
      return fakeHeightmap();
    }),
  } satisfies ZoneLoaders;
}
