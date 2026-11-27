import { WebGLRenderer } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CAMERA_DEFAULTS, createCamera, resizeCamera } from './camera';
import { createScene, type CityScene } from './createScene';

export interface Viewer {
  city: CityScene;
  dispose(): void;
}

/**
 * Monte la vue 3D plein conteneur : rendu WebGL, caméra pilotée à la souris
 * (rotation, zoom, déplacement) et suivi de la taille du conteneur.
 */
export function createViewer(container: HTMLElement): Viewer {
  const city = createScene();
  const camera = createCamera(container.clientWidth, container.clientHeight);

  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(CAMERA_DEFAULTS.target);
  controls.enableDamping = true;
  // Empêche de passer sous le sol.
  controls.maxPolarAngle = Math.PI / 2 - 0.05;
  controls.minDistance = 5;
  controls.maxDistance = CAMERA_DEFAULTS.far / 2;
  controls.update();

  const resize = (): void => {
    const { clientWidth, clientHeight } = container;
    resizeCamera(camera, clientWidth, clientHeight);
    renderer.setSize(clientWidth, clientHeight);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(city.scene, camera);
  });

  return {
    city,
    dispose(): void {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
