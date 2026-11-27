import { PCFShadowMap, WebGLRenderer, type Object3D, type PerspectiveCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { SceneExtent } from './city/stats';
import { applyFraming, CAMERA_DEFAULTS, computeAspect, createCamera, resizeCamera, updateClipPlanes } from './camera';
import { clearCity, createScene, showCity, type CityScene } from './createScene';
import { frameExtent, type CameraFraming } from './framing';

export interface ViewerOptions {
  /** Ombres portées du soleil (défaut : oui). */
  readonly shadows?: boolean;
}

/** Ce que la vue dessine, pour mesurer la fluidité. */
export interface RenderInfo {
  /** Images par seconde, moyenne de la dernière seconde écoulée. */
  readonly fps: number;
  /** Triangles dessinés à la dernière image (passe d'ombres comprise). */
  readonly triangles: number;
  /** Appels de dessin à la dernière image. */
  readonly calls: number;
  /** Géométries et textures en mémoire graphique (pour vérifier leur libération). */
  readonly geometries: number;
  readonly textures: number;
}

export interface Viewer {
  city: CityScene;
  /** Caméra de la vue (lecture : position, plans de coupe). */
  readonly camera: PerspectiveCamera;
  /** Contrôles de la souris (cible, limites du zoom). */
  readonly controls: OrbitControls;
  /**
   * Affiche une ville (groupe de `buildCity`) à la place du sol de démonstration ou de
   * la ville précédente (libérée), règle le soleil et cadre la caméra sur `extent`.
   */
  showCity(group: Object3D, extent: SceneExtent | null): void;
  /** Retire la ville affichée et libère sa mémoire. */
  clearCity(): void;
  /** Recadre la caméra sur la ville affichée (vue d'ensemble). */
  frameCity(): void;
  /** Fluidité et charge de la dernière seconde. */
  renderInfo(): RenderInfo;
  dispose(): void;
}

/**
 * Monte la vue 3D plein conteneur : rendu WebGL, caméra pilotée à la souris
 * (rotation, zoom, déplacement) et suivi de la taille du conteneur.
 *
 * La logique (cadrage, palette, choix des couches, soleil) est dans des fonctions pures
 * testées sans WebGL : `frameExtent`, `applyFraming`, `showCity`, `buildCity`.
 */
export function createViewer(container: HTMLElement, options: ViewerOptions = {}): Viewer {
  const city = createScene();
  const camera = createCamera(container.clientWidth, container.clientHeight);
  const shadows = options.shadows ?? true;

  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = PCFShadowMap;
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(CAMERA_DEFAULTS.target);
  controls.enableDamping = true;
  // Empêche de passer sous le sol.
  controls.maxPolarAngle = Math.PI / 2 - 0.05;
  controls.minDistance = 5;
  controls.maxDistance = CAMERA_DEFAULTS.far / 2;
  controls.update();

  let extent: SceneExtent | null = null;
  let framing: CameraFraming | null = null;

  const frameCity = (): void => {
    if (!extent) return;
    framing = frameExtent(extent, {
      fov: camera.fov,
      aspect: computeAspect(container.clientWidth, container.clientHeight),
    });
    applyFraming(camera, controls, framing);
    controls.update();
  };

  const resize = (): void => {
    const { clientWidth, clientHeight } = container;
    resizeCamera(camera, clientWidth, clientHeight);
    renderer.setSize(clientWidth, clientHeight);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  let frames = 0;
  let windowStart = performance.now();
  let fps = 0;
  renderer.setAnimationLoop((time: number) => {
    controls.update();
    if (framing) updateClipPlanes(camera, controls.target, framing.radius);
    renderer.render(city.scene, camera);
    frames++;
    if (time - windowStart >= 1000) {
      fps = (frames * 1000) / (time - windowStart);
      frames = 0;
      windowStart = time;
    }
  });

  return {
    city,
    camera,
    controls,
    showCity(group, groupExtent) {
      showCity(city, group, groupExtent, { shadows });
      extent = groupExtent;
      frameCity();
    },
    clearCity() {
      clearCity(city);
      extent = null;
    },
    frameCity,
    renderInfo: () => ({
      fps,
      triangles: renderer.info.render.triangles,
      calls: renderer.info.render.calls,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
    }),
    dispose(): void {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      clearCity(city);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
