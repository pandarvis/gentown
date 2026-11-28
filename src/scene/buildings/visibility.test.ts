import { Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { buildBuildings, type BuildingMesh } from './buildBuildings';
import { flatHeightmap, makeBuilding, rect } from './buildings.fixtures';
import { buildingIdAtFace } from './faces';
import { drawnTriangleCount, drawnTriangleRanges, setHiddenBuildings } from './visibility';

/** Cinq maisons alignées d'ouest en est, à 30 m d'écart. */
function row(): BuildingMesh {
  const houses = [0, 1, 2, 3, 4].map((i) =>
    makeBuilding([{ outer: rect(i * 30, 0, i * 30 + 10, 10), holes: [] }], { id: `BATIMENT${i}` }),
  );
  return buildBuildings(houses, flatHeightmap(100)).children[0] as BuildingMesh;
}

function hitAt(mesh: BuildingMesh, x: number): string | undefined {
  // Rayon vertical vers le bas au-dessus de la maison (scène : x est, y haut, z sud).
  const ray = new Raycaster(new Vector3(x, 500, -5), new Vector3(0, -1, 0));
  const [hit] = ray.intersectObject(mesh);
  return hit ? buildingIdAtFace(mesh, hit.faceIndex!) : undefined;
}

describe('masquer des bâtiments dans un mesh', () => {
  it('morceaux contigus des bâtiments gardés ; comptes, lancer de rayon et matériau partagé', () => {
    const mesh = row();
    const total = drawnTriangleCount(mesh);
    const per = total / 5;
    expect(drawnTriangleRanges(mesh)).toBeNull(); // dessiné en entier
    const material = mesh.material;

    const visible = setHiddenBuildings(mesh, (id) => id === 'BATIMENT1' || id === 'BATIMENT2');
    expect(visible).toBe(3 * per);
    expect(drawnTriangleRanges(mesh)).toEqual([
      { start: 0, count: per },
      { start: 3 * per, count: 2 * per },
    ]);
    expect(drawnTriangleCount(mesh)).toBe(3 * per);
    expect(Array.isArray(mesh.material)).toBe(true);
    expect((mesh.material as unknown as unknown[])[0]).toBe(material);
    // Géométrie intacte : rien n'est recopié.
    expect(mesh.geometry.getAttribute('position').count).toBe(total * 3);

    expect(hitAt(mesh, 5)).toBe('BATIMENT0');
    expect(hitAt(mesh, 35)).toBeUndefined();
    expect(hitAt(mesh, 65)).toBeUndefined();
    expect(hitAt(mesh, 95)).toBe('BATIMENT3');

    // Tout rendre visible : un seul morceau ; tout masquer : rien n'est dessiné.
    setHiddenBuildings(mesh, () => false);
    expect(drawnTriangleRanges(mesh)).toEqual([{ start: 0, count: total }]);
    expect(hitAt(mesh, 35)).toBe('BATIMENT1');
    setHiddenBuildings(mesh, () => true);
    expect(drawnTriangleCount(mesh)).toBe(0);
    expect(hitAt(mesh, 5)).toBeUndefined();
  });
});
