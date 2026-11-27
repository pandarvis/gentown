import {
  Color,
  DirectionalLight,
  GridHelper,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Scene,
  type Object3D,
} from 'three';
import type { SceneExtent } from './city/stats';
import { disposeObject } from './dispose';
import { sunRig, type SunRig } from './framing';
import { BACKGROUND_COLOR } from './palette';

/** Taille du sol par défaut, en mètres (côté du carré). */
export const GROUND_SIZE = 400;

export const SCENE_COLORS = {
  background: BACKGROUND_COLOR,
  ground: 0xc9c2b3,
  grid: 0x9e978a,
  sky: 0xffffff,
} as const;

/** Éclairage de la ville : soleil directionnel et lumière d'ambiance (ciel / sol). */
export const LIGHTING = {
  /** Lumière d'ambiance : ciel légèrement bleuté, reflet chaud du sol. */
  ambient: { sky: 0xf4f7fb, ground: 0xb7a98a, intensity: 1.15 },
  /** Soleil : blanc à peine doré. */
  sun: { color: 0xfff4e0, intensity: 2.5 },
  /** Biais des ombres (profondeur), en plus du biais normal calculé par `sunRig`. */
  shadowBias: -0.0004,
} as const;

export interface CityScene {
  scene: Scene;
  /** Sol de démonstration, retiré de la scène (et libéré) dès qu'une ville s'affiche. */
  ground: Mesh<PlaneGeometry, MeshStandardMaterial>;
  /** Grille de repère, retirée avec le sol de démonstration. */
  grid: GridHelper;
  sun: DirectionalLight;
  ambient: HemisphereLight;
  /** Ville affichée, ou `null`. */
  city: Object3D | null;
}

/**
 * Construit la scène 3D de base : un sol horizontal et un éclairage.
 * N'utilise pas WebGL : la fonction peut tourner dans Node (tests).
 */
export function createScene(groundSize: number = GROUND_SIZE): CityScene {
  if (!(groundSize > 0)) {
    throw new RangeError(`La taille du sol doit être positive (reçu : ${groundSize}).`);
  }

  const scene = new Scene();
  scene.background = new Color(SCENE_COLORS.background);

  const ground = new Mesh(
    new PlaneGeometry(groundSize, groundSize),
    new MeshStandardMaterial({ color: SCENE_COLORS.ground, flatShading: true }),
  );
  ground.name = 'ground';
  // PlaneGeometry est vertical (plan XY) : on le couche sur le plan XZ, axe Y vers le haut.
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Grille de repère (un trait tous les 10 m) : aide à voir la rotation et l'échelle.
  const divisions = Math.max(1, Math.round(groundSize / 10));
  const grid = new GridHelper(groundSize, divisions, SCENE_COLORS.grid, SCENE_COLORS.grid);
  grid.name = 'grid';
  grid.position.y = 0.01; // juste au-dessus du sol, pour éviter le scintillement.
  scene.add(grid);

  const ambient = new HemisphereLight(SCENE_COLORS.sky, SCENE_COLORS.ground, 1.2);
  ambient.name = 'ambient';
  scene.add(ambient);

  const sun = new DirectionalLight(0xffffff, 2);
  sun.name = 'sun';
  sun.position.set(groundSize * 0.4, groundSize * 0.8, groundSize * 0.3);
  scene.add(sun);
  // La cible doit être dans la scène pour suivre les déplacements du soleil.
  sun.target.name = 'sun-target';
  scene.add(sun.target);

  return { scene, ground, grid, sun, ambient, city: null };
}

/** Vrai tant que le sol de démonstration est dans la scène. */
export function hasDemoGround(city: CityScene): boolean {
  return city.ground.parent === city.scene;
}

/** Retire le sol de démonstration et la grille, et libère leur mémoire. */
export function removeDemoGround(city: CityScene): void {
  if (city.ground.parent) disposeObject(city.ground);
  if (city.grid.parent) disposeObject(city.grid);
}

/** Règle le soleil (position, ombres) pour une ville d'emprise `extent`. */
export function placeSun(city: CityScene, extent: SceneExtent, options: { shadows?: boolean } = {}): SunRig {
  const rig = sunRig(extent);
  const { sun, ambient } = city;
  sun.color.setHex(LIGHTING.sun.color);
  sun.intensity = LIGHTING.sun.intensity;
  sun.position.copy(rig.position);
  sun.target.position.copy(rig.target);
  sun.target.updateMatrixWorld();
  ambient.color.setHex(LIGHTING.ambient.sky);
  ambient.groundColor.setHex(LIGHTING.ambient.ground);
  ambient.intensity = LIGHTING.ambient.intensity;

  sun.castShadow = options.shadows ?? true;
  const shadowCamera = sun.shadow.camera;
  shadowCamera.left = rig.shadow.left;
  shadowCamera.right = rig.shadow.right;
  shadowCamera.top = rig.shadow.top;
  shadowCamera.bottom = rig.shadow.bottom;
  shadowCamera.near = rig.shadow.near;
  shadowCamera.far = rig.shadow.far;
  shadowCamera.updateProjectionMatrix();
  sun.shadow.bias = LIGHTING.shadowBias;
  sun.shadow.normalBias = rig.shadow.normalBias;
  if (sun.shadow.mapSize.x !== rig.shadow.mapSize) {
    sun.shadow.mapSize.set(rig.shadow.mapSize, rig.shadow.mapSize);
    // La carte d'ombres sera recréée à la bonne taille au prochain rendu.
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  }
  return rig;
}

/** Retire la ville affichée, s'il y en a une, et libère sa mémoire. */
export function clearCity(city: CityScene): void {
  if (!city.city) return;
  disposeObject(city.city);
  city.city = null;
}

/**
 * Affiche une ville : retire le sol de démonstration et la grille, remplace (et libère)
 * la ville précédente, ajoute la nouvelle et règle le soleil sur son emprise.
 * Renvoie le réglage du soleil, ou `null` si la ville est vide.
 */
export function showCity(
  city: CityScene,
  group: Object3D,
  extent: SceneExtent | null,
  options: { shadows?: boolean } = {},
): SunRig | null {
  removeDemoGround(city);
  if (city.city !== group) clearCity(city);
  city.city = group;
  city.scene.add(group);
  return extent ? placeSun(city, extent, options) : null;
}
