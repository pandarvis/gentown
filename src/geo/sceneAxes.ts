/**
 * Correspondance entre le repère local géographique et les axes de la scène three.js.
 *
 * Seul endroit du code où l'on passe de l'un à l'autre : ne jamais réécrire ces signes ailleurs.
 *
 * | Repère local (m)       | Scène three.js (m)  |
 * |------------------------|---------------------|
 * | `x` : est              | `x` : est           |
 * | altitude (vers le haut)| `y` : haut          |
 * | `y` : nord             | `z` : **sud** (= −nord) |
 *
 * three.js est un repère direct avec `y` vers le haut ; pour garder un repère direct
 * (pas de ville en miroir), le nord tombe sur `−z`. Une caméra placée en `+z` et qui regarde
 * vers l'origine regarde donc vers le nord, avec l'est à sa droite, comme sur une carte.
 *
 * Module pur : renvoie de simples objets `{ x, y, z }`, à passer à `Vector3.set(x, y, z)`.
 */
import type { LocalPoint } from './types';

/** Position dans la scène three.js, en mètres : `x` est, `y` haut, `z` sud. */
export interface ScenePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Repère local (+ altitude en mètres) → scène three.js. */
export function localToScene(p: LocalPoint, altitude = 0): ScenePoint {
  // `0 - p.y` plutôt que `-p.y` : le nord 0 donne z = 0 et non −0.
  return { x: p.x, y: altitude, z: 0 - p.y };
}

/** Scène three.js → repère local et altitude. */
export function sceneToLocal(p: ScenePoint): { point: LocalPoint; altitude: number } {
  return { point: { x: p.x, y: 0 - p.z }, altitude: p.y };
}
