/**
 * Mesures des façades et des petits volumes du mode Détaillé sur les vraies données d'Albi (réseau : IGN,
 * Overpass). Ignoré par défaut ; pour le lancer :
 *
 *   GENTOWN_MESURES_ALBI=1 npx vitest run src/scene/buildings/facade.albi.test.ts
 *
 * `GENTOWN_CACHE_DIR=<dossier>` garde les données chargées (`albi-facades-<côté>.bin`)
 * pour les essais suivants. Résultats notés dans `README.md`.
 */
import { describe, expect, it } from 'vitest';
import { loadZoneData, restoreZoneData, serializeZoneData, ZONE_SOURCES, type ZoneData } from '../../data/zone';
import type { GeoBBox } from '../../geo/types';
import { buildCity } from '../city';
import type { BuildingsGroupUserData } from './buildBuildings';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** Centre d'Albi (2.1426, 43.9285). */
const LAT = 43.9285;
const LON = 2.1426;

function zone(sideM: number): GeoBBox {
  const halfLat = sideM / 2 / 111_320;
  const halfLon = sideM / 2 / (111_320 * Math.cos((LAT * Math.PI) / 180));
  return { west: LON - halfLon, south: LAT - halfLat, east: LON + halfLon, north: LAT + halfLat };
}

async function zoneData(sideM: number): Promise<ZoneData> {
  const bbox = zone(sideM);
  const dir = env.GENTOWN_CACHE_DIR;
  const node = (name: string): Promise<any> => import(/* @vite-ignore */ name); // eslint-disable-line @typescript-eslint/no-explicit-any
  const retry = async (data: ZoneData): Promise<ZoneData> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const failed = ZONE_SOURCES.filter((s) => data.errors[s]);
      if (failed.length === 0) break;
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 20_000));
      data = await loadZoneData(bbox, { sources: failed, previous: data });
    }
    return data;
  };
  if (!dir) return retry(await loadZoneData(bbox));
  const fs = await node('node:fs');
  const v8 = await node('node:v8');
  const file = `${dir}/albi-facades-${sideM}.bin`;
  let data = fs.existsSync(file) ? restoreZoneData(v8.deserialize(fs.readFileSync(file))) : await loadZoneData(bbox);
  data = await retry(data);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, v8.serialize(serializeZoneData(data)));
  return data;
}

describe.runIf(env.GENTOWN_MESURES_ALBI === '1')('façades : mesures sur Albi (données réelles)', () => {
  for (const side of [1000, 3000]) {
    it(`centre d'Albi ${side / 1000} km × ${side / 1000} km : Simple et Détaillé`, async () => {
      const data = await zoneData(side);
      const lines = [`Albi ${side} m : ${data.buildings?.buildings.length ?? 0} bâtiments, erreurs ${JSON.stringify(data.errors)}`];
      const runs = [
        { label: 'simple', detail: 'simple', focus: undefined },
        { label: 'detaille', detail: 'detaille', focus: undefined },
        { label: 'detaille, façades partout', detail: 'detaille', focus: null },
      ] as const;
      for (const { label, detail, focus } of runs) {
        buildCity(data, { detail, facadeFocus: focus }); // échauffement
        const t0 = performance.now();
        const city = buildCity(data, { detail, facadeFocus: focus });
        const ms = performance.now() - t0;
        const buildings = city.children.find((c) => c.name === 'buildings')!;
        const stats = (buildings.userData as BuildingsGroupUserData).stats;
        lines.push(
          `${label} : ville ${city.userData.stats.triangles} triangles, bâtiments ${stats.triangles}, ${ms.toFixed(0)} ms` +
            (stats.facades ? ` ; façades ${JSON.stringify(stats.facades)}` : '') +
            (stats.extras ? ` ; petits volumes ${JSON.stringify(stats.extras)}` : ''),
        );
        expect(stats.triangles).toBeGreaterThan(0);
      }
      console.log(lines.join('\n'));
    }, 900_000);
  }
});
