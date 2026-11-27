/**
 * Cadrage de la caméra et réglage du soleil d'après l'emprise de la ville.
 * Logique pure (calculs three.js sans WebGL) : testée dans Node.
 *
 * Axes de la scène : `x` est, `y` haut, `z` sud (voir `src/geo/sceneAxes.ts`).
 */
import { MathUtils, Vector3 } from 'three';
import type { SceneExtent } from './city/stats';

/** Réglages par défaut du cadrage. */
export const FRAMING_DEFAULTS = {
  /** Hauteur de la caméra au-dessus de l'horizon (degrés) : vue plongeante. */
  elevationDeg: 42,
  /**
   * Direction de la caméra depuis la cible, en degrés, comptée depuis le sud vers l'est :
   * 0 = la caméra est au sud et regarde vers le nord, comme une carte (nord en haut).
   */
  azimuthDeg: 20,
  /** Marge autour de la ville (1 = au ras du cadre). */
  margin: 1.08,
  /** Distance minimale de la caméra à la cible pour le zoom (m). */
  minDistance: 8,
  /** La distance maximale est ce multiple de la distance de cadrage. */
  maxDistanceFactor: 4,
} as const;

/** Où placer la caméra et comment régler les contrôles. */
export interface CameraFraming {
  /** Position de la caméra (scène). */
  readonly position: Vector3;
  /** Point visé, cible des contrôles (centre de la ville). */
  readonly target: Vector3;
  /** Distance entre la caméra et la cible (m). */
  readonly distance: number;
  /** Rayon de la sphère qui englobe la ville (m). */
  readonly radius: number;
  readonly near: number;
  readonly far: number;
  /** Limites du zoom des contrôles (m). */
  readonly minDistance: number;
  readonly maxDistance: number;
}

export interface FramingOptions {
  /** Champ vertical de la caméra (degrés). */
  readonly fov: number;
  /** Rapport largeur / hauteur de la vue. */
  readonly aspect: number;
  readonly elevationDeg?: number;
  readonly azimuthDeg?: number;
  readonly margin?: number;
}

/** Vecteur unitaire de la cible vers l'observateur, d'après hauteur et azimut (depuis le sud, vers l'est). */
export function viewDirection(elevationDeg: number, azimuthDeg: number): Vector3 {
  const elevation = MathUtils.degToRad(elevationDeg);
  const azimuth = MathUtils.degToRad(azimuthDeg);
  const horizontal = Math.cos(elevation);
  // Sud = +z, est = +x.
  return new Vector3(horizontal * Math.sin(azimuth), Math.sin(elevation), horizontal * Math.cos(azimuth));
}

/** Centre et rayon de la sphère qui englobe l'emprise. */
export function extentSphere(extent: SceneExtent): { center: Vector3; radius: number } {
  const min = new Vector3(extent.min.x, extent.min.y, extent.min.z);
  const max = new Vector3(extent.max.x, extent.max.y, extent.max.z);
  const center = min.clone().add(max).multiplyScalar(0.5);
  return { center, radius: Math.max(1, max.distanceTo(min) / 2) };
}

/**
 * Plans de coupe proche et lointain pour une caméra à `distance` m de sa cible, devant
 * une ville de rayon `radius` m. Le plan proche suit la distance (1/200), pour garder
 * de la précision de profondeur quand on regarde de loin (les routes sont à 30 cm
 * au-dessus du terrain) sans couper les façades quand on s'approche.
 */
export function clipPlanes(distance: number, radius: number): { near: number; far: number } {
  const d = Number.isFinite(distance) && distance > 0 ? distance : 1;
  const r = Number.isFinite(radius) && radius > 0 ? radius : 1;
  const near = MathUtils.clamp(d / 200, 0.1, 50);
  const far = Math.max(near * 10, (d + 2 * r) * 1.2);
  return { near, far };
}

/**
 * Cadre toute l'emprise en vue plongeante : la caméra regarde la ville depuis la
 * direction (`elevationDeg`, `azimuthDeg`), assez loin pour que les huit coins de la
 * boîte tiennent dans le champ, horizontal comme vertical (avec `margin`). La cible est
 * calée pour que la ville soit centrée à l'écran (pas seulement son centre géométrique).
 */
