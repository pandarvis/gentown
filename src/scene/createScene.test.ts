import { Box3, DirectionalLight, GridHelper, HemisphereLight, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createScene, GROUND_SIZE } from './createScene';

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
