import { PerspectiveCamera, Vector3 } from 'three';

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