export function frameExtent(extent: SceneExtent, options: FramingOptions): CameraFraming {
  const elevationDeg = options.elevationDeg ?? FRAMING_DEFAULTS.elevationDeg;
  const azimuthDeg = options.azimuthDeg ?? FRAMING_DEFAULTS.azimuthDeg;
  const margin = options.margin ?? FRAMING_DEFAULTS.margin;
  const aspect = options.aspect > 0 && Number.isFinite(options.aspect) ? options.aspect : 1;

  const { center, radius } = extentSphere(extent);
  const back = viewDirection(elevationDeg, azimuthDeg); // cible → caméra
  const forward = back.clone().negate();
  const right = new Vector3().crossVectors(forward, new Vector3(0, 1, 0)).normalize();
  const up = new Vector3().crossVectors(right, forward).normalize();

  const tanV = Math.tan(MathUtils.degToRad(options.fov) / 2);
  const tanH = tanV * aspect;

  const corners: Vector3[] = [];
  for (const x of [extent.min.x, extent.max.x])
    for (const y of [extent.min.y, extent.max.y])
      for (const z of [extent.min.z, extent.max.z]) corners.push(new Vector3(x, y, z));

  // Distance minimale pour une cible donnée. Pour chaque coin p (relatif à la cible) :
  // profondeur vue de la caméra = D − p·back ; il faut |p·right| ≤ tanH·profondeur et
  // |p·up| ≤ tanV·profondeur.
  const distanceFor = (target: Vector3): number => {
    let d = 0;
    for (const corner of corners) {
      const p = corner.clone().sub(target);
      const along = p.dot(back);
      d = Math.max(d, along + (Math.abs(p.dot(right)) * margin) / tanH, along + (Math.abs(p.dot(up)) * margin) / tanV);
    }
    return Math.max(d, FRAMING_DEFAULTS.minDistance * 2);
  };

  // La perspective grossit le bord proche : visée sur le centre de la boîte, la ville
  // tombe vers le bas de l'image. On déplace la cible (dans le plan de l'image) jusqu'à
  // centrer la projection des coins, puis on rapproche la caméra d'autant.
  const target = center.clone();
  let distance = distanceFor(target);
  for (let iteration = 0; iteration < 8; iteration++) {
    const camera = target.clone().addScaledVector(back, distance);
    let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const corner of corners) {
      const p = corner.clone().sub(camera);
      const depth = Math.max(1e-6, p.dot(forward));
      const sx = p.dot(right) / (depth * tanH);
      const sy = p.dot(up) / (depth * tanV);
      [minX, maxX, minY, maxY] = [Math.min(minX, sx), Math.max(maxX, sx), Math.min(minY, sy), Math.max(maxY, sy)];
    }
    const shiftX = ((minX + maxX) / 2) * tanH * distance;
    const shiftY = ((minY + maxY) / 2) * tanV * distance;
    if (Math.hypot(shiftX, shiftY) < 1e-3 * distance) break;
    target.addScaledVector(right, shiftX).addScaledVector(up, shiftY);
    distance = distanceFor(target);
  }

  const position = target.clone().addScaledVector(back, distance);
  const { near, far } = clipPlanes(distance, radius);
  const maxDistance = distance * FRAMING_DEFAULTS.maxDistanceFactor;
  return {
    position,
    target,
    distance,
    radius,
    near,
    far: Math.max(far, clipPlanes(maxDistance, radius).far),
    minDistance: FRAMING_DEFAULTS.minDistance,
    maxDistance,
  };
}

/** Réglages par défaut du soleil. */
export const SUN_DEFAULTS = {
  /** Hauteur du soleil (degrés) : assez bas pour des ombres lisibles. */
  elevationDeg: 48,
  /** Direction du soleil depuis le sud, vers l'est (degrés) : −40 = sud-ouest, l'après-midi. */
  azimuthDeg: -40,
  /** Côté de la carte des ombres (pixels). */
  shadowMapSize: 2048,
} as const;

/** Position du soleil et cadre de sa caméra d'ombres. */
export interface SunRig {
  readonly position: Vector3;
  readonly target: Vector3;
  /** Caméra orthographique des ombres, autour de la ville (m). */
  readonly shadow: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
    readonly near: number;
    readonly far: number;
    /** Décalage le long de la normale (m) contre l'« acné » d'ombre : un texel environ. */
    readonly normalBias: number;
    readonly mapSize: number;
  };
}

/**
 * Place le soleil pour toute la ville : lumière directionnelle venant de
 * (`elevationDeg`, `azimuthDeg`), dont la caméra d'ombres englobe la sphère de la ville.
 */
export function sunRig(
  extent: SceneExtent,
  options: { elevationDeg?: number; azimuthDeg?: number; shadowMapSize?: number } = {},
): SunRig {
  const { center, radius } = extentSphere(extent);
  const direction = viewDirection(
    options.elevationDeg ?? SUN_DEFAULTS.elevationDeg,
    options.azimuthDeg ?? SUN_DEFAULTS.azimuthDeg,
  );
  const mapSize = options.shadowMapSize ?? SUN_DEFAULTS.shadowMapSize;
  const distance = radius * 2;
  return {
    position: center.clone().addScaledVector(direction, distance),
    target: center.clone(),
    shadow: {
      left: -radius,
      right: radius,
      top: radius,
      bottom: -radius,
      near: Math.max(0.5, distance - radius * 1.05),
      far: distance + radius * 1.05,
      normalBias: (2 * radius) / mapSize,
      mapSize,
    },
  };
}
