/**
 * Vues et zone de test du cadrage (centre historique d'Albi), sans WebGL.
 */
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import type { GeoBBox } from '../../geo/types';
import type { SceneExtent } from '../city/stats';
import { viewOrthoExtents, type ViewSnapshot } from './projection';

export const ALBI_ZONE: GeoBBox = { west: 2.1364, south: 43.924, east: 2.1488, north: 43.933 };

export const ALBI_EXTENT: SceneExtent = { min: { x: -500, y: 140, z: -500 }, max: { x: 500, y: 230, z: 500 } };

/** Vue du ciel : caméra au sud, à 45°, à ~707 m de la cible (l'origine), fenêtre 16:9. */
export function skyView(overrides: Partial<ViewSnapshot> = {}): ViewSnapshot {
  const s = Math.SQRT1_2;
  return {
    mode: 'ciel',
    position: { x: 0, y: 500, z: 500 },
    direction: { x: 0, y: -s, z: -s },
    up: { x: 0, y: s, z: -s },
    referenceDistance: Math.hypot(500, 500),
    fovDeg: 50,
    aspect: 1920 / 1080,
    near: 3.5,
    far: 5000,
    ...overrides,
  };
}

/** Vue piéton : yeux à 1,6 m, regard vers l'est, un peu vers le bas, sujet à 60 m. */
export function pedestrianView(): ViewSnapshot {
  const pitch = (-4 * Math.PI) / 180;
  return {
    mode: 'pieton',
    position: { x: 10, y: 151.6, z: 20 },
    direction: { x: Math.cos(pitch), y: Math.sin(pitch), z: 0 },
    up: { x: -Math.sin(pitch), y: Math.cos(pitch), z: 0 },
    referenceDistance: 60,
    fovDeg: 50,
    aspect: 1920 / 1080,
    near: 0.3,
    far: 3000,
  };
}

/** Caméra three.js de toute la vue (fenêtre entière), en perspective ou orthographique. */
export function viewCamera(view: ViewSnapshot, ortho: boolean): PerspectiveCamera | OrthographicCamera {
  const { halfWidth, halfHeight } = viewOrthoExtents(view);
  const camera = ortho
    ? new OrthographicCamera(-halfWidth, halfWidth, halfHeight, -halfHeight, view.near, view.far)
    : new PerspectiveCamera(view.fovDeg, view.aspect, view.near, view.far);
  camera.position.set(view.position.x, view.position.y, view.position.z);
  camera.up.set(view.up.x, view.up.y, view.up.z);
  const p = view.position;
  const d = view.direction;
  camera.lookAt(new Vector3(p.x + d.x, p.y + d.y, p.z + d.z));
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}

/** Mémoire qui imite `localStorage`. */
export function memoryStorage(): Storage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  };
}
