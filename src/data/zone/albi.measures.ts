/**
 * Données réelles d'Albi pour les tests de mesure (réseau : IGN, Overpass), ignorés par
 * défaut (`GENTOWN_MESURES_ALBI=1`). `GENTOWN_CACHE_DIR=<dossier>` garde les données
 * chargées (`albi-<côté>.bin`) pour les essais suivants.
 *
 * Utilisé seulement par des fichiers `*.albi.test.ts` : jamais dans l'application.
 */
import type { GeoBBox } from '../../geo/types';
import { loadZoneData } from './loadZoneData';
import { restoreZoneData, serializeZoneData } from './serialize';
import { ZONE_SOURCES, type ZoneData } from './types';

/** Variables d'environnement (Node), vides dans le navigateur. */
export const MEASURE_ENV: Record<string, string | undefined> =
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** Vrai quand les mesures sur données réelles sont demandées. */
export const ALBI_MEASURES = MEASURE_ENV.GENTOWN_MESURES_ALBI === '1';

/** Centre d'Albi (place de la cathédrale, à 300 m près). */
export const ALBI_CENTER = { lon: 2.1426, lat: 43.9285 } as const;

/** Zone carrée de `sideM` mètres de côté centrée sur le centre d'Albi. */
export function albiZone(sideM: number): GeoBBox {
  const { lon, lat } = ALBI_CENTER;
  const halfLat = sideM / 2 / 111_320;
  const halfLon = sideM / 2 / (111_320 * Math.cos((lat * Math.PI) / 180));
  return { west: lon - halfLon, south: lat - halfLat, east: lon + halfLon, north: lat + halfLat };
}

/** Relance (trois fois au plus, à 20 s d'intervalle) les sources en échec : Overpass est souvent surchargé. */
async function retryFailed(bbox: GeoBBox, data: ZoneData): Promise<ZoneData> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const failed = ZONE_SOURCES.filter((s) => data.errors[s]);
    if (failed.length === 0) break;
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 20_000));
    data = await loadZoneData(bbox, { sources: failed, previous: data });
  }
  return data;
}

/** Données de la zone d'Albi de `sideM` mètres (cache disque si `GENTOWN_CACHE_DIR`). */
export async function albiZoneData(sideM: number): Promise<ZoneData> {
  const bbox = albiZone(sideM);
  const dir = MEASURE_ENV.GENTOWN_CACHE_DIR;
  if (!dir) return retryFailed(bbox, await loadZoneData(bbox));
  const node = (name: string): Promise<any> => import(/* @vite-ignore */ name); // eslint-disable-line @typescript-eslint/no-explicit-any
  const fs = await node('node:fs');
  const v8 = await node('node:v8');
  const file = `${dir}/albi-${sideM}.bin`;
  let data = fs.existsSync(file) ? restoreZoneData(v8.deserialize(fs.readFileSync(file))) : await loadZoneData(bbox);
  data = await retryFailed(bbox, data);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, v8.serialize(serializeZoneData(data)));
  return data;
}
