/**
 * Pilote de la navigation dans la vue 3D : vue du ciel (OrbitControls bornés) et vue à
 * hauteur de piéton (clavier et souris), transitions de l'une à l'autre.
 *
 * Toute la logique (sol, murs, limites, touches, animations) est dans les modules purs
 * voisins, testés sans WebGL ; ici, on ne fait que brancher les événements du navigateur
 * et appliquer les poses à la caméra.
 */
import { MathUtils, Plane, Raycaster, Vector2, Vector3, type Camera, type Object3D, type PerspectiveCamera } from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ScenePoint } from '../../geo/sceneAxes';
import type { SceneExtent } from '../city/stats';
import { clipPlanes, type CameraFraming } from '../framing';
import { compassHeading } from './compass';
import { isTypingTarget, moveActionOf, moveInputOf, type MoveAction } from './keys';
import {
  clampPitch,
  eyePosition,
  landPedestrian,
  lookBy,
  lookDirection,
  stepPedestrian,
  type PedestrianState,
} from './pedestrian';
import { INITIAL_NAVIGATION, SKY, SKY_ZOOM, TRANSITION, WALK, type NavigationMode, type NavigationState } from './settings';
import { constrainSky, sceneBoundsOf, skyPanDelta, skyPoseOver, type SkyLimits } from './sky';
import {
  anchoredSkyPose,
  glideStep,
  maxPolarForCursor,
  orbitAngles,
  quarterTurnGoal,
  tiltAfterZoom,
  wheelNotches,
  zoomGoalDistance,
  type ScreenPoint,
  type TurnDirection,
  type ZoomPose,
} from './skyZoom';
import {
  advanceTransition,
  easeInOutCubic,
  poseLookingAt,
  shortestAngle,
  transitionDuration,
  type CameraPose,
  type Transition,
} from './transition';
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
  /** Rotation de la vue du ciel par quarts de tour (par défaut `SKY.quarterTurns` : désactivée). */
  quarterTurns?: boolean;
  /**
   * Caméra affichée, pour viser au double-clic (par défaut `camera`). Différente quand la
   * vue est rendue en orthographique (mode « Cadrer ») : on vise ce que l'on voit.
   */
  pickCamera?(): Camera;
}

