/**
 * Pilote de la navigation dans la vue 3D : vue du ciel (OrbitControls bornés) et vue à
 * hauteur de piéton (clavier et souris), transitions de l'une à l'autre.
 *
 * Toute la logique (sol, murs, limites, touches, animations) est dans les modules purs
 * voisins, testés sans WebGL ; ici, on ne fait que brancher les événements du navigateur
 * et appliquer les poses à la caméra.
 */
import { MathUtils, Raycaster, Vector2, Vector3, type Object3D, type PerspectiveCamera } from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ScenePoint } from '../../geo/sceneAxes';
import type { SceneExtent } from '../city/stats';
import { clipPlanes, type CameraFraming } from '../framing';
import { compassHeading } from './compass';
import { isTypingTarget, moveActionOf, moveInputOf, type MoveAction } from './keys';
import {
  eyePosition,
  landPedestrian,
  lookBy,
  lookDirection,
  stepPedestrian,
  type PedestrianState,
} from './pedestrian';
import { INITIAL_NAVIGATION, SKY, WALK, type NavigationState } from './settings';
import { constrainSky, sceneBoundsOf, skyPanDelta, skyPoseOver, type SkyLimits } from './sky';
import { advanceTransition, poseLookingAt, transitionDuration, type CameraPose, type Transition } from './transition';
import { createWalkSurface, type WalkInputs, type WalkSurface } from './walkSurface';

/** Messages affichés à l'utilisatrice (en français). */
export const NAVIGATION_NOTICES = {
  noCity: 'La vue piéton sera possible quand la ville sera construite.',
  noSpot: 'Impossible de se poser ici : visez une rue ou une place dans la zone.',
} as const;

export interface NavigationOptions {
  readonly camera: PerspectiveCamera;
  readonly controls: OrbitControls;
  /** Élément de la vue (le canevas WebGL) : souris et double-clic. */
  readonly element: HTMLElement;
  /** Objets visés au double-clic (la ville affichée). */
  pickTargets(): Object3D[];
  /** Vrai si l'utilisatrice préfère réduire les animations (par défaut : `prefers-reduced-motion`). */
  reducedMotion?(): boolean;
}

export interface NavigationController {
  /** État courant (mode, transition, vue piéton possible, « Plus vite »). */
  state(): NavigationState;
  /** Prévient à chaque changement d'état ; renvoie la fonction de désabonnement. */
  subscribe(listener: (state: NavigationState) => void): () => void;
  /** Prévient d'un message à afficher (« Impossible de se poser ici… »). */
  onNotice(listener: (message: string) => void): () => void;
  /** Cap de la vue (degrés, 0 = nord, 90 = est). */
  heading(): number;
  /** Le piéton (position, regard), ou `null` en vue du ciel. */
  pedestrian(): PedestrianState | null;
  /** Ville affichée : son sol de marche, son cadrage et son emprise (`null` : aucune ville). */
  setCity(walk: WalkInputs | null, framing: CameraFraming | null, extent: SceneExtent | null): void;
  /** Revient à la vue du ciel, au-dessus de l'endroit où l'on marchait. */
  toSky(): void;
  /**
   * Se pose à hauteur de piéton à l'endroit visé : le point de l'écran (`clientX`,
   * `clientY`), ou le centre de l'écran. Faux s'il n'y a pas où se poser (un message suit).
   */
  toPedestrian(at?: { readonly clientX: number; readonly clientY: number }): boolean;
  /** Revient au cadrage d'ensemble (vue du ciel, nord en haut de la ville). */
  recenter(): void;
  /** Tourne la vue vers le nord. */
  faceNorth(): void;
  /** Option « Plus vite » de la vue piéton. */
  setFast(fast: boolean): void;
  /** Une image : clavier, marche, animations, limites, plans de coupe. */
  update(dtMs: number): void;
  dispose(): void;
}

const DEG = Math.PI / 180;

