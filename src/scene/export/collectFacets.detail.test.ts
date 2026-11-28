/**
 * `collectFacets` sur des bâtiments du mode Détaillé (ville synthétique, rues, commerces) : chaque
 * fenêtre, porte, corniche, cheminée, lucarne, balcon et devanture donne des facettes
 * planes et fermées, de la catégorie du bâtiment, avec leur sous-partie ; le creux d'une
 * fenêtre n'est jamais fusionné avec le mur.
 */
import { Group } from 'three';
import { describe, expect, it } from 'vitest';
import type { ScenePoint } from '../../geo/sceneAxes';
import type { LocalPoint } from '../../geo/types';
import { isBuildingMesh } from '../buildings';
import { flatHeightmap, syntheticCity } from '../buildings/buildings.fixtures';
import type { CityGroup } from '../city/buildCity';
import { createCityBuildings } from '../city/detailTiles';
import { sceneExtent } from '../city/stats';
import { collectFacetsWithStats, type ExportFacet } from './collectFacets';
import { testFrame } from './export.fixtures';

// Ville synthétique (îlots de maisons et d'immeubles, un immeuble sur deux avec des commerces),
// relief plat, une rue entre deux rangées d'îlots dans les deux sens.
const zone = { minX: -400, minY: -400, maxX: 400, maxY: 400 };
// Un bâtiment sur quatre a un toit mesuré de 4 m (pente forte : de la place pour des lucarnes).
const buildings = syntheticCity(400, 800, 3).map((b, i) => ({
  ...b,
  ...(b.category === 'immeuble' && i % 2 === 0 ? { usage2: 'Commercial et services' } : {}),
  ...(i % 4 === 1 ? { altitudes: { groundMin: null, groundMax: null, roofMin: 140, roofMax: 144 } } : {}),
}));
const streets: LocalPoint[][] = [];
for (let k = -400; k <= 400; k += 40) {
  streets.push([{ x: -400, y: k }, { x: 400, y: k }]);
  streets.push([{ x: k, y: -400 }, { x: k, y: 400 }]);
}
// Détail par proximité autour d'un coin de la zone : l'export doit compléter tout le reste du cadre.
const details = createCityBuildings({
  buildings,
  heightmap: flatHeightmap(150),
  options: { detail: 'detaille', zoneBounds: zone, streets },
  proximity: { tileSizeM: 100, radiusM: 50, hysteresisM: 20 },
  focus: { x: zone.minX, y: zone.minY },
});
const city = new Group() as CityGroup;
city.add(details.group);
city.updateMatrixWorld(true);
city.userData = { extent: sceneExtent(city), details } as unknown as CityGroup['userData'];
const extent = city.userData.extent!;
const center = { x: (extent.min.x + extent.max.x) / 2, y: extent.min.y, z: (extent.min.z + extent.max.z) / 2 };
// Vue plongeante d'ensemble depuis le sud-est : murs sud et est, toits.
const frame = {
  ...testFrame({
    position: { x: center.x + 150, y: center.y + 160, z: center.z + 200 },
    target: center,
    fovDeg: 50,
    near: 2,
    far: 5000,
    widthMm: 420,
    heightMm: 297,
  }),
  detail: 'detaille' as const,
};
const { facets, stats } = collectFacetsWithStats(city, frame);

/** Catégorie de scène de chaque bâtiment (mesh où il est construit). */
const categoryOf = new Map<string, string>();
city.traverse((o) => {
  if (isBuildingMesh(o)) for (const id of o.userData.buildingIds) categoryOf.set(id, o.userData.category);
});

const dot = (a: ScenePoint, b: ScenePoint): number => a.x * b.x + a.y * b.y + a.z * b.z;
const offset = (f: ExportFacet): number => dot(f.normal, f.polygon3d.outer[0]!);

