import { BoxGeometry, DataTexture, Group, Mesh, MeshStandardMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { disposeObject } from './dispose';

describe('disposeObject', () => {
  it('libère une seule fois chaque géométrie, matériau et texture du sous-arbre, et le détache', () => {
    const parent = new Group();
    const root = new Group();
    parent.add(root);
    const sharedGeometry = new BoxGeometry();
    const texture = new DataTexture(new Uint8Array(4), 1, 1);
    const sharedMaterial = new MeshStandardMaterial({ map: texture });
    const other = new MeshStandardMaterial();
    const child = new Group();
    root.add(new Mesh(sharedGeometry, sharedMaterial), child);
    child.add(new Mesh(sharedGeometry, [sharedMaterial, other]));

    const spies = [sharedGeometry, sharedMaterial, other, texture].map((resource) => {
      const spy = vi.fn();
      resource.addEventListener('dispose', spy);
      return spy;
    });

    const report = disposeObject(root);

    expect(report).toEqual({ geometries: 1, materials: 2, textures: 1 });
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1);
    expect(root.parent).toBeNull();
    expect(parent.children).toHaveLength(0);
  });

  it('accepte un objet sans parent ni mesh', () => {
    expect(disposeObject(new Group())).toEqual({ geometries: 0, materials: 0, textures: 0 });
  });
});
