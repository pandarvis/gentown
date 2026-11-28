/**
 * Mesures du détail par proximité sur les vraies données d'Albi (réseau : IGN, Overpass).
 * Ignoré par défaut ; pour le lancer :
 *
 *   GENTOWN_MESURES_ALBI=1 GENTOWN_CACHE_DIR=<dossier> npx vitest run src/scene/city/proximity.albi.test.ts
 *
 * `GENTOWN_MESURES_SORTIE=<fichier>` écrit le compte rendu dans un fichier. Résultats notés
 * dans `README.md` (même dossier).
 */
import type { BufferAttribute, BufferGeometry, Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { albiZoneData, ALBI_MEASURES, MEASURE_ENV } from '../../data/zone/albi.measures';
import type { ZoneData } from '../../data/zone/types';
import { localToScene } from '../../geo/sceneAxes';
import type { BuildingsGroupUserData } from '../buildings';
import { collectFacetsWithStats } from '../export/collectFacets';
import { buildExportFrame, frameMarginsFor, type ExportFrame } from '../exportFrame';
import { resolveFormat } from '../exportFrame/formats';
import { buildCity, buildCityAsync, type CityGroup } from './buildCity';

const lines: string[] = [];
const log = (line: string): void => {
  lines.push(line);
  (globalThis as { process?: { stderr: { write(s: string): void } } }).process?.stderr.write(`${line}\n`);
};

const gc = (): void => (globalThis as { gc?: () => void }).gc?.();
const heapMb = (): number => {
  gc();
  const usage = (globalThis as { process?: { memoryUsage(): { heapUsed: number; arrayBuffers: number } } }).process?.memoryUsage();
  return usage ? (usage.heapUsed + usage.arrayBuffers) / 1e6 : 0;
};

/** Mémoire des sommets (attributs des géométries, chacun une fois), en Mo. */
function geometryMb(root: Object3D): number {
  const seen = new Set<BufferAttribute['array']>();
  let bytes = 0;
  root.traverse((o) => {
    const geometry = (o as { geometry?: BufferGeometry }).geometry;
    if (!geometry) return;
    for (const attribute of Object.values(geometry.attributes)) {
      const array = (attribute as BufferAttribute).array;
      if (seen.has(array)) continue;
      seen.add(array);
      bytes += array.byteLength;
    }
  });
  return bytes / 1e6;
}

const ms = (t: number): string => `${t.toFixed(0)} ms`;
const n = (v: number): string => v.toLocaleString('fr-FR');

function buildingsOf(city: CityGroup): BuildingsGroupUserData['stats'] {
  return (city.getObjectByName('buildings')!.userData as BuildingsGroupUserData).stats;
}

/** Cadre A4 paysage sur la cathédrale Sainte-Cécile et sa rue, comme dans l'application. */
function cathedralFrame(data: ZoneData, city: CityGroup, detail: 'simple' | 'detaille'): ExportFrame {
  const id = Object.entries(cityModelNames(city)).find(([, name]) => name.includes('Sainte-Cécile'))?.[0];
  const cathedral = data.buildings!.buildings.find((b) => b.id === id)!;
  const c = { x: (cathedral.bounds.minX + cathedral.bounds.maxX) / 2, y: (cathedral.bounds.minY + cathedral.bounds.maxY) / 2 };
  // Visée : le pied sud de la cathédrale (la rue Sainte-Cécile et la place), depuis le sud-est, 35° de plongée.
  const target = localToScene({ x: c.x + 20, y: c.y - 60 }, 175);
  const distance = 260;
  const pitch = (35 * Math.PI) / 180;
  const heading = (-30 * Math.PI) / 180; // regard vers le nord-nord-ouest
  const dir = { x: Math.sin(heading) * Math.cos(pitch), y: -Math.sin(pitch), z: -Math.cos(heading) * Math.cos(pitch) };
  const position = { x: target.x - dir.x * distance, y: target.y - dir.y * distance, z: target.z - dir.z * distance };
  const right = { x: -dir.z, y: 0, z: dir.x };
  const rl = Math.hypot(right.x, right.z);
  const r = { x: right.x / rl, y: 0, z: right.z / rl };
  const up = { x: r.y * dir.z - r.z * dir.y, y: r.z * dir.x - r.x * dir.z, z: r.x * dir.y - r.y * dir.x };
  const viewport = { width: 1600, height: 900 };
  return buildExportFrame({
    view: { mode: 'ciel', position, direction: dir, up, referenceDistance: distance, fovDeg: 50, aspect: viewport.width / viewport.height, near: 1, far: 6000 },
    projection: 'perspective',
    format: resolveFormat({ id: 'a4-paysage', customWidthCm: 60, customHeightCm: 40 }),
    viewport,
    margins: frameMarginsFor(viewport),
    zone: data.zone,
    extent: city.userData.extent,
    now: new Date(),
    detail,
  });
}

function cityModelNames(city: CityGroup): Record<string, string> {
  const out: Record<string, string> = {};
  city.traverse((o) => Object.assign(out, (o.userData as { modelNames?: Record<string, string> }).modelNames ?? {}));
  return out;
}

describe.runIf(ALBI_MEASURES)('détail par proximité : mesures sur Albi (données réelles)', () => {
  for (const side of [1000, 3000, 6000]) {
    it(`Albi ${side / 1000} km : Simple, Détaillé (proximité), export du cadre de la cathédrale`, async () => {
      const data = await albiZoneData(side);
      log(`\n## Albi ${side / 1000} km × ${side / 1000} km : ${n(data.buildings?.buildings.length ?? 0)} bâtiments, erreurs ${JSON.stringify(data.errors)}`);

      for (const detail of ['simple', 'detaille'] as const) {
        buildCity(data, { detail }); // échauffement
        const before = heapMb();
        const t0 = performance.now();
        const city = buildCity(data, { detail });
        const buildMs = performance.now() - t0;
        const after = heapMb();
        const stats = buildingsOf(city);
        const d = city.userData.details!;
        const s = d.stats();
        log(
          `${detail} : ville ${n(city.userData.stats.triangles)} triangles dessinés (bâtiments ${n(
            city.userData.stats.byCategory.maison + city.userData.stats.byCategory.immeuble + city.userData.stats.byCategory.monument,
          )}), construction ${ms(buildMs)}, sommets ${geometryMb(city).toFixed(0)} Mo, mémoire JS +${(after - before).toFixed(0)} Mo` +
            (d.proximity
              ? ` ; version légère ${n(stats.triangles)} triangles, tuiles ${s.detailedTiles}/${s.tiles} détaillées, ${n(s.detailedBuildings)} bâtiments détaillés, ${n(s.detailTriangles)} triangles de détail, ${n(s.facades.windows)} fenêtres, ${n(s.extras.chimneys)} cheminées, ${n(s.extras.balconies)} balcons`
              : ''),
        );

        if (d.proximity) {
          // Construction de départ découpée (buildCityAsync) : plus longue tranche sans rendre la main, par couche.
          let last = performance.now();
          let layer = '';
          const worst = new Map<string, number>();
          let pauses = 0;
          const tA = performance.now();
          const asyncCity = await buildCityAsync(data, { detail }, {
            onStep: (step) => {
              layer = step.layer;
            },
            pause: async () => {
              const now = performance.now();
              worst.set(layer, Math.max(worst.get(layer) ?? 0, now - last));
              pauses++;
              await Promise.resolve();
              last = performance.now();
            },
          });
          worst.set(layer, Math.max(worst.get(layer) ?? 0, performance.now() - last));
          const perLayer = [...worst].map(([k, v]) => `${k} ${ms(v)}`).join(', ');
          log(
            `  buildCityAsync : ${ms(performance.now() - tA)} au total, ${pauses} pauses ; plus longue tranche par couche : ${perLayer} ; ` +
              `tuiles de départ : plus longue tranche ${ms(asyncCity.userData.details!.stats().longestSliceMs)}`,
          );

          // Balade : 500 m vers l'est, puis 1,5 km au nord-est (6 km), en mises à jour découpées.
          const walk = [
            { x: 30, y: 20 },
            { x: 500, y: 0 },
            { x: Math.min(1500, side / 2 - 200), y: Math.min(1500, side / 2 - 200) },
          ];
          for (const focus of walk) {
            const built0 = asyncCity.userData.details!.stats().built;
            const removed0 = asyncCity.userData.details!.stats().removed;
            let longest = 0;
            let mark = performance.now();
            const tU = performance.now();
            await asyncCity.userData.details!.update(focus, {
              pause: async () => {
                longest = Math.max(longest, performance.now() - mark);
                await Promise.resolve();
                mark = performance.now();
              },
            });
            longest = Math.max(longest, performance.now() - mark);
            const st = asyncCity.userData.details!.stats();
            log(
              `  point visé (${focus.x}, ${focus.y}) : ${st.built - built0} tuiles construites, ${st.removed - removed0} retirées en ${ms(performance.now() - tU)} (plus longue tranche ${ms(longest)}, dernière tuile ${ms(st.lastTileMs)} de travail) ; ${st.detailedTiles} tuiles détaillées, ${n(asyncCity.userData.stats.triangles === 0 ? 0 : st.detailTriangles)} triangles de détail, sommets ${geometryMb(asyncCity).toFixed(0)} Mo`,
            );
          }

          // Export : cadre A4 de la cathédrale, vue depuis le point visé (au centre) puis de loin.
          for (const focus of [{ x: 0, y: 0 }, walk[2]!]) {
            asyncCity.userData.details!.updateSync(focus);
            const frame = cathedralFrame(data, asyncCity, 'detaille');
            const shown = collectFacetsWithStats(asyncCity, frame, { completeBuildings: false });
            const full = collectFacetsWithStats(asyncCity, frame);
            const parts = new Map<string, number>();
            for (const f of full.facets) if (f.part) parts.set(f.part, (parts.get(f.part) ?? 0) + 1);
            log(
              `  export A4 cathédrale (point visé ${focus.x}, ${focus.y}) : ${n(full.facets.length)} facettes (${n(shown.facets.length)} telles qu'affichées), ${ms(full.stats.timings.totalMs)} dont ${ms(full.stats.timings.prepareMs)} pour compléter ${full.stats.exportCity!.built} bâtiments (${full.stats.exportCity!.reused} déjà détaillés) ; sous-parties ${JSON.stringify(Object.fromEntries(parts))}`,
            );
            expect(full.facets.length).toBeGreaterThanOrEqual(shown.facets.length);
          }
        } else {
          const frame = cathedralFrame(data, city, 'simple');
          const result = collectFacetsWithStats(city, frame);
          log(`  export A4 cathédrale : ${n(result.facets.length)} facettes, ${ms(result.stats.timings.totalMs)}`);
        }
        expect(stats.triangles).toBeGreaterThan(0);
      }

      const out = MEASURE_ENV.GENTOWN_MESURES_SORTIE;
      if (out) {
        const fs = await import(/* @vite-ignore */ 'node:fs' as string);
        fs.appendFileSync(out, lines.splice(0).join('\n') + '\n');
      }
    }, 1_800_000);
  }
});