function toVector(p: ScenePoint): Vector3 {
  return new Vector3(p.x, p.y, p.z);
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

/** Monte la navigation sur la caméra et les contrôles de la vue. */
export function createNavigation(options: NavigationOptions): NavigationController {
  const { camera, controls, element } = options;
  const reducedMotion = options.reducedMotion ?? prefersReducedMotion;

  let state: NavigationState = INITIAL_NAVIGATION;
  const listeners = new Set<(state: NavigationState) => void>();
  const noticeListeners = new Set<(message: string) => void>();
  const setState = (patch: Partial<NavigationState>): void => {
    const next = { ...state, ...patch };
    if ((Object.keys(patch) as (keyof NavigationState)[]).every((k) => Object.is(next[k], state[k]))) return;
    state = next;
    for (const listener of [...listeners]) listener(state);
  };
  const notice = (message: string): void => {
    for (const listener of [...noticeListeners]) listener(message);
  };

  let surface: WalkSurface | null = null;
  let framing: CameraFraming | null = null;
  let limits: SkyLimits | null = null;
  let walker: PedestrianState | null = null;
  let transition: (Transition & { onDone(): void }) | null = null;
  const actions = new Set<MoveAction>();

  // --- Caméra ---------------------------------------------------------------------

  const forward = new Vector3();
  const up = new Vector3();
  const currentPose = (): CameraPose => {
    camera.getWorldDirection(forward);
    const target = camera.position.clone().add(forward);
    return poseLookingAt(camera.position, target);
  };
  const applyPose = (pose: CameraPose): void => {
    camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    const d = lookDirection(pose.heading, pose.pitch);
    camera.lookAt(pose.position.x + d.x, pose.position.y + d.y, pose.position.z + d.z);
  };
  const headingRad = (): number => {
    camera.getWorldDirection(forward);
    up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    return compassHeading(forward, up) * DEG;
  };

  /** Plans de coupe selon la distance au sujet (`d`), le plan proche jamais sous 0,3 m. */
  const setClipPlanes = (d: number): void => {
    if (!framing) return;
    const planes = clipPlanes(d, framing.radius);
    const near = MathUtils.clamp(planes.near, 0.3, 50);
    const far = Math.max(planes.far, near * 10);
    const changed = (a: number, b: number): boolean => Math.abs(a - b) > 0.05 * Math.max(a, b);
    if (!changed(camera.near, near) && !changed(camera.far, far)) return;
    camera.near = near;
    camera.far = far;
    camera.updateProjectionMatrix();
  };

  const groundY = (x: number, z: number): number => (surface ? surface.groundAt({ x, y: 0 - z }).altitude : NaN);

  const startTransition = (kind: 'mode' | 'recentrer', to: CameraPose, onDone: () => void): void => {
    controls.enabled = false;
    transition = { from: currentPose(), to, durationMs: transitionDuration(kind, reducedMotion()), elapsedMs: 0, onDone };
    setState({ transition: true });
    if (transition.durationMs <= 0) update(0);
  };

  /** Rend la main aux contrôles de la vue du ciel, caméra en `position` visant `target`. */
  const enterSky = (position: ScenePoint, target: ScenePoint): void => {
    walker = null;
    camera.position.copy(toVector(position));
    controls.target.copy(toVector(target));
    camera.lookAt(controls.target);
    controls.enabled = true;
    controls.update();
    element.style.cursor = '';
  };

  // --- Actions --------------------------------------------------------------------

  const pickAt = (clientX: number, clientY: number): Vector3 | null => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const raycaster = new Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObjects(options.pickTargets(), true).find((h) => Number.isFinite(h.point.x));
    return hit ? hit.point.clone() : null;
  };

  const screenCenter = (): { clientX: number; clientY: number } => {
    const rect = element.getBoundingClientRect();
    return { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
  };

  /** Point du sol visé à l'écran, ou à défaut la cible de la vue du ciel. */
  const aimedPoint = (at: { clientX: number; clientY: number }): Vector3 | null =>
    pickAt(at.clientX, at.clientY) ?? (state.mode === 'ciel' ? controls.target.clone() : null);

  const toPedestrian = (at?: { readonly clientX: number; readonly clientY: number }): boolean => {
    if (transition) return false;
    if (!surface) {
      notice(NAVIGATION_NOTICES.noCity);
      return false;
    }
    const aimed = aimedPoint(at ?? screenCenter());
    const landing = aimed ? landPedestrian(surface, { x: aimed.x, y: 0 - aimed.z }, walker?.heading ?? headingRad()) : null;
    if (!landing) {
      notice(NAVIGATION_NOTICES.noSpot);
      return false;
    }
    const arriving = walker ? { ...landing, pitch: walker.pitch } : landing;
    walker = null;
    setState({ mode: 'pieton' });
    startTransition('mode', { position: eyePosition(arriving), heading: arriving.heading, pitch: arriving.pitch }, () => {
      walker = arriving;
      element.style.cursor = 'grab';
    });
    return true;
  };

  const toSky = (): void => {
    if (transition || state.mode === 'ciel' || !walker) return;
    const from = walker;
    const distance = MathUtils.clamp(SKY.returnDistance, controls.minDistance, controls.maxDistance);
    const over = skyPoseOver({ x: from.point.x, y: from.feet, z: 0 - from.point.y }, from.heading, distance);
    const fixed = limits ? constrainSky(over.camera, over.target, limits) : null;
    const { camera: position, target } = fixed ?? over;
    setState({ mode: 'ciel' });
    startTransition('mode', poseLookingAt(position, target), () => enterSky(position, target));
  };

  const recenter = (): void => {
    if (transition || !framing) return;
    const { position, target } = framing;
    const kind = state.mode === 'pieton' ? 'mode' : 'recentrer';
    setState({ mode: 'ciel' });
    walker = null;
    startTransition(kind, poseLookingAt(position, target), () => enterSky(position, target));
  };

  const faceNorth = (): void => {
    if (transition) return;
    if (state.mode === 'pieton' && walker) {
      const w = walker;
      startTransition('recentrer', { position: eyePosition(w), heading: 0, pitch: w.pitch }, () => {
        walker = { ...w, heading: 0 };
      });
      return;
    }
    const target = controls.target.clone();
    const offset = camera.position.clone().sub(target);
    const distance = offset.length();
    const pitch = -Math.asin(MathUtils.clamp(offset.y / Math.max(distance, 1e-9), -1, 1));
    const d = lookDirection(0, pitch);
    const position = { x: target.x - d.x * distance, y: target.y - d.y * distance, z: target.z - d.z * distance };
    startTransition('recentrer', { position, heading: 0, pitch }, () => enterSky(position, target));
  };

  // --- Image par image ------------------------------------------------------------

  const updateSky = (dt: number): void => {
    const input = moveInputOf(actions);
    if (input.turn !== 0) {
      // Tourner autour de la cible (sens horaire vu d'en haut pour « droite »).
      const angle = -input.turn * WALK.turnSpeedDeg * DEG * dt;
      const offset = camera.position.clone().sub(controls.target).applyAxisAngle(new Vector3(0, 1, 0), angle);
      camera.position.copy(controls.target).add(offset);
    }
    if (input.forward !== 0 || input.strafe !== 0) {
      const distance = camera.position.distanceTo(controls.target);
      const delta = skyPanDelta(headingRad(), input.forward, input.strafe, distance, dt * (input.fast ? 2.5 : 1));
      controls.target.x += delta.x;
      controls.target.z += delta.z;
      camera.position.x += delta.x;
      camera.position.z += delta.z;
    }
    controls.update();
    if (limits) {
      const fixed = constrainSky(camera.position, controls.target, limits);
      if (fixed) {
        camera.position.copy(toVector(fixed.camera));
        controls.target.copy(toVector(fixed.target));
        camera.lookAt(controls.target);
      }
    }
    setClipPlanes(camera.position.distanceTo(controls.target));
  };

  const updateWalker = (dt: number): void => {
    if (!walker || !surface) return;
    walker = stepPedestrian(walker, moveInputOf(actions, state.fast), dt, surface);
    applyPose({ position: eyePosition(walker), heading: walker.heading, pitch: walker.pitch });
    setClipPlanes(0);
  };

  function update(dtMs: number): void {
    const dt = Math.max(0, dtMs) / 1000;
    if (transition) {
      const step = advanceTransition(transition, dtMs);
      transition = { ...step.transition, onDone: transition.onDone };
      applyPose(step.pose);
      const ground = groundY(step.pose.position.x, step.pose.position.z);
      setClipPlanes(Number.isFinite(ground) ? Math.max(0, step.pose.position.y - ground) : 0);
      if (step.done) {
        const done = transition.onDone;
        transition = null;
        done();
        setState({ transition: false });
      }
      return;
    }
    if (state.mode === 'pieton') updateWalker(dt);
    else updateSky(dt);
  }

  // --- Événements -----------------------------------------------------------------

  /** Le clavier est à la navigation quand on ne tape pas ailleurs (champ, autre panneau). */
  const ownsKeyboard = (event: KeyboardEvent): boolean => {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const target = event.target as (Element & { isContentEditable?: boolean; type?: string }) | null;
    if (isTypingTarget(target)) return false;
    if (!target || typeof target.closest !== 'function') return true;
    if (target === document.body || target === document.documentElement || element.contains(target)) return true;
    return target.closest('[data-navigation-keys]') !== null;
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!ownsKeyboard(event)) return;
    if (event.key === 'Escape' && state.mode === 'pieton') {
      toSky();
      return;
    }
    const action = moveActionOf(event.code, event.key);
    if (!action) return;
    actions.add(action);
    if (event.key.startsWith('Arrow')) event.preventDefault();
  };
  const onKeyUp = (event: KeyboardEvent): void => {
    const action = moveActionOf(event.code, event.key);
    if (action) actions.delete(action);
  };
  const onBlur = (): void => actions.clear();

  let drag: { id: number; x: number; y: number } | null = null;
  const onPointerDown = (event: PointerEvent): void => {
    if (state.mode !== 'pieton' || transition || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    element.setPointerCapture?.(event.pointerId);
    element.style.cursor = 'grabbing';
  };
  const onPointerMove = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.id || !walker) return;
    // Plus aucun bouton enfoncé (relâché hors de la fenêtre) : le glisser est fini.
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      onPointerUp(event);
      return;
    }
    walker = lookBy(walker, event.clientX - drag.x, event.clientY - drag.y);
    drag = { ...drag, x: event.clientX, y: event.clientY };
  };
  function onPointerUp(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    if (element.hasPointerCapture?.(event.pointerId)) element.releasePointerCapture(event.pointerId);
    if (state.mode === 'pieton') element.style.cursor = 'grab';
  }
  const onDoubleClick = (event: MouseEvent): void => {
    event.preventDefault();
    toPedestrian({ clientX: event.clientX, clientY: event.clientY });
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  element.addEventListener('pointerdown', onPointerDown);
  element.addEventListener('pointermove', onPointerMove);
  element.addEventListener('pointerup', onPointerUp);
  element.addEventListener('pointercancel', onPointerUp);
  element.addEventListener('lostpointercapture', onPointerUp);
  element.addEventListener('dblclick', onDoubleClick);

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    onNotice(listener) {
      noticeListeners.add(listener);
      return () => void noticeListeners.delete(listener);
    },
    heading: () => headingRad() / DEG,
    pedestrian: () => walker,
    setCity(walk, cityFraming, extent) {
      transition = null;
      walker = null;
      actions.clear();
      surface = walk ? createWalkSurface(walk) : null;
      framing = cityFraming;
      limits =
        walk || extent
          ? {
              bounds: walk
                ? sceneBoundsOf(walk.bounds)
                : { minX: extent!.min.x, maxX: extent!.max.x, minZ: extent!.min.z, maxZ: extent!.max.z },
              minTargetY: extent ? extent.min.y : -Infinity,
              maxTargetY: extent ? extent.max.y : Infinity,
              groundY,
              clearance: SKY.groundClearance,
            }
          : null;
      controls.enabled = true;
      element.style.cursor = '';
      setState({ mode: 'ciel', transition: false, canWalk: surface !== null });
    },
    toSky,
    toPedestrian,
    recenter,
    faceNorth,
    setFast: (fast) => setState({ fast }),
    update,
    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('pointermove', onPointerMove);
      element.removeEventListener('pointerup', onPointerUp);
      element.removeEventListener('pointercancel', onPointerUp);
      element.removeEventListener('lostpointercapture', onPointerUp);
      element.removeEventListener('dblclick', onDoubleClick);
      listeners.clear();
      noticeListeners.clear();
    },
  };
}
