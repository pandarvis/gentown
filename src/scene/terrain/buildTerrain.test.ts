import { MeshStandardMaterial, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createHeightmap, type Heightmap } from '../../data/terrain';
import { sceneToLocal } from '../../geo/sceneAxes';
import {
  buildTerrain,
  TERRAIN_CATEGORY,
  TERRAIN_COLOR,
  TERRAIN_MESH_STEP_M,
  TERRAIN_NAME,
  TERRAIN_SOURCE,
  type TerrainMesh,
} from './buildTerrain';

/**
 * Relief au pas de 5 m sur l'emprise donnée, altitude `f(x, y)` en chaque nœud
 * (`x` vers l'est, `y` vers le nord, en mètres locaux).
 */
function heightmap(
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  f: (x: number, y: number) => number,
  step = 5,
): Heightmap {
  const columns = Math.round((bounds.maxX - bounds.minX) / step) + 1;
  const rows = Math.round((bounds.maxY - bounds.minY) / step) + 1;
  const heights = new Float32Array(columns * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) heights[r * columns + c] = f(bounds.minX + c * step, bounds.maxY - r * step);
  }
  return createHeightmap({ bounds, columns, rows, step, heights });
}

const BOUNDS = { minX: -50, minY: -30, maxX: 50, maxY: 30 };
const plane = (x: number, y: number) => 170 + 0.1 * x + 0.2 * y;

/** Sommets du maillage, en points three.js. */
function vertices(mesh: TerrainMesh): Vector3[] {
  const position = mesh.geometry.getAttribute('position');
  return Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
}

function distinctVertices(mesh: TerrainMesh): number {
  return new Set(vertices(mesh).map((v) => `${v.x.toFixed(3)},${v.z.toFixed(3)}`)).size;
}