/** Un point de vue à rejoindre (vue enregistrée) : mode, position de la caméra, point visé. */
export interface ViewGoal {
  readonly mode: NavigationMode;
  readonly position: ScenePoint;
  readonly target: ScenePoint;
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
  /** Vrai si la vue du ciel tourne par quarts de tour (option) ; faux : rotation libre. */
  readonly quarterTurns: boolean;
  /** Tourne la vue du ciel d'un quart de tour (avec l'option `quarterTurns` seulement). */
  turnQuarter(direction: TurnDirection): void;
  /**
   * Rejoint un point de vue (vue enregistrée), animé : vue du ciel (caméra et cible,
   * gardées dans la zone) ou vue piéton (posé au plus près de `position`, regard vers
   * `target`). Faux si c'est impossible (transition en cours, pas de ville, pas où se poser).
   */
  goToView(goal: ViewGoal): boolean;
  /** Cible de la vue du ciel (point visé au centre de l'écran). */
  skyTarget(): ScenePoint;
  /**
   * Distance (m) de la caméra à la ville au centre de l'écran (lancer de rayon), `null`
   * si rien n'est touché (ciel, hors de la ville).
   */
  centerDistance(): number | null;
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
  const quarterTurns: boolean = options.quarterTurns ?? SKY.quarterTurns;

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
  /** Zoom en cours (vue du ciel) : point visé, fixe à l'écran ; pose courante et pose visée. */
  let glide: {
    readonly anchor: ScenePoint;
    readonly ndc: ScreenPoint;
    /** Distance de la caméra au point visé, par mètre de distance à la cible (homothétie). */
    readonly alongPerDistance: number;
    readonly clientX: number;
    readonly clientY: number;
    readonly current: ZoomPose;
    readonly goal: ZoomPose;
  } | null = null;
  /** Quart de tour en cours (azimuts en radians, voir `skyZoom.ts`). */
  let turn: { readonly from: number; readonly to: number; readonly elapsedMs: number; readonly durationMs: number } | null =
    null;
  /** Azimut tenu avec les quarts de tour (`null` : celui de la caméra, pris à la prochaine image). */
  let lockedTheta: number | null = null;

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
    glide = null;
    turn = null;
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
    lockedTheta = null;
    element.style.cursor = '';
  };

  // --- Actions --------------------------------------------------------------------

  /** Rayon de la caméra par le point (`clientX`, `clientY`) de l'écran ; `null` si la vue n'a pas de taille. */
  const rayAt = (clientX: number, clientY: number, from: Camera = camera): { raycaster: Raycaster; ndc: Vector2 } | null => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const raycaster = new Raycaster();
    from.updateMatrixWorld();
    raycaster.setFromCamera(ndc, from);
    return { raycaster, ndc };
  };

  /** Point de la ville vu au pixel (`clientX`, `clientY`), dans la caméra affichée. */
  const pickAt = (clientX: number, clientY: number): Vector3 | null => {
    const ray = rayAt(clientX, clientY, options.pickCamera?.() ?? camera);
    if (!ray) return null;
    const hit = ray.raycaster.intersectObjects(options.pickTargets(), true).find((h) => Number.isFinite(h.point.x));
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

  const goToView = (goal: ViewGoal): boolean => {
    if (transition) return false;
    if (goal.mode === 'pieton') {
      if (!surface) {
        notice(NAVIGATION_NOTICES.noCity);
        return false;
      }
      const look = poseLookingAt(goal.position, goal.target);
      const landing = landPedestrian(surface, { x: goal.position.x, y: 0 - goal.position.z }, look.heading);
      if (!landing) {
        notice(NAVIGATION_NOTICES.noSpot);
        return false;
      }
      const arriving = { ...landing, pitch: clampPitch(look.pitch) };
      const kind = state.mode === 'pieton' ? 'recentrer' : 'mode';
      walker = null;
      setState({ mode: 'pieton' });
      startTransition(kind, { position: eyePosition(arriving), heading: arriving.heading, pitch: arriving.pitch }, () => {
        walker = arriving;
        element.style.cursor = 'grab';
      });
      return true;
    }
    const fixed = limits ? constrainSky(goal.position, goal.target, limits) : null;
    const { camera: position, target } = fixed ?? { camera: goal.position, target: goal.target };
    const kind = state.mode === 'pieton' ? 'mode' : 'recentrer';
    walker = null;
    setState({ mode: 'ciel' });
    startTransition(kind, poseLookingAt(position, target), () => enterSky(position, target));
    return true;
  };

  const centerDistance = (): number | null => {
    const center = screenCenter();
    const ray = rayAt(center.clientX, center.clientY);
    if (!ray) return null;
    const hit = ray.raycaster.intersectObjects(options.pickTargets(), true).find((h) => Number.isFinite(h.distance));
    return hit ? hit.distance : null;
  };

  // --- Zoom de la vue du ciel (`skyZoom.ts`) -------------------------------------

  /**
   * Point visé sous la souris : la ville touchée, sinon le plan horizontal de la cible ;
   * à défaut (au-dessus de l'horizon), la cible, au centre de l'écran.
   */
  const aimForZoom = (clientX: number, clientY: number): { anchor: ScenePoint; ndc: ScreenPoint } => {
    const ray = rayAt(clientX, clientY);
    if (ray) {
      const hit = ray.raycaster.intersectObjects(options.pickTargets(), true).find((h) => Number.isFinite(h.point.x));
      const point = hit?.point ?? ray.raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -controls.target.y), new Vector3());
      if (point && point.distanceTo(camera.position) > 1e-3) {
        return { anchor: { x: point.x, y: point.y, z: point.z }, ndc: { x: ray.ndc.x, y: ray.ndc.y } };
      }
    }
    const target = controls.target;
    return { anchor: { x: target.x, y: target.y, z: target.z }, ndc: { x: 0, y: 0 } };
  };

  /**
   * Un cran de molette (ou une fraction) vers le point (`clientX`, `clientY`) : fixe la
   * distance et l'inclinaison visées ; la caméra y glisse image par image (`updateSky`),
   * tout de suite si l'utilisatrice préfère réduire les animations.
   */
  const zoomBy = (notches: number, clientX: number, clientY: number): void => {
    const { phi, distance: orbit } = orbitAngles(camera.position, controls.target);
    if (!(orbit > 0)) return;
    const sameSpot = glide !== null && Math.hypot(clientX - glide.clientX, clientY - glide.clientY) < SKY_ZOOM.reanchorPixels;
    let next: { anchor: ScenePoint; ndc: ScreenPoint; alongPerDistance: number; current: ZoomPose; from: ZoomPose };
    if (glide && sameSpot) {
      // Même endroit (pavé tactile, molette qui défile) : même point visé, on repart de la pose visée.
      next = { ...glide, from: glide.goal };
    } else {
      const aim = aimForZoom(clientX, clientY);
      const current = { distance: orbit, polarDeg: phi / DEG };
      // Nouveau point visé pendant un zoom : la part du zoom qui restait à faire est gardée.
      const from = glide
        ? { distance: (orbit * glide.goal.distance) / glide.current.distance, polarDeg: glide.goal.polarDeg }
        : current;
      const along = camera.position.distanceTo(toVector(aim.anchor));
      next = { anchor: aim.anchor, ndc: aim.ndc, alongPerDistance: along / orbit, current, from };
    }
    const distance = zoomGoalDistance(next.from.distance, notches, controls.minDistance, controls.maxDistance);
    const tilted = tiltAfterZoom(next.from.polarDeg, next.from.distance, distance, notches);
    // Le point visé reste sous l'horizon (sans redresser une vue déjà plus inclinée).
    const polarDeg = Math.min(tilted, Math.max(maxPolarForCursor(next.ndc.y, camera.fov), phi / DEG));
    const goal = { distance, polarDeg };
    glide = {
      anchor: next.anchor,
      ndc: next.ndc,
      alongPerDistance: next.alongPerDistance,
      clientX,
      clientY,
      current: reducedMotion() ? goal : next.current,
      goal,
    };
    if (reducedMotion()) update(0);
  };

  /** Place la caméra pour le zoom en cours ; faux si c'est impossible (le zoom s'arrête). */
  const applyGlide = (pose: ZoomPose): boolean => {
    if (!glide) return false;
    const { theta } = orbitAngles(camera.position, controls.target);
    const placed = anchoredSkyPose({
      anchor: glide.anchor,
      ndc: glide.ndc,
      theta,
      phi: pose.polarDeg * DEG,
      distance: pose.distance,
      along: pose.distance * glide.alongPerDistance,
      fovDeg: camera.fov,
      aspect: camera.aspect,
    });
    if (!placed) return false;
    camera.position.copy(toVector(placed.camera));
    controls.target.copy(toVector(placed.target));
    camera.lookAt(controls.target);
    return true;
  };

  /** Fait tourner la caméra autour de la cible jusqu'à l'azimut `theta` (radians). */
  const setAzimuth = (theta: number): void => {
    const offset = camera.position.clone().sub(controls.target);
    const current = Math.atan2(offset.x, offset.z);
    offset.applyAxisAngle(new Vector3(0, 1, 0), theta - current);
    camera.position.copy(controls.target).add(offset);
    camera.lookAt(controls.target);
  };

  const turnQuarter = (direction: TurnDirection): void => {
    if (!quarterTurns || transition || state.mode !== 'ciel') return;
    const { theta } = orbitAngles(camera.position, controls.target);
    // Deux appuis rapprochés font un demi-tour : on part de l'azimut que visait le quart de tour en cours.
    const goal = quarterTurnGoal(turn ? turn.to : (lockedTheta ?? theta), direction);
    let delta = shortestAngle(theta, goal);
    if (direction === 'gauche' && delta < 0) delta += 2 * Math.PI;
    if (direction === 'droite' && delta > 0) delta -= 2 * Math.PI;
    turn = { from: theta, to: theta + delta, elapsedMs: 0, durationMs: reducedMotion() ? 0 : TRANSITION.quarterTurnMs };
    if (turn.durationMs <= 0) update(0);
  };

  // --- Image par image ------------------------------------------------------------

  const updateSky = (dt: number): void => {
    const input = moveInputOf(actions);
    if (turn) {
      const elapsedMs = turn.elapsedMs + dt * 1000;
      const done = turn.durationMs <= 0 || elapsedMs >= turn.durationMs;
      setAzimuth(turn.from + (turn.to - turn.from) * (done ? 1 : easeInOutCubic(elapsedMs / turn.durationMs)));
      if (done) lockedTheta = turn.to;
      turn = done ? null : { ...turn, elapsedMs };
    } else if (input.turn !== 0 && !quarterTurns) {
      // Tourner autour de la cible (sens horaire vu d'en haut pour « droite »).
      const angle = -input.turn * WALK.turnSpeedDeg * DEG * dt;
      const offset = camera.position.clone().sub(controls.target).applyAxisAngle(new Vector3(0, 1, 0), angle);
      camera.position.copy(controls.target).add(offset);
    }
    if (input.forward !== 0 || input.strafe !== 0) {
      glide = null; // le point visé ne peut pas rester fixe pendant qu'on se déplace
      const distance = camera.position.distanceTo(controls.target);
      const delta = skyPanDelta(headingRad(), input.forward, input.strafe, distance, dt * (input.fast ? 2.5 : 1));
      controls.target.x += delta.x;
      controls.target.z += delta.z;
      camera.position.x += delta.x;
      camera.position.z += delta.z;
    }
    controls.update();
    if (quarterTurns && !turn) {
      // Azimut tenu entre deux quarts de tour : glisser au clic gauche n'incline que la vue.
      const { theta } = orbitAngles(camera.position, controls.target);
      if (lockedTheta === null) lockedTheta = theta;
      else if (Math.abs(shortestAngle(theta, lockedTheta)) > 1e-6) setAzimuth(lockedTheta);
    }
    if (glide) {
      const step = glideStep(glide.current, glide.goal, dt);
      const placed = applyGlide(step);
      glide = placed && !step.done ? { ...glide, current: step } : null;
    }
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
    if (quarterTurns && state.mode === 'ciel' && (action === 'tourner-gauche' || action === 'tourner-droite')) {
      // Quarts de tour : un appui, un quart de tour (pas de rotation continue).
      if (!event.repeat) turnQuarter(action === 'tourner-gauche' ? 'gauche' : 'droite');
      event.preventDefault();
      return;
    }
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
    // Vue du ciel : glisser (tourner, incliner, déplacer) arrête le zoom en cours.
    if (state.mode === 'ciel') glide = null;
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

  /**
   * Molette en vue du ciel : notre zoom par crans à la place de celui d'OrbitControls
   * (écouté en phase de capture sur la fenêtre, l'événement n'atteint pas ses écouteurs).
   * Le pincement à deux doigts sur écran tactile reste celui d'OrbitControls.
   */
  const onWheel = (event: WheelEvent): void => {
    if (event.target !== element || state.mode !== 'ciel' || transition || !controls.enabled) return;
    event.preventDefault();
    event.stopPropagation();
    const notches = wheelNotches(event.deltaY, event.deltaMode, event.ctrlKey);
    if (notches !== 0) zoomBy(notches, event.clientX, event.clientY);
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
  window.addEventListener('wheel', onWheel, { capture: true, passive: false });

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
      glide = null;
      turn = null;
      lockedTheta = null;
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
    quarterTurns,
    turnQuarter,
    goToView,
    skyTarget: () => ({ x: controls.target.x, y: controls.target.y, z: controls.target.z }),
    centerDistance,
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
      window.removeEventListener('wheel', onWheel, { capture: true });
      listeners.clear();
      noticeListeners.clear();
    },
  };
}
