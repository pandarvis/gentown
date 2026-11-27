/**
 * Données de zone pour les tests de la ville : réponses enregistrées au centre d'Albi
 * (bâtiments BD TOPO, OpenStreetMap) et relief synthétique en pente douce vers le Tarn.
 */
import { createHeightmap, type Heightmap } from '../../data/terrain';
import { assembleZoneData } from '../../data/zone/assemble';
import type { ZoneData, ZoneSource } from '../../data/zone/types';
import { fakeBuildings, fakeOsm, ZONE } from '../../data/zone/zone.fixtures';
import { createLocalFrame, localBounds, type LocalFrame } from '../../geo/localFrame';
import type { LocalBBox } from '../../geo/types';

export const FRAME: LocalFrame = createLocalFrame(ZONE);

/**
 * Relief au pas de 20 m qui couvre la zone : 150 m au nord (le Tarn), 190 m au sud,
 * comme les berges du centre d'Albi.
 */
export function albiRelief(bounds: LocalBBox = localBounds(FRAME), step = 20): Heightmap {
  const minX = Math.floor(bounds.minX / step) * step;
  const minY = Math.floor(bounds.minY / step) * step;
  const columns = Math.ceil(bounds.maxX / step) - Math.floor(bounds.minX / step) + 1;
  const rows = Math.ceil(bounds.maxY / step) - Math.floor(bounds.minY / step) + 1;
  const maxY = minY + (rows - 1) * step;
  const heights = new Float32Array(columns * rows);
  for (let r = 0; r < rows; r++) {
    const y = maxY - r * step;
    for (let c = 0; c < columns; c++) heights[r * columns + c] = 170 - (y / (maxY - minY)) * 40;
  }
  return createHeightmap({ bounds: { minX, minY, maxX: minX + (columns - 1) * step, maxY }, columns, rows, step, heights });
}

/** `ZoneData` du centre d'Albi ; `without` retire des sources (comme un échec de chargement). */
export function albiZoneData(without: readonly ZoneSource[] = [], relief: Heightmap = albiRelief()): ZoneData {
  const values = {
    ...(without.includes('batiments') ? {} : { batiments: fakeBuildings(FRAME) }),
    ...(without.includes('osm') ? {} : { osm: fakeOsm(FRAME) }),
    ...(without.includes('relief') ? {} : { relief }),
  };
  return assembleZoneData({
    zone: ZONE,
    frame: FRAME,
    values,
    sources: {},
    errors: Object.fromEntries(without.map((source) => [source, { message: 'Service indisponible.' }])),
    loadedAt: new Date('2026-11-27T12:00:00Z'),
  });
}
