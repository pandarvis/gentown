/**
 * Branchement du registre des monuments sur les bâtiments : `monumentModels` donne à
 * `buildBuildings` (option `models`) le modèle détaillé de chaque monument reconnu.
 *
 * Module pur : ni DOM ni WebGL.
 */
import { boundsOf, pointInRing } from '../../data/buildings/geometry';
import type { Building } from '../../data/buildings';
import type { LocalFrame } from '../../geo/localFrame';
import type { LocalBBox, LocalPoint } from '../../geo/types';
import type { BuildingModel, BuildingModelProvider, Facet } from '../buildings/types';
import { findMonumentBuilding, type MonumentMatchMethod } from './identify';
import type { Solid } from './lowpoly';
import { convexHull, footprintBox, modelToLocal, placementOn, type Placement } from './place';
import { MONUMENTS } from './registry';
import type { MonumentDefinition } from './types';

/** Réglages des monuments (`buildCity(zoneData, { monuments })`). */
export interface MonumentOptions {
  /** Repère local de la zone : sert au repli par position. Sans lui, seuls les identifiants comptent. */
  readonly frame?: LocalFrame | null;
  /** Monuments à reconnaître. Défaut : `MONUMENTS`. */
  readonly registry?: readonly MonumentDefinition[];
}

/** Modèle d'un monument posé sur l'emprise de son bâtiment. */
export interface PlacedMonument extends BuildingModel {
  readonly key: string;
  readonly buildingId: string;
  readonly method: MonumentMatchMethod;
  readonly placement: Placement;
  /** Contours au sol de chaque volume, en repère local (pour l'emprise et les absorptions). */
  readonly outlines: readonly LocalPoint[][];
}

function centerOf(bounds: LocalBBox): LocalPoint {
  return { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
}

function contains(bounds: LocalBBox, p: LocalPoint): boolean {
  return p.x >= bounds.minX && p.x <= bounds.maxX && p.y >= bounds.minY && p.y <= bounds.maxY;
}

/**
 * Pose le modèle d'un monument sur l'emprise de son bâtiment : origine au centre du
 * rectangle orienté de l'emprise BD TOPO, axe le long de son grand côté (sens donné par
 * `axisBearing`), sol à l'altitude donnée par `buildBuildings` (relief sous l'emprise du
 * modèle, altitude IGN).
 *
 * Le modèle absorbe les bâtiments `absorbIds` présents, et ceux, plus petits que le
 * monument, dont le centre tombe dans l'emprise d'un de ses volumes (un porche saisi à
 * part dans la BD TOPO, par exemple).
 */
export function placeMonument(
  definition: MonumentDefinition,
  building: Building,
  buildings: readonly Building[] = [building],
  method: MonumentMatchMethod = 'identifiant',
): PlacedMonument {
  const placement = placementOn(footprintBox(building.footprint), definition.axisBearing);
  const flat = modelToLocal(placement, 0);
  const outlines = definition
    .build({ bottom: 0 })
    .map((solid) => solid.footprint.map((p) => {
      const q = flat({ x: p.x, y: p.y, z: 0 });
      return { x: q.x, y: q.y };
    }));
  const hull = convexHull(outlines.flat());
  const hullBounds = boundsOf(hull);

  const absorbs = new Set<string>();
  const explicit = new Set(definition.absorbIds ?? []);
  for (const other of buildings) {
    if (other.id === building.id) continue;
    if (explicit.has(other.id)) {
      absorbs.add(other.id);
      continue;
    }
    const c = centerOf(other.bounds);
    if (other.area < building.area && contains(hullBounds, c) && outlines.some((ring) => pointInRing(c, ring))) {
      absorbs.add(other.id);
    }
  }

  return {
    key: definition.key,
    name: definition.name,
    category: definition.category ?? 'monument',
    buildingId: building.id,
    method,
    placement,
    outlines,
    footprint: [{ outer: hull, holes: [] }],
    absorbs: [...absorbs],
    build: ({ ground, base }) => {
      const toLocal = modelToLocal(placement, ground);
      const solids: readonly Solid[] = definition.build({ bottom: Math.min(0, base - ground), ground });
      return solids.flatMap((solid) => solid.facets.map((facet): Facet => ({ triangles: facet.triangles.map(toLocal) })));
    },
  };
}

/**
 * Modèles des monuments reconnus parmi les bâtiments, pour l'option `models` de
 * `buildBuildings`. Chaque monument du registre prend au plus un bâtiment, et un bâtiment
 * au plus un monument (le premier du registre).
 */
export function monumentModels(options: MonumentOptions = {}): BuildingModelProvider {
  const registry = options.registry ?? MONUMENTS;
  const frame = options.frame ?? null;
  return (buildings) => {
    const models = new Map<string, PlacedMonument>();
    const taken = new Set<string>();
    for (const definition of registry) {
      const match = findMonumentBuilding(definition, buildings, frame, taken);
      if (!match) continue;
      taken.add(match.building.id);
      models.set(match.building.id, placeMonument(definition, match.building, buildings, match.method));
    }
    return models;
  };
}
