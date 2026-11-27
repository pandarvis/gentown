import {
  Color,
  DirectionalLight,
  GridHelper,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Scene,
} from 'three';

/** Taille du sol par défaut, en mètres (côté du carré). */
export const GROUND_SIZE = 400;

export const SCENE_COLORS = {
  background: 0xdfe8ee,
  ground: 0xc9c2b3,
  grid: 0x9e978a,
  sky: 0xffffff,
} as const;

export interface CityScene {
  scene: Scene;
  ground: Mesh<PlaneGeometry, MeshStandardMaterial>;
  grid: GridHelper;
  sun: DirectionalLight;
  ambient: HemisphereLight;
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

  return { scene, ground, grid, sun, ambient };
}
