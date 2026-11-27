/**
 * Mesures sur les vraies données d'Albi (réseau : IGN, Overpass). Ignoré par défaut ;
 * pour le lancer :
 *
 *   GENTOWN_MESURES_ALBI=1 npx vitest run src/scene/export/collectFacets.albi.test.ts
 *
 * `GENTOWN_CACHE_DIR=<dossier>` garde les données chargées (fichier `albi-3km.bin`) pour
 * les essais suivants. Résultats notés dans `README.md`.
 */
import { describe, expect, it } from 'vitest';
import { loadZoneData, restoreZoneData, serializeZoneData, ZONE_SOURCES, type ZoneData } from '../../data/zone';
import type { GeoBBox } from '../../geo/types';
import { buildCity, type CityGroup } from '../city';
import { buildExportFrame, frameMarginsFor, type ExportFrame, type Projection, type ViewSnapshot } from '../exportFrame';
import { resolveFormat } from '../exportFrame/formats';
import { frameExtent } from '../framing';
import { isBuildingMesh } from '../buildings';
import { collectFacetsAsync, collectFacetsWithStats, type CollectFacetsStats } from './collectFacets';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** Zone de 3 km × 3 km centrée sur le centre d'Albi (2.1426, 43.9285). */
const LAT = 43.9285;
const LON = 2.1426;
const HALF_LAT = 1500 / 111_320;
const HALF_LON = 1500 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const ZONE: GeoBBox = { west: LON - HALF_LON, south: LAT - HALF_LAT, east: LON + HALF_LON, north: LAT + HALF_LAT };

const VIEWPORT = { width: 1600, height: 900 };

async function zoneData(): Promise<ZoneData> {
  const dir = env.GENTOWN_CACHE_DIR;
  const node = (name: string): Promise<any> => import(/* @vite-ignore */ name); // eslint-disable-line @typescript-eslint/no-explicit-any
  if (dir) {
    const fs = await node('node:fs');
    const v8 = await node('node:v8');
    const file = `${dir}/albi-3km.bin`;
    let data = fs.existsSync(file) ? restoreZoneData(v8.deserialize(fs.readFileSync(file))) : await loadZoneData(ZONE);
    data = await retryFailed(data);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, v8.serialize(serializeZoneData(data)));
    return data;
  }
  return retryFailed(await loadZoneData(ZONE));
}

/** Relance (trois fois au plus, à 20 s d'intervalle) les sources en échec : Overpass est souvent surchargé. */
async function retryFailed(data: ZoneData): Promise<ZoneData> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const failed = ZONE_SOURCES.filter((s) => data.errors[s]);
    if (failed.length === 0) break;
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 20_000));
    data = await loadZoneData(ZONE, { sources: failed, previous: data });
  }
  return data;
}

function snapshot(framing: ReturnType<typeof frameExtent>): ViewSnapshot {
  const d = framing.target.clone().sub(framing.position).normalize();
  const right = d.clone().cross({ x: 0, y: 1, z: 0 } as never).normalize();
  const up = right.clone().cross(d).normalize();
  return {
    mode: 'ciel',
    position: { x: framing.position.x, y: framing.position.y, z: framing.position.z },
    direction: { x: d.x, y: d.y, z: d.z },
    up: { x: up.x, y: up.y, z: up.z },
    referenceDistance: framing.distance,
    fovDeg: 50,
    aspect: VIEWPORT.width / VIEWPORT.height,
    near: framing.near,
    far: framing.far,
  };
}

function frameFor(view: ViewSnapshot, projection: Projection): ExportFrame {
  return buildExportFrame({
    view,
    projection,
    format: resolveFormat({ id: 'a3-paysage', customWidthCm: 60, customHeightCm: 40 }),
    viewport: VIEWPORT,
    margins: frameMarginsFor(VIEWPORT),
    zone: ZONE,
    extent: null,
    now: new Date(),
  });
}