describe('buildTerrain', () => {
  it('suit la convention des objets 3D de gentown', () => {
    const mesh = buildTerrain(heightmap(BOUNDS, plane));
    expect(mesh.userData).toEqual({ category: 'relief', source: TERRAIN_SOURCE });
    expect(TERRAIN_CATEGORY).toBe('relief');
    expect(mesh.name).toBe(TERRAIN_NAME);
    expect(mesh.material).toBeInstanceOf(MeshStandardMaterial);
    expect(mesh.material.flatShading).toBe(true);
    expect(mesh.material.color.getHex()).toBe(TERRAIN_COLOR);
  });

  it('produit une géométrie non indexée à facettes planes', () => {
    const mesh = buildTerrain(heightmap(BOUNDS, (x, y) => 170 + 5 * Math.sin(x / 13) * Math.cos(y / 9)));
    const { geometry } = mesh;
    expect(geometry.index).toBeNull();
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    expect(position.count % 3).toBe(0);
    expect(normal.count).toBe(position.count);
    // Les trois sommets d'un triangle portent la même normale : celle de la face.
    for (let i = 0; i < normal.count; i += 3) {
      const n = new Vector3().fromBufferAttribute(normal, i);
      expect(new Vector3().fromBufferAttribute(normal, i + 1).distanceTo(n)).toBeLessThan(1e-6);
      expect(new Vector3().fromBufferAttribute(normal, i + 2).distanceTo(n)).toBeLessThan(1e-6);
    }
  });

  describe('résolution', () => {
    it('un sommet tous les `step` mètres sur un relief plan', () => {
      // 100 m × 60 m au pas de 20 m : 5 × 3 cellules, 6 × 4 sommets, 30 triangles.
      const mesh = buildTerrain(heightmap(BOUNDS, plane));
      expect(TERRAIN_MESH_STEP_M).toBeGreaterThanOrEqual(15);
      expect(TERRAIN_MESH_STEP_M).toBeLessThanOrEqual(20);
      expect(mesh.geometry.getAttribute('position').count).toBe(3 * 30);
      expect(distinctVertices(mesh)).toBe(6 * 4);
    });

    it.each([
      [10, 10 * 6, 11 * 7],
      [25, 4 * 2, 5 * 3],
      [50, 2 * 1, 3 * 2],
      [1000, 1 * 1, 2 * 2],
    ])('pas de %i m : %i cellules, %i sommets', (step, cells, vertexCount) => {
      for (const refineLevels of [0, 2]) {
        const mesh = buildTerrain(heightmap(BOUNDS, plane), { step, refineLevels });
        expect(mesh.geometry.getAttribute('position').count).toBe(3 * 2 * cells);
        expect(distinctVertices(mesh)).toBe(vertexCount);
      }
    });

    it('couvre exactement l’emprise du relief, ou celle demandée', () => {
      const map = heightmap(BOUNDS, plane);
      const box = buildTerrain(map, { step: 17 }).geometry.boundingBox!;
      expect(box.min.x).toBeCloseTo(-50, 4);
      expect(box.max.x).toBeCloseTo(50, 4);
      expect(box.min.z).toBeCloseTo(-30, 4);
      expect(box.max.z).toBeCloseTo(30, 4);

      const bounds = { minX: -20, minY: -10, maxX: 20, maxY: 30 };
      const cropped = buildTerrain(map, { step: 20, bounds });
      const croppedBox = cropped.geometry.boundingBox!;
      expect(croppedBox.min.x).toBeCloseTo(-20, 4);
      expect(croppedBox.max.x).toBeCloseTo(20, 4);
      expect(croppedBox.min.z).toBeCloseTo(-30, 4); // nord = −z
      expect(croppedBox.max.z).toBeCloseTo(10, 4);
      expect(cropped.geometry.getAttribute('position').count).toBe(3 * 2 * 2 * 2);
    });

    it('affine le maillage le long d’une berge, pas sur le plateau', () => {
      // Albi en miniature : rivière au sud à 145 m, berge raide, plateau à 175 m au nord.
      const bounds = { minX: -100, minY: -100, maxX: 100, maxY: 100 };
      // Ruptures de pente en y = −27 et y = −7, entre deux lignes du maillage de base.
      const bank = (_x: number, y: number) => 145 + Math.min(30, Math.max(0, (y + 27) * 1.5));
      const map = heightmap(bounds, bank);
      const base = buildTerrain(map, { refineLevels: 0 });
      const adaptive = buildTerrain(map);
      const baseCount = base.geometry.getAttribute('position').count;
      expect(baseCount).toBe(3 * 2 * 10 * 10);
      expect(adaptive.geometry.getAttribute('position').count).toBeGreaterThan(baseCount);

      // Les petits triangles sont près des ruptures de pente.
      const position = adaptive.geometry.getAttribute('position');
      for (let i = 0; i < position.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, i + k));
        const spanX = Math.max(a!.x, b!.x, c!.x) - Math.min(a!.x, b!.x, c!.x);
        const spanZ = Math.max(a!.z, b!.z, c!.z) - Math.min(a!.z, b!.z, c!.z);
        if (spanX < 20 || spanZ < 20) {
          const minY = -Math.max(a!.z, b!.z, c!.z);
          const maxY = -Math.min(a!.z, b!.z, c!.z);
          expect(minY).toBeGreaterThanOrEqual(-60);
          expect(maxY).toBeLessThanOrEqual(20);
        }
      }
    });
  });

  describe('orientation', () => {
    it('place le nord sur −z et l’est sur +x', () => {
      const north = buildTerrain(heightmap(BOUNDS, (_x, y) => 100 + y));
      const highestNorth = vertices(north).reduce((a, b) => (b.y > a.y ? b : a));
      expect(highestNorth.z).toBeCloseTo(-30, 4);
      expect(highestNorth.y).toBeCloseTo(130, 3);

      const east = buildTerrain(heightmap(BOUNDS, (x) => 100 + x));
      const highestEast = vertices(east).reduce((a, b) => (b.y > a.y ? b : a));
      expect(highestEast.x).toBeCloseTo(50, 4);
      expect(highestEast.y).toBeCloseTo(150, 3);
    });

    it('oriente toutes les normales vers le haut, et vers l’aval d’une pente', () => {
      const mesh = buildTerrain(heightmap(BOUNDS, (x, y) => 100 + 0.5 * x + 0.3 * y));
      const normal = mesh.geometry.getAttribute('normal');
      for (let i = 0; i < normal.count; i++) {
        const n = new Vector3().fromBufferAttribute(normal, i);
        expect(n.length()).toBeCloseTo(1, 5);
        expect(n.y).toBeGreaterThan(0);
        // Le terrain monte vers l'est et le nord : la normale penche vers l'ouest (−x) et le sud (+z).
        expect(n.x).toBeLessThan(0);
        expect(n.z).toBeGreaterThan(0);
        const expected = new Vector3(-0.5, 1, 0.3).normalize();
        expect(n.distanceTo(expected)).toBeLessThan(1e-4);
      }
    });

    it('oriente les normales vers le haut sur un relief accidenté', () => {
      const mesh = buildTerrain(
        heightmap(BOUNDS, (x, y) => 150 + 12 * Math.sin(x / 7) + 9 * Math.cos(y / 5)),
        { maxError: 0.1 },
      );
      const normal = mesh.geometry.getAttribute('normal');
      for (let i = 0; i < normal.count; i++) expect(normal.getY(i)).toBeGreaterThan(0);
    });
  });

  it('place chaque sommet à l’altitude du relief', () => {
    const f = (x: number, y: number) => 160 + 8 * Math.sin(x / 11) + 6 * Math.cos(y / 7) + 0.05 * x * y;
    const map = heightmap(BOUNDS, f);
    for (const options of [{}, { step: 15 }, { step: 12, refineLevels: 0 }, { maxError: 0 }]) {
      for (const v of vertices(buildTerrain(map, options))) {
        const { point, altitude } = sceneToLocal(v);
        expect(altitude).toBeCloseTo(map.heightAt(point.x, point.y), 3);
      }
    }
    // Avec le réglage par défaut, les sommets tombent sur les nœuds du relief.
    for (const v of vertices(buildTerrain(map))) {
      const { point, altitude } = sceneToLocal(v);
      expect(altitude).toBeCloseTo(f(point.x, point.y), 3);
    }
  });

  it('respecte l’option verticalExaggeration (défaut : proportions réelles)', () => {
    const map = heightmap(BOUNDS, (x, y) => 150 + 0.2 * x - 0.1 * y);
    const real = vertices(buildTerrain(map));
    const explicit = vertices(buildTerrain(map, { verticalExaggeration: 1 }));
    const double = vertices(buildTerrain(map, { verticalExaggeration: 2 }));
    expect(double).toHaveLength(real.length);
    real.forEach((v, i) => {
      expect(explicit[i]!.equals(v)).toBe(true);
      expect(double[i]!.x).toBe(v.x);
      expect(double[i]!.z).toBe(v.z);
      expect(double[i]!.y).toBeCloseTo(2 * v.y, 3);
    });
  });

  describe('valeurs sans donnée', () => {
    it('comble les trous sans trou ni pic', () => {
      const f = (x: number, y: number) => 170 + 0.1 * x + 0.2 * y;
      const holed = heightmap(BOUNDS, (x, y) => {
        if (x >= -20 && x <= 10 && y >= -10 && y <= 15) return NaN; // grand trou
        if (x === 50) return NaN; // bord est entier
        return f(x, y);
      });
      expect(holed.noDataCount).toBeGreaterThan(0);
      const mesh = buildTerrain(holed, { maxError: 0 });
      const position = mesh.geometry.getAttribute('position');
      expect(position.count).toBeGreaterThan(0);
      for (const v of vertices(mesh)) {
        expect(Number.isFinite(v.y)).toBe(true);
        expect(v.y).toBeGreaterThanOrEqual(holed.minElevation - 1e-3);
        expect(v.y).toBeLessThanOrEqual(holed.maxElevation + 1e-3);
      }
      for (const n of [...mesh.geometry.getAttribute('normal').array]) expect(Number.isFinite(n)).toBe(true);
      // Le relief n'est pas modifié.
      expect(Number.isNaN(holed.heightAt(0, 0))).toBe(true);
    });

    it('pose un terrain plat si aucun nœud n’a de donnée', () => {
      const empty = heightmap(BOUNDS, () => NaN);
      const mesh = buildTerrain(empty);
      for (const v of vertices(mesh)) expect(v.y).toBe(0);
      for (const v of vertices(buildTerrain(empty, { noDataElevation: 150 }))) expect(v.y).toBe(150);
      expect(mesh.geometry.getAttribute('position').count).toBe(3 * 30);
    });
  });

  it('refuse des options invalides', () => {
    const map = heightmap(BOUNDS, plane);
    for (const options of [
      { step: 0 },
      { step: Number.NaN },
      { verticalExaggeration: 0 },
      { verticalExaggeration: -1 },
      { refineLevels: 1.5 },
      { refineLevels: 9 },
      { maxError: -1 },
      { noDataElevation: Number.NaN },
      { bounds: { minX: 0, minY: 0, maxX: 0, maxY: 10 } },
    ]) {
      expect(() => buildTerrain(map, options), JSON.stringify(options)).toThrow(RangeError);
    }
    const single = createHeightmap({
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      columns: 1,
      rows: 1,
      step: 5,
      heights: new Float32Array([100]),
    });
    expect(() => buildTerrain(single)).toThrow(RangeError);
    expect(buildTerrain(single, { bounds: { minX: -10, minY: -10, maxX: 10, maxY: 10 } }).geometry.getAttribute('position').count).toBe(6);
  });
});
