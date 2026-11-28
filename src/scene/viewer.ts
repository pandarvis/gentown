import { MathUtils, OrthographicCamera, PCFShadowMap, Vector3, WebGLRenderer, type Camera, type Object3D, type PerspectiveCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ScenePoint } from '../geo/sceneAxes';
import type { CityUserData } from './city/buildCity';
import type { SceneExtent } from './city/stats';
import { applyFraming, CAMERA_DEFAULTS, computeAspect, createCamera, resizeCamera } from './camera';
import { clearCity, createScene, showCity, type CityScene } from './createScene';
import { frameExtent, type CameraFraming } from './framing';
import { FRAMING_LAYOUT, orthoHalfHeight, type Projection, type ViewSnapshot, type Viewport } from './exportFrame';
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
   * `keepView` : la même zone reconstruite (niveau de détail changé) ; caméra, mode de
   * navigation et sol de marche restent tels quels.
   */
  showCity(group: Object3D, extent: SceneExtent | null, options?: { readonly keepView?: boolean }): void;
  /** Retire la ville affichée et libère sa mémoire. */
  clearCity(): void;
  /**
   * Point visé (scène) : la cible des contrôles en vue du ciel, l'œil en vue piéton et
   * pendant les transitions. Centre des façades du mode Détaillé (`bindCityView`).
   */
  viewFocus(): ScenePoint;
  /** Recadre la caméra sur la ville affichée (vue d'ensemble), sans animation. */
  frameCity(): void;
  /**
   * Projection de l'image : perspective (la caméra de navigation) ou orthographique,
   * déduite d'elle à vue équivalente (même position, même regard, même taille au point
   * visé). La navigation continue de déplacer la caméra perspective.
   */
  setProjection(projection: Projection): void;
  projection(): Projection;
  /** Caméra de la dernière image (perspective ou orthographique). */
  renderCamera(): Camera;
  /**
   * Instantané de la caméra de navigation, avec la distance du point visé au centre.
   * `fresh` (par défaut) : en vue piéton, nouveau lancer de rayon au centre de l'écran ;
   * sinon, la distance mesurée il y a moins d'une demi-seconde peut servir.
   */
  viewSnapshot(fresh?: boolean): ViewSnapshot;
  /** Taille de la vue (pixels CSS). */
  viewport(): Viewport;
  /** Boîte englobante de la ville affichée (scène), `null` sans ville. */
  cityExtent(): SceneExtent | null;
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

  // Vue orthographique (mode « Cadrer ») : recopiée de la caméra perspective à chaque image.
  const ortho = new OrthographicCamera(-1, 1, 1, -1, CAMERA_DEFAULTS.near, CAMERA_DEFAULTS.far);
  let projection: Projection = 'perspective';
  let shown: Camera = camera;

  const navigation = createNavigation({
    camera,
    controls,
    element: renderer.domElement,
    pickTargets: () => (city.city ? [city.city] : [city.ground]),
    pickCamera: () => shown,
  });

  // Distance du point visé au centre de l'écran. Vue du ciel : la cible des contrôles.
  // Vue piéton et transitions : lancer de rayon au centre, au plus deux fois par seconde
  // (gardé entre deux), sinon une distance par défaut.
  let aimed: { distance: number; at: number } = { distance: FRAMING_LAYOUT.pedestrianReferenceDistance, at: -Infinity };
  const referenceDistance = (fresh: boolean): number => {
    const nav = navigation.state();
    if (nav.mode === 'ciel' && !nav.transition) return Math.max(1e-3, camera.position.distanceTo(controls.target));
    const now = performance.now();
    if (fresh || now - aimed.at > 500) {
      aimed = { distance: navigation.centerDistance() ?? FRAMING_LAYOUT.pedestrianReferenceDistance, at: now };
    }
    return aimed.distance;
  };

  const syncOrtho = (): void => {
    const halfHeight = orthoHalfHeight(referenceDistance(false), camera.fov);
    const halfWidth = halfHeight * camera.aspect;
    ortho.position.copy(camera.position);
    ortho.quaternion.copy(camera.quaternion);
    if (ortho.top !== halfHeight || ortho.right !== halfWidth || ortho.near !== camera.near || ortho.far !== camera.far) {
      ortho.left = -halfWidth;
      ortho.right = halfWidth;
      ortho.top = halfHeight;
      ortho.bottom = -halfHeight;
      ortho.near = camera.near;
      ortho.far = camera.far;
      ortho.updateProjectionMatrix();
    }
    ortho.updateMatrixWorld();
  };

  const viewSnapshot = (fresh = true): ViewSnapshot => {
    camera.updateMatrixWorld();
    const direction = camera.getWorldDirection(new Vector3());
    const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion).normalize();
    const p = camera.position;
    return {
      mode: navigation.state().mode,
      position: { x: p.x, y: p.y, z: p.z },
      direction: { x: direction.x, y: direction.y, z: direction.z },
      up: { x: up.x, y: up.y, z: up.z },
      referenceDistance: referenceDistance(fresh),
      fovDeg: camera.fov,
      aspect: camera.aspect,
      near: camera.near,
      far: camera.far,
    };
  };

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
    if (projection === 'orthographique') syncOrtho();
    shown = projection === 'orthographique' ? ortho : camera;
    renderer.render(city.scene, shown);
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
    showCity(group, groupExtent, options) {
      showCity(city, group, groupExtent, { shadows });
      extent = groupExtent;
      // Même zone reconstruite (niveau de détail) : la caméra, le mode et le sol de marche
      // (emprises et relief inchangés) restent tels quels.
      if (options?.keepView && framing) return;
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
    viewFocus() {
      const nav = navigation.state();
      const p = nav.mode === 'ciel' && !nav.transition ? controls.target : camera.position;
      return { x: p.x, y: p.y, z: p.z };
    },
    frameCity,
    setProjection(next) {
      projection = next;
      if (next === 'orthographique') syncOrtho();
      shown = next === 'orthographique' ? ortho : camera;
    },
    projection: () => projection,
    renderCamera: () => shown,
    viewSnapshot,
    viewport: () => ({ width: container.clientWidth, height: container.clientHeight }),
    cityExtent: () => extent,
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
