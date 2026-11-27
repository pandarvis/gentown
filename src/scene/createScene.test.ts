import { Box3, BoxGeometry, DirectionalLight, GridHelper, Group, HemisphereLight, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { clearCity, createScene, GROUND_SIZE, hasDemoGround, LIGHTING, placeSun, showCity } from './createScene';

describe('createScene', () => {
  it('contient un sol, une lumière ambiante et un soleil', () => {
    const { scene, ground, sun, ambient } = createScene();

    expect(scene.getObjectByName('ground')).toBe(ground);
    expect(scene.getObjectByName('sun')).toBe(sun);
    expect(scene.getObjectByName('ambient')).toBe(ambient);
    expect(sun).toBeInstanceOf(DirectionalLight);
    expect(ambient).toBeInstanceOf(HemisphereLight);
  });

  it('couche le sol à plat sur le plan XZ, centré sur l’origine', () => {
    const { ground } = createScene();
    ground.updateMatrixWorld(true);

    const box = new Box3().setFromObject(ground);
    const size = box.getSize(new Vector3());
    const center = box.getCenter(new Vector3());

    expect(size.x).toBeCloseTo(GROUND_SIZE);
    expect(size.z).toBeCloseTo(GROUND_SIZE);
    expect(size.y).toBeCloseTo(0);
    expect(center.length()).toBeCloseTo(0);
  });

  it('pose une grille de repère juste au-dessus du sol, de la même taille', () => {
    const { scene, grid } = createScene();
    grid.updateMatrixWorld(true);
    const size = new Box3().setFromObject(grid).getSize(new Vector3());

    expect(scene.getObjectByName('grid')).toBe(grid);
    expect(grid).toBeInstanceOf(GridHelper);
    expect(grid.position.y).toBeGreaterThan(0);
    expect(size.x).toBeCloseTo(GROUND_SIZE);
    expect(size.z).toBeCloseTo(GROUND_SIZE);
  });

  it('éclaire le sol par le dessus', () => {
    const { sun } = createScene();
    expect(sun.position.y).toBeGreaterThan(0);
  });

  it('accepte une taille de sol personnalisée', () => {
    const { ground } = createScene(50);
    ground.updateMatrixWorld(true);
    const size = new Box3().setFromObject(ground).getSize(new Vector3());
    expect(size.x).toBeCloseTo(50);
  });

  it.each([0, -1, Number.NaN])('refuse une taille de sol invalide (%s)', (size) => {
    expect(() => createScene(size)).toThrow(RangeError);
  });
});

describe('showCity / clearCity', () => {
  const extent = { min: { x: -500, y: 140, z: -500 }, max: { x: 500, y: 250, z: 500 } };

  function cityGroup(): { group: Group; geometry: BoxGeometry; material: MeshStandardMaterial } {
    const geometry = new BoxGeometry();
    const material = new MeshStandardMaterial();
    const group = new Group();
    group.add(new Mesh(geometry, material));
    return { group, geometry, material };
  }

  function disposed(resource: { addEventListener(type: 'dispose', listener: () => void): void }): () => boolean {
    let done = false;
    resource.addEventListener('dispose', () => (done = true));
    return () => done;
  }

  it('retire et libère le sol de démonstration et la grille à l’arrivée de la ville', () => {
    const scene = createScene();
    const groundDisposed = disposed(scene.ground.geometry);
    const gridDisposed = disposed(scene.grid.geometry);
    const { group } = cityGroup();

    expect(hasDemoGround(scene)).toBe(true);
    showCity(scene, group, extent);

    expect(hasDemoGround(scene)).toBe(false);
    expect(scene.scene.getObjectByName('ground')).toBeUndefined();
    expect(scene.scene.getObjectByName('grid')).toBeUndefined();
    expect(groundDisposed()).toBe(true);
    expect(gridDisposed()).toBe(true);
    expect(scene.city).toBe(group);
    expect(group.parent).toBe(scene.scene);
  });

  it('remplace la ville précédente et libère sa mémoire', () => {
    const scene = createScene();
    const first = cityGroup();
    const second = cityGroup();
    const firstGeometry = disposed(first.geometry);
    const firstMaterial = disposed(first.material);
    const secondGeometry = disposed(second.geometry);

    showCity(scene, first.group, extent);
    showCity(scene, second.group, extent);

    expect(first.group.parent).toBeNull();
    expect(firstGeometry()).toBe(true);
    expect(firstMaterial()).toBe(true);
    expect(secondGeometry()).toBe(false);
    expect(scene.city).toBe(second.group);

    clearCity(scene);
    expect(scene.city).toBeNull();
    expect(second.group.parent).toBeNull();
    expect(secondGeometry()).toBe(true);
    clearCity(scene); // sans ville : rien à faire
  });

  it('règle le soleil sur l’emprise de la ville, avec des ombres', () => {
    const scene = createScene();
    const { group } = cityGroup();
    const rig = showCity(scene, group, extent)!;

    expect(scene.sun.position.toArray()).toEqual(rig.position.toArray());
    expect(scene.sun.target.position.toArray()).toEqual(rig.target.toArray());
    expect(scene.sun.target.parent).toBe(scene.scene);
    expect(scene.sun.castShadow).toBe(true);
    expect(scene.sun.shadow.camera.right).toBeCloseTo(rig.shadow.right);
    expect(scene.sun.shadow.camera.far).toBeCloseTo(rig.shadow.far);
    expect(scene.sun.shadow.mapSize.x).toBe(rig.shadow.mapSize);
    expect(scene.sun.intensity).toBe(LIGHTING.sun.intensity);
    expect(scene.ambient.intensity).toBe(LIGHTING.ambient.intensity);
  });

  it('peut se passer des ombres et d’emprise', () => {
    const scene = createScene();
    placeSun(scene, extent, { shadows: false });
    expect(scene.sun.castShadow).toBe(false);
    expect(showCity(scene, new Group(), null)).toBeNull();
  });
});