describe('collectFacets : bâtiments du mode Détaillé', { timeout: 120_000 }, () => {
  it('toutes les sous-parties sont là : ouvertures, cheminées, lucarnes, balcons, devantures ; comptes', () => {
    const byPart = new Map<string, number>();
    for (const f of facets) if (f.source === 'batiments') byPart.set(f.part ?? 'mur ou toit', (byPart.get(f.part ?? 'mur ou toit') ?? 0) + 1);
    for (const part of ['ouverture', 'cheminee', 'lucarne', 'balcon', 'devanture', 'mur ou toit']) expect(byPart.get(part) ?? 0, part).toBeGreaterThan(0);
    // Corniches et soubassements : facettes du bâtiment sans sous-partie ; le dessous d'une corniche regarde le sol.
    expect(facets.some((f) => f.source === 'batiments' && !f.part && f.normal.y < -0.999)).toBe(false); // vue de dessus : dessous invisible
    const ledges = facets.filter((f) => f.source === 'batiments' && !f.part && f.normal.y > 0.999 && f.polygon3d.holes.length === 0);
    expect(ledges.length).toBeGreaterThan(100); // dessus des corniches, soubassements, toits plats
    // Presque tout le cadre est hors des tuiles détaillées : construit pour l'export.
    expect(stats.exportCity!.detail).toBe('detaille');
    expect(stats.exportCity!.built).toBeGreaterThan(stats.exportCity!.reused);
  });

  it('chaque facette de bâtiment est plane, fermée, de la catégorie de son bâtiment', () => {
    let checked = 0;
    for (const f of facets) {
      if (f.source !== 'batiments' || !f.buildingId) continue;
      expect(f.category).toBe(categoryOf.get(f.buildingId));
      // Fermée : au moins trois sommets, aire non nulle sur la pièce (anneaux fermés implicitement).
      expect(f.outer.length).toBeGreaterThanOrEqual(3);
      expect(f.areaMm2).toBeGreaterThan(0);
      expect(f.polygon3d.outer.length).toBeGreaterThanOrEqual(3);
      // Plane : tous les sommets 3D (contour et trous) à moins de 1 mm du plan de la facette.
      const d = offset(f);
      for (const p of [...f.polygon3d.outer, ...f.polygon3d.holes.flat()]) expect(Math.abs(dot(f.normal, p) - d)).toBeLessThan(1e-3);
      checked++;
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('le creux d’une fenêtre n’est jamais fusionné avec le mur : fond en retrait, mur percé', () => {
    // Murs percés : facettes sans sous-partie, verticales, avec des trous (les ouvertures).
    const pierced = facets.filter((f) => f.source === 'batiments' && !f.part && Math.abs(f.normal.y) < 1e-3 && f.polygon3d.holes.length > 0);
    expect(pierced.length).toBeGreaterThan(50);
    const walls = new Map<string, ExportFacet[]>();
    for (const w of pierced) walls.set(w.buildingId!, [...(walls.get(w.buildingId!) ?? []), w]);
    // Fonds des ouvertures (vitrines, fenêtres, portes) : parallèles à un mur percé du bâtiment, jamais dans son plan.
    let backs = 0;
    for (const f of facets) {
      if (f.part !== 'ouverture' || Math.abs(f.normal.y) > 1e-3) continue;
      const parallel = (walls.get(f.buildingId!) ?? []).filter((w) => dot(w.normal, f.normal) > 0.9999);
      if (parallel.length === 0) continue;
      const nearest = Math.min(...parallel.map((w) => Math.abs(offset(w) - offset(f))));
      if (nearest > 1) continue; // tableau ou fond d'un autre mur parallèle
      expect(nearest).toBeGreaterThanOrEqual(0.1);
      backs++;
    }
    expect(backs).toBeGreaterThan(50);
  });

  it('une facette fusionnée = un seul numéro de facette du bâtiment, d’une seule sous-partie', () => {
    const seen = new Map<string, string>();
    for (const f of facets) {
      if (f.source !== 'batiments') continue;
      const key = `${f.buildingId}#${f.facet}`;
      const part = f.part ?? '-';
      if (seen.has(key)) expect(seen.get(key)).toBe(part);
      seen.set(key, part);
    }
    expect(stats.fallbackGroups).toBeLessThan(stats.mergedFacets / 100);
  });
});
