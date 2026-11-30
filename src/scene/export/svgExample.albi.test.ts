/**
 * Fichier SVG d'exemple (`docs/exemples/`) : cathédrale Sainte-Cécile et palais de la Berbie
 * (cadrage calculé entre la cathédrale et le Pont-Vieux), A4
 * paysage, données réelles (réseau : IGN, Overpass). Ignoré par défaut ; pour le refaire :
 *
 *   GENTOWN_MESURES_ALBI=1 GENTOWN_SVG_EXEMPLE=docs/exemples npx vitest run src/scene/export/svgExample.albi.test.ts
 *
 * Options : `GENTOWN_SVG_ZOOM` (2 par défaut), `GENTOWN_SVG_PROJECTION` (orthographique).
 */
import { Box3, type Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { albiZoneData, ALBI_MEASURES, MEASURE_ENV } from '../../data/zone/albi.measures';
import { buildCity } from '../city';
import { isBuildingMesh } from '../buildings';
import { buildExportFrame, frameMarginsFor, type Projection } from '../exportFrame';
import { resolveFormat } from '../exportFrame/formats';
import { collectFacets } from './collectFacets';
import { buildSvg } from './svgExport';

const VIEWPORT = { width: 1600, height: 900 };

describe.runIf(ALBI_MEASURES && !!MEASURE_ENV.GENTOWN_SVG_EXEMPLE)('export SVG : fichier d’exemple (Albi)', () => {
  it('cathédrale et palais de la Berbie, A4 paysage', async () => {
    const data = await albiZoneData(1000);
    const city = buildCity(data, { detail: 'simple' });
    city.updateMatrixWorld(true);
    // Boîtes de la cathédrale (bâtiment à modèle détaillé) et du Pont-Vieux (sol OSM).
    const cathedral = new Box3();
    const bridge = new Box3();
    city.traverse((o) => {
      if (isBuildingMesh(o)) {
        const id = Object.entries(o.userData.modelNames).find(([, n]) => n.includes('Sainte-Cécile'))?.[0];
        if (!id) return;
        const index = o.userData.buildingIds.indexOf(id);
        const pos = o.geometry.getAttribute('position');
        for (let v = o.userData.triangleStarts[index]! * 3; v < o.userData.triangleStarts[index + 1]! * 3; v++) {
          cathedral.expandByPoint({ x: pos.getX(v), y: pos.getY(v), z: pos.getZ(v) } as never);
        }
      } else if ((o as Mesh).isMesh && o.userData.kind === 'pont-vieux') {
        bridge.expandByObject(o);
      }
    });
    expect(cathedral.isEmpty()).toBe(false);
    expect(bridge.isEmpty()).toBe(false);
    const a = cathedral.getCenter(cathedral.min.clone());
    const b = bridge.getCenter(bridge.min.clone());
    // Point visé : entre la cathédrale et le pont, plus près de la cathédrale (palais de la
    // Berbie au centre), au niveau du sol. Les deux en entier ne tiennent pas sous 500 Ko.
    const target = { x: 0.7 * a.x + 0.3 * b.x, y: cathedral.min.y, z: 0.7 * a.z + 0.3 * b.z };
    // Même regard que la vue relevée dans le navigateur (du sud-est, ~53° de plongée).
    const direction = { x: -0.20438886, y: -0.80179956, z: -0.56155378 };
    const right = { x: -direction.z, y: 0, z: direction.x };
    const rl = Math.hypot(right.x, right.z);
    const r = { x: right.x / rl, y: 0, z: right.z / rl };
    const up = { x: r.y * direction.z - r.z * direction.y, y: r.z * direction.x - r.x * direction.z, z: r.x * direction.y - r.y * direction.x };
    const distance = 559.85 / Number(MEASURE_ENV.GENTOWN_SVG_ZOOM ?? 2);
    const position = { x: target.x - direction.x * distance, y: target.y - direction.y * distance, z: target.z - direction.z * distance };
    const projection = (MEASURE_ENV.GENTOWN_SVG_PROJECTION ?? 'orthographique') as Projection;
    const frame = buildExportFrame({
      view: { mode: 'ciel', position, direction, up, referenceDistance: distance, fovDeg: 50, aspect: VIEWPORT.width / VIEWPORT.height, near: 2.7, far: 2400 },
      projection,
      format: resolveFormat({ id: 'a4-paysage', customWidthCm: 60, customHeightCm: 40 }),
      viewport: VIEWPORT,
      margins: frameMarginsFor(VIEWPORT),
      zone: data.zone,
      extent: city.userData.extent,
      now: new Date('2026-11-30T12:00:00Z'),
      detail: 'simple',
    });
    const now = new Date('2026-11-30T12:00:00Z');
    const result = buildSvg(collectFacets(city, frame), frame, { commune: { nom: 'Albi', codeInsee: '81004' }, now });
    const node = (name: string): Promise<any> => import(/* @vite-ignore */ name); // eslint-disable-line @typescript-eslint/no-explicit-any
    const fs = await node('node:fs');
    const dir = MEASURE_ENV.GENTOWN_SVG_EXEMPLE!;
    fs.mkdirSync(dir, { recursive: true });
    const name = `gentown-albi-cathedrale-berbie-a4-paysage-${projection}.svg`;
    fs.writeFileSync(`${dir}/${name}`, result.svg);
    (globalThis as { process?: { stderr: { write(s: string): void } } }).process?.stderr.write(
      `${name} : ${result.stats.elements} éléments, ${(result.stats.bytes / 1000).toFixed(0)} Ko, ${frame.scale.label}, ${result.stats.timings.totalMs.toFixed(0)} ms\n`,
    );
  }, 600_000);
});