/** Boîte des triangles du bâtiment `id` (cathédrale). */
function buildingExtent(city: CityGroup, name: string): { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  city.traverse((o) => {
    if (!isBuildingMesh(o)) return;
    const id = Object.entries(o.userData.modelNames).find(([, n]) => n === name)?.[0];
    if (!id) return;
    const index = o.userData.buildingIds.indexOf(id);
    const pos = o.geometry.getAttribute('position');
    for (let t = o.userData.triangleStarts[index]!; t < o.userData.triangleStarts[index + 1]!; t++) {
      for (let v = t * 3; v < t * 3 + 3; v++) {
        min.x = Math.min(min.x, pos.getX(v));
        min.y = Math.min(min.y, pos.getY(v));
        min.z = Math.min(min.z, pos.getZ(v));
        max.x = Math.max(max.x, pos.getX(v));
        max.y = Math.max(max.y, pos.getY(v));
        max.z = Math.max(max.z, pos.getZ(v));
      }
    }
  });
  return { min, max };
}

function line(label: string, s: CollectFacetsStats): string {
  const t = s.timings;
  const cats = Object.entries(s.byCategory)
    .filter(([, n]) => n > 0)
    .map(([c, n]) => `${c} ${n}`)
    .join(', ');
  return (
    `${label} : ${s.triangles} triangles, ${s.trianglesInView} vus → ${s.mergedFacets} polygones fusionnés ` +
    `(${s.fallbackGroups} replis) → ${s.facets} facettes (${s.clippedFacets} découpées) ; ` +
    `${t.totalMs.toFixed(0)} ms (lecture ${t.extractMs.toFixed(0)}, fusion ${t.mergeMs.toFixed(0)}, projection ${t.projectMs.toFixed(0)}) ; ${cats}`
  );
}

describe.runIf(env.GENTOWN_MESURES_ALBI === '1')('collectFacets : mesures sur Albi (3 km × 3 km, données réelles)', () => {
  it('cadrage d’ensemble et vue rapprochée de la cathédrale, perspective et orthographique', async () => {
    const data = await zoneData();
    console.log(`Données : ${data.buildings?.buildings.length ?? 0} bâtiments, relief ${data.terrain ? `${data.terrain.columns} × ${data.terrain.rows}` : "absent"}, OSM ${data.osm ? "présent" : "absent"}, erreurs ${JSON.stringify(data.errors)}`);
    const t0 = performance.now();
    const city = buildCity(data);
    console.log(`Ville : ${city.userData.stats.triangles} triangles en ${(performance.now() - t0).toFixed(0)} ms`);

    const overview = snapshot(frameExtent(city.userData.extent!, { fov: 50, aspect: VIEWPORT.width / VIEWPORT.height }));
    const cathedral = snapshot(
      frameExtent(buildingExtent(city, "Cathédrale Sainte-Cécile d'Albi"), {
        fov: 50,
        aspect: VIEWPORT.width / VIEWPORT.height,
        elevationDeg: 30,
        azimuthDeg: 225, // depuis le nord-ouest (le Tarn)
        margin: 1.6,
      }),
    );
    const lines: string[] = [];
    for (const [label, view] of [
      ['Ensemble', overview],
      ['Cathédrale', cathedral],
    ] as const) {
      for (const projection of ['perspective', 'orthographique'] as const) {
        const frame = frameFor(view, projection);
        collectFacetsWithStats(city, frame); // échauffement (compilation à la volée)
        const { stats } = collectFacetsWithStats(city, frame);
        expect(stats.facets).toBeGreaterThan(0);
        lines.push(line(`${label}, ${projection} (${frame.scale.label})`, stats));
      }
    }
    // Par lots : plus longue durée sans rendre la main (l'interface est figée pendant ce temps).
    let last = performance.now();
    let longest = 0;
    const pause = async (): Promise<void> => {
      const t = performance.now();
      longest = Math.max(longest, t - last);
      await new Promise((resolve) => setTimeout(resolve, 0));
      last = performance.now();
    };
    const async = await collectFacetsAsync(city, frameFor(overview, 'perspective'), { pause });
    longest = Math.max(longest, performance.now() - last);
    lines.push(`Ensemble, perspective, par lots : ${async.stats.timings.totalMs.toFixed(0)} ms au total, au plus ${longest.toFixed(0)} ms sans rendre la main`);
    console.log(lines.join('\n'));
  }, 600_000);
});
