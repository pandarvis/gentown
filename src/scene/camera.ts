import { PerspectiveCamera, Vector3 } from 'three';
import { clipPlanes, type CameraFraming } from './framing';

/** Réglages par défaut de la caméra. Unité de la scène : le mètre. */
export const CAMERA_DEFAULTS = {
  fov: 50,
  near: 0.5,
  far: 10_000,
  position: new Vector3(260, 220, 320),
  target: new Vector3(0, 0, 0),
} as const;

/**
 * Rapport largeur / hauteur d'une zone d'affichage.
 * Renvoie 1 si une dimension est nulle, négative ou invalide
 * (fenêtre réduite, conteneur pas encore mis en page), pour ne jamais
 * produire une matrice de projection avec NaN ou Infinity.
 */
export function computeAspect(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 1;
  }
  return width / height;
}

/** Crée la caméra perspective de la vue 3D, orientée vers le centre de la scène. */
export function createCamera(width: number, height: number): PerspectiveCamera {
  const camera = new PerspectiveCamera(
    CAMERA_DEFAULTS.fov,
    computeAspect(width, height),
    CAMERA_DEFAULTS.near,
    CAMERA_DEFAULTS.far,
  );
  camera.position.copy(CAMERA_DEFAULTS.position);
  camera.lookAt(CAMERA_DEFAULTS.target);
  return camera;
}

/** Adapte la caméra à une nouvelle taille d'affichage. */
export function resizeCamera(camera: PerspectiveCamera, width: number, height: number): void {
  camera.aspect = computeAspect(width, height);
  camera.updateProjectionMatrix();
}

/** Ce que `applyFraming` règle sur les contrôles de la souris (OrbitControls). */
export interface FramedControls {
  readonly target: Vector3;
  minDistance: number;
  maxDistance: number;
}

/**
 * Place la caméra et les contrôles selon un cadrage (`frameExtent`) : position, cible,
 * plans de coupe et limites du zoom. Pur : ni DOM ni WebGL.
 */
export function applyFraming(camera: PerspectiveCamera, controls: FramedControls, framing: CameraFraming): void {
  camera.position.copy(framing.position);
  controls.target.copy(framing.target);
  controls.minDistance = framing.minDistance;
  controls.maxDistance = framing.maxDistance;
  camera.near = framing.near;
  camera.far = framing.far;
  camera.lookAt(framing.target);
  camera.updateProjectionMatrix();
}

/**
 * Adapte les plans de coupe à la distance actuelle entre la caméra et sa cible
 * (`clipPlanes`), pour une ville de rayon `radius` m. Ne recalcule la projection que si
 * un plan change de plus de 5 %. Renvoie vrai si la projection a changé.
 */
export function updateClipPlanes(camera: PerspectiveCamera, target: Vector3, radius: number): boolean {
  const { near, far } = clipPlanes(camera.position.distanceTo(target), radius);
  const changed = (a: number, b: number): boolean => Math.abs(a - b) > 0.05 * Math.max(a, b);
  if (!changed(camera.near, near) && !changed(camera.far, far)) return false;
  camera.near = near;
  camera.far = far;
  camera.updateProjectionMatrix();
  return true;
}
