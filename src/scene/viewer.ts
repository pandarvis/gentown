import { MathUtils, PCFShadowMap, WebGLRenderer, type Object3D, type PerspectiveCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { CityUserData } from './city/buildCity';
import type { SceneExtent } from './city/stats';
import { applyFraming, CAMERA_DEFAULTS, computeAspect, createCamera, resizeCamera } from './camera';
import { clearCity, createScene, showCity, type CityScene } from './createScene';
import { frameExtent, type CameraFraming } from './framing';
import { createNavigation, SKY, type NavigationController } from './navigation';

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
  /** Contrôles de la souris en vue du ciel (cible, limites du zoom). */
  readonly controls: OrbitControls;
  /** Navigation : vue du ciel et vue à hauteur de piéton (`src/scene/navigation/`). */
  readonly navigation: NavigationController;
  /**
   * Affiche une ville (groupe de `buildCity`) à la place du sol de démonstration ou de
   * la ville précédente (libérée), règle le soleil et cadre la caméra sur `extent`
   * (vue du ciel). Le sol de marche de la vue piéton est lu dans `group.userData.walk`.
   */
  showCity(group: Object3D, extent: SceneExtent | null): void;
  /** Retire la ville affichée et libère sa mémoire. */
  clearCity(): void;
  /** Recadre la caméra sur la ville affichée (vue d'ensemble), sans animation. */
  frameCity(): void;
  /** Fluidité et charge de la dernière seconde. */
  renderInfo(): RenderInfo;
  dispose(): void;
}

/**
 * Monte la vue 3D plein conteneur : rendu WebGL, navigation (vue du ciel à la souris,
 * vue piéton au clavier et à la souris) et suivi de la taille du conteneur.
 *
 * La logique (cadrage, palette, choix des couches, soleil, navigation) est dans des
 * fonctions pures testées sans WebGL : `frameExtent`, `applyFraming`, `showCity`,
 * `buildCity`, `src/scene/navigation/`.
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

  // Vue du ciel : clic gauche pour tourner, clic droit (ou Maj + clic gauche) pour
  // glisser la ville, molette pour zoomer vers le point visé.
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(CAMERA_DEFAULTS.target);
  controls.enableDamping = true;
  // Glisser déplace la ville à plat : la cible ne monte pas dans le ciel.
  controls.screenSpacePanning = false;
  controls.zoomToCursor = true;
  // Jamais à l'horizontale : on ne passe pas sous le sol (la navigation garde aussi la
  // caméra au-dessus du relief).
  controls.maxPolarAngle = MathUtils.degToRad(SKY.maxPolarDeg);
  controls.minDistance = 5;
  controls.maxDistance = CAMERA_DEFAULTS.far / 2;
  controls.update();

  let extent: SceneExtent | null = null;
  let framing: CameraFraming | null = null;

  const navigation = createNavigation({
    camera,
    controls,
    element: renderer.domElement,
    pickTargets: () => (city.city ? [city.city] : [city.ground]),
  });

  const computeFraming = (): CameraFraming | null =>
    extent
      ? frameExtent(extent, { fov: camera.fov, aspect: computeAspect(container.clientWidth, container.clientHeight) })
      : null;

  const frameCity = (): void => {
    framing = computeFraming();
    if (!framing) return;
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
  let last: number | null = null;
  renderer.setAnimationLoop((time: number) => {
    // Clavier, marche, transitions, limites de la vue du ciel et plans de coupe.
    navigation.update(last === null ? 0 : time - last);
    last = time;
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
    navigation,
    showCity(group, groupExtent) {
      showCity(city, group, groupExtent, { shadows });
      extent = groupExtent;
      const walk = (group.userData as Partial<CityUserData>).walk ?? null;
      navigation.setCity(walk, computeFraming(), extent);
      frameCity();
    },
    clearCity() {
      clearCity(city);
      extent = null;
      framing = null;
      navigation.setCity(null, null, null);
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
      navigation.dispose();
      clearCity(city);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
