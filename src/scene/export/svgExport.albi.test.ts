/**
 * Export SVG sur les vraies données d'Albi (réseau : IGN, Overpass). Ignoré par défaut ;
 * pour le lancer :
 *
 *   GENTOWN_MESURES_ALBI=1 GENTOWN_CACHE_DIR=<dossier> npx vitest run src/scene/export/svgExport.albi.test.ts
 *
 * `GENTOWN_SVG_SORTIE=<dossier>` y écrit les fichiers SVG produits ; `GENTOWN_SVG_CAS=detaille-perspective-x1`
 * ne fait qu'un cas. Résultats notés dans
 * `README.md` (« Export SVG »).
 */
import { describe, expect, it } from 'vitest';
import { albiZoneData, ALBI_MEASURES, MEASURE_ENV } from '../../data/zone/albi.measures';
import type { ZoneData } from '../../data/zone/types';
import { buildCity } from '../city';
import { buildExportFrame, frameMarginsFor, type ExportFrame, type Projection } from '../exportFrame';
import { resolveFormat } from '../exportFrame/formats';
import { collectFacetsWithStats } from './collectFacets';
import { removeHiddenPartsAsync } from './hidden';
import { buildSvg } from './svgExport';

const log = (line: string): void => {
  (globalThis as { process?: { stderr: { write(s: string): void } } }).process?.stderr.write(`${line}\n`);
};
const n = (v: number): string => v.toLocaleString('fr-FR');

const VIEWPORT = { width: 1600, height: 900 };

/**
 * Cathédrale Sainte-Cécile, palais de la Berbie et Pont-Vieux, vus du sud-est, A4 paysage :
 * la vue relevée dans le navigateur (`src/scene/exportFrame/README.md`, même origine de scène).
 */
function cathedralAndBridge(data: ZoneData, projection: Projection, detail: 'simple' | 'detaille', zoom = 1): ExportFrame {
  const position = { x: 193.6968, y: 630.9813, z: 177.915 };
  const target = { x: 79.269, y: 182.091, z: -136.4728 };
  const d = Math.hypot(target.x - position.x, target.y - position.y, target.z - position.z);
  const direction = { x: (target.x - position.x) / d, y: (target.y - position.y) / d, z: (target.z - position.z) / d };
  const right = { x: -direction.z, y: 0, z: direction.x };
  const rl = Math.hypot(right.x, right.z);
  const r = { x: right.x / rl, y: 0, z: right.z / rl };
  const up = { x: r.y * direction.z - r.z * direction.y, y: r.z * direction.x - r.x * direction.z, z: r.x * direction.y - r.y * direction.x };
  const distance = d / zoom;
  const eye = { x: target.x - direction.x * distance, y: target.y - direction.y * distance, z: target.z - direction.z * distance };
  return buildExportFrame({
    view: { mode: 'ciel', position: eye, direction, up, referenceDistance: distance, fovDeg: 50, aspect: VIEWPORT.width / VIEWPORT.height, near: 2.7, far: 2400 },
    projection,
    format: resolveFormat({ id: 'a4-paysage', customWidthCm: 60, customHeightCm: 40 }),
    viewport: VIEWPORT,
    margins: frameMarginsFor(VIEWPORT),
    zone: data.zone,
    extent: null,
    now: new Date('2026-11-30T12:00:00Z'),
    detail,
  });
}

async function save(name: string, svg: string): Promise<void> {
  const dir = MEASURE_ENV.GENTOWN_SVG_SORTIE;
  if (!dir) return;
  const node = (name: string): Promise<any> => import(/* @vite-ignore */ name); // eslint-disable-line @typescript-eslint/no-explicit-any
  const fs = await node('node:fs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/${name}`, svg);
}

describe.runIf(ALBI_MEASURES)('export SVG : mesures sur Albi (données réelles)', () => {
  it('cathédrale et Pont-Vieux, A4 paysage : Simple / Détaillé, perspective / orthographique', async () => {
    const data = await albiZoneData(1000);
    log(`Albi 1 km : ${n(data.buildings?.buildings.length ?? 0)} bâtiments, erreurs ${JSON.stringify(data.errors)}`);
    for (const detail of ['simple', 'detaille'] as const) {
      const city = buildCity(data, { detail });
      for (const projection of ['perspective', 'orthographique'] as const) {
        for (const zoom of [1, 2.5]) {
          // `GENTOWN_SVG_CAS=detaille-perspective-x1` : un seul cas.
          if (MEASURE_ENV.GENTOWN_SVG_CAS && !`${detail}-${projection}-x${zoom}`.includes(MEASURE_ENV.GENTOWN_SVG_CAS)) continue;
          const frame = cathedralAndBridge(data, projection, detail, zoom);
          const { facets, stats } = collectFacetsWithStats(city, frame);
          const label = `${detail}, ${projection}, ${frame.scale.label}`;
          // Par tranches : plus longue durée sans rendre la main (interface figée pendant ce temps).
          let last = performance.now();
          let longest = 0;
          await removeHiddenPartsAsync(facets, frame, {
            pause: async () => {
              longest = Math.max(longest, performance.now() - last);
              await new Promise((resolve) => setTimeout(resolve, 0));
              last = performance.now();
            },
          });
          log(`${label} : par tranches, au plus ${longest.toFixed(0)} ms sans rendre la main`);
          for (const mode of ['visible', 'empile'] as const) {
            const result = buildSvg(facets, frame, { mode, commune: { nom: 'Albi', codeInsee: '81004' }, now: new Date('2026-11-30T12:00:00Z') });
            const h = result.stats.hidden;
            expect(result.stats.elements).toBeGreaterThan(0);
            log(
              `${label}, ${mode} : ${n(stats.facets)} facettes (collecte ${stats.timings.totalMs.toFixed(0)} ms)` +
                (h
                  ? ` → ${n(h.visibleFacets)} visibles, ${n(h.hiddenFacets)} cachées, ${n(h.occluders)} occultants, ${n(h.crumbs)} miettes, ${n(h.filledHoles)} trous bouchés ; parties cachées ${h.ms.toFixed(0)} ms (booléens ${h.booleanMs.toFixed(0)})`
                  : '') +
                ` ; ${n(result.stats.elements)} éléments (${n(result.stats.withHoles)} à trous), ${(result.stats.bytes / 1e6).toFixed(2)} Mo, écriture ${result.stats.timings.writeMs.toFixed(0)} ms`,
            );
            await save(`albi-${detail}-${projection}-x${zoom}-${mode}.svg`, result.svg);
            await save(`albi-${detail}-${projection}-x${zoom}-${mode}-couleurs.svg`, buildSvg(facets, frame, { mode, colorPreview: true, commune: { nom: 'Albi', codeInsee: '81004' }, now: new Date('2026-11-30T12:00:00Z') }).svg);
          }
        }
      }
    }
  }, 1_800_000);
});
