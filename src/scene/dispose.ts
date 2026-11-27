/**
 * Libération de la mémoire GPU d'un objet 3D et de tous ses descendants.
 *
 * three.js ne libère jamais seul les géométries, matériaux et textures envoyés à la carte
 * graphique : retirer un objet de la scène ne suffit pas. Module pur (aucun appel WebGL
 * direct : `dispose()` prévient le moteur de rendu par un événement).
 */
import type { BufferGeometry, Material, Object3D, Texture } from 'three';

/** Ce qui a été libéré. */
export interface DisposeReport {
  readonly geometries: number;
  readonly materials: number;
  readonly textures: number;
}

function isTexture(value: unknown): value is Texture {
  return typeof value === 'object' && value !== null && (value as { isTexture?: unknown }).isTexture === true;
}

/**
 * Retire `root` de son parent et libère les géométries, matériaux et textures de tout
 * son sous-arbre (chacun une seule fois, même partagé).
 */
export function disposeObject(root: Object3D): DisposeReport {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();

  root.traverse((object) => {
    const { geometry, material } = object as { geometry?: BufferGeometry; material?: Material | Material[] };
    if (geometry && typeof geometry.dispose === 'function') geometries.add(geometry);
    for (const m of material ? (Array.isArray(material) ? material : [material]) : []) {
      materials.add(m);
      for (const value of Object.values(m)) {
        if (isTexture(value)) textures.add(value);
      }
    }
  });

  root.removeFromParent();
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
  return { geometries: geometries.size, materials: materials.size, textures: textures.size };
}
