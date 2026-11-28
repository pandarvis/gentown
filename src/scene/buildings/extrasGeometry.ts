/**
 * Géométrie des petits volumes du mode Détaillé (`extras.ts`) : prismes (cheminées,
 * bandeaux d'enseigne), balcons (dalle et garde-corps plein), lucarnes (à deux pans ou en
 * appentis, face avant percée d'une fenêtre en creux).
 *
 * Chaque volume est **fermé** (toutes ses faces, y compris celles enfoncées dans le toit
 * ou collées au mur, qui regardent l'intérieur et ne se voient pas) : aucune arête ouverte,
 * pas de vide visible là où il traverse un pan ou touche un mur. Chaque face est une
 * facette plane, triangulée sans sommet au milieu du côté d'un de ses triangles.
 *
 * Fonctions pures, sans WebGL.
 */
import type { LocalPoint } from '../../geo/types';
import { convexFacet, openingFacets, pushOriented, rectilinearCells } from './facade';
import type { Opening } from './facadePlan';
import type { Facet, FacetPart, LocalPoint3 } from './types';

type Normal = readonly [number, number, number];

/** Aire signée d'un polygone plan (positive : sens trigonométrique). */
function signedArea2d(polygon: readonly LocalPoint[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/**
 * Prisme droit fermé sur un polygone convexe (`polygon`, repère local), de `z0` à `z1` :
 * un côté par arête, le dessus, le dessous. 6 facettes, 12 triangles pour un quadrilatère.
 */
export function prismFacets(polygon: readonly LocalPoint[], z0: number, z1: number, part: FacetPart): Facet[] {
  const ring = signedArea2d(polygon) >= 0 ? polygon : [...polygon].reverse();
  const facets: (Facet | null)[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    // Extérieur à droite de a → b (sens trigonométrique).
    const normal: Normal = [(b.y - a.y) / length, -(b.x - a.x) / length, 0];
    facets.push(
      convexFacet(
        [
          { x: a.x, y: a.y, z: z0 },
          { x: b.x, y: b.y, z: z0 },
          { x: b.x, y: b.y, z: z1 },
          { x: a.x, y: a.y, z: z1 },
        ],
        normal,
        part,
      ),
    );
  }
  facets.push(convexFacet(ring.map((p) => ({ x: p.x, y: p.y, z: z1 })), [0, 0, 1], part));
  facets.push(convexFacet(ring.map((p) => ({ x: p.x, y: p.y, z: z0 })), [0, 0, -1], part));
  return facets.filter((f): f is Facet => f !== null);
}

/**
 * Facette plane d'un polygone rectiligne (contour et trous à côtés parallèles aux axes
 * `(u, v)`), placée dans l'espace par `to3`, tournée vers `normal` : triangulée sur la
 * grille de ses coordonnées (comme les murs des façades).
 */
function rectilinearFacet(
  outline: readonly (readonly [number, number])[],
  holes: readonly (readonly (readonly [number, number])[])[],
  to3: (u: number, v: number) => LocalPoint3,
  normal: Normal,
  part: FacetPart,
): Facet | null {
  const triangles: LocalPoint3[] = [];
  for (const [u0, u1, v0, v1] of rectilinearCells(outline, holes)) {
    const p00 = to3(u0, v0);
    const p10 = to3(u1, v0);
    const p11 = to3(u1, v1);
    const p01 = to3(u0, v1);
    pushOriented(triangles, p00, p10, p11, normal);
    pushOriented(triangles, p00, p11, p01, normal);
  }
  return triangles.length > 0 ? { triangles, part } : null;
}

/** Repère d'un mur (ou d'une face avant) : origine, direction `u` le long, normale extérieure `n` (à droite de `u`). */
export interface PlaneFrame {
  readonly origin: LocalPoint;
  readonly ux: number;
  readonly uy: number;
  readonly nx: number;
  readonly ny: number;
}

/** Dimensions d'un balcon dans le repère du mur : `t` le long, saillie, altitudes. */
export interface BalconyShape {
  readonly t0: number;
  readonly t1: number;
  /** Saillie (m). */
  readonly depth: number;
  /** Dessous de la dalle, dessus de la dalle, haut du garde-corps (m). */
  readonly zBottom: number;
  readonly zFloor: number;
  readonly zTop: number;
  /** Épaisseur du garde-corps (m). */
  readonly parapet: number;
}

/**
 * Balcon : dalle en saillie et garde-corps plein (devant et deux côtés), un seul volume
 * fermé en « bac » : dessous, devant, côtés, dos collé au mur (en U, tourné vers le mur),
 * dessus du garde-corps (en U), faces intérieures et sol du balcon. 10 facettes.
 */
export function balconyFacets(frame: PlaneFrame, shape: BalconyShape): Facet[] {
  const { t0, t1, depth: d, zBottom: zb, zFloor: zs, zTop: zt, parapet: e } = shape;
  const at = (t: number, n: number, z: number): LocalPoint3 => ({
    x: frame.origin.x + frame.ux * t + frame.nx * n,
    y: frame.origin.y + frame.uy * t + frame.ny * n,
    z,
  });
  const out: Normal = [frame.nx, frame.ny, 0];
  const back: Normal = [-frame.nx, -frame.ny, 0];
  const along: Normal = [frame.ux, frame.uy, 0];
  const against: Normal = [-frame.ux, -frame.uy, 0];
  const up: Normal = [0, 0, 1];
  const down: Normal = [0, 0, -1];
  const part: FacetPart = 'balcon';
  const quad = (points: LocalPoint3[], normal: Normal): Facet | null => convexFacet(points, normal, part);
  const facets = [
    // Dessous de la dalle.
    quad([at(t0, 0, zb), at(t1, 0, zb), at(t1, d, zb), at(t0, d, zb)], down),
    // Devant, côtés (pleine hauteur, dalle et garde-corps).
    quad([at(t0, d, zb), at(t1, d, zb), at(t1, d, zt), at(t0, d, zt)], out),
    quad([at(t0, 0, zb), at(t0, d, zb), at(t0, d, zt), at(t0, 0, zt)], against),
    quad([at(t1, 0, zb), at(t1, d, zb), at(t1, d, zt), at(t1, 0, zt)], along),
    // Dos, collé au mur : en U (le creux du balcon est ouvert sur le mur).
    rectilinearFacet(
      [
        [t0, zb],
        [t1, zb],
        [t1, zt],
        [t1 - e, zt],
        [t1 - e, zs],
        [t0 + e, zs],
        [t0 + e, zt],
        [t0, zt],
      ],
      [],
      (t, z) => at(t, 0, z),
      back,
      part,
    ),
    // Dessus du garde-corps : en U.
    rectilinearFacet(
      [
        [t0, 0],
        [t0 + e, 0],
        [t0 + e, d - e],
        [t1 - e, d - e],
        [t1 - e, 0],
        [t1, 0],
        [t1, d],
        [t0, d],
      ],
      [],
      (t, n) => at(t, n, zt),
      up,
      part,
    ),
    // Faces intérieures du garde-corps, sol du balcon.
    quad([at(t0 + e, d - e, zs), at(t1 - e, d - e, zs), at(t1 - e, d - e, zt), at(t0 + e, d - e, zt)], back),
    quad([at(t0 + e, 0, zs), at(t0 + e, d - e, zs), at(t0 + e, d - e, zt), at(t0 + e, 0, zt)], along),
    quad([at(t1 - e, 0, zs), at(t1 - e, d - e, zs), at(t1 - e, d - e, zt), at(t1 - e, 0, zt)], against),
    quad([at(t0 + e, 0, zs), at(t1 - e, 0, zs), at(t1 - e, d - e, zs), at(t0 + e, d - e, zs)], up),
  ];
  return facets.filter((f): f is Facet => f !== null);
}

/** Une lucarne, dans le repère de son pan (voir `dormerFacets`). */
export interface DormerShape {
  /** Forme du petit toit : deux pans (faîtage perpendiculaire au mur) ou appentis (une pente vers l'avant). */
  readonly kind: 'deux-pans' | 'appentis';
  /** Point de la face avant à gauche (vue de devant), au niveau du pan. */
  readonly frontLeft: LocalPoint;
  /** Direction le long de la face avant (vers la droite vue de devant). */
  readonly ux: number;
  readonly uy: number;
  /** Normale de la face avant (vers l'égout) ; le corps s'étend vers l'arrière (`−n`). */
  readonly nx: number;
  readonly ny: number;
  /** Largeur (m) et profondeur jusqu'à l'arrière enfoui dans le pan (m). */
  readonly width: number;
  readonly depth: number;
  /** Bas du volume (enfoui sous le pan), haut de la face avant (égout de la lucarne). */
  readonly zBottom: number;
  readonly zEave: number;
  /** Deux pans : faîtage ; appentis : haut de la pente, à l'arrière. */
  readonly zTop: number;
  /** Fenêtre de la face avant (`t` depuis `frontLeft`), `null` sans fenêtre. */
  readonly window: Opening | null;
}

/**
 * Lucarne : volume fermé posé sur un pan, enfoncé dedans (dessous et arrière sous le pan,
 * pas de vide visible) : face avant verticale percée d'une fenêtre en creux, deux joues,
 * petit toit (deux pans ou appentis), arrière, dessous. Facettes « lucarne » ; le creux
 * de la fenêtre est une « ouverture ».
 */
export function dormerFacets(shape: DormerShape): Facet[] {
  const { width: w, depth: d, zBottom: zb, zEave: ze, zTop: zt } = shape;
  const at = (t: number, back: number, z: number): LocalPoint3 => ({
    x: shape.frontLeft.x + shape.ux * t - shape.nx * back,
    y: shape.frontLeft.y + shape.uy * t - shape.ny * back,
    z,
  });
  const out: Normal = [shape.nx, shape.ny, 0];
  const backward: Normal = [-shape.nx, -shape.ny, 0];
  const right: Normal = [shape.ux, shape.uy, 0];
  const left: Normal = [-shape.ux, -shape.uy, 0];
  const part: FacetPart = 'lucarne';
  const gable = shape.kind === 'deux-pans';
  const facets: (Facet | null)[] = [];

  // Face avant : rectangle (avec le trou de la fenêtre), et pour deux pans le pignon au-dessus,
  // en éventail depuis le faîtage sur tous les sommets du haut du rectangle (pas de jonction en T).
  const holes = shape.window
    ? [
        [
          [shape.window.t0, shape.window.z0],
          [shape.window.t0, shape.window.z1],
          [shape.window.t1, shape.window.z1],
          [shape.window.t1, shape.window.z0],
        ] as const,
      ]
    : [];
  const outline = [
    [0, zb],
    [w, zb],
    [w, ze],
    [0, ze],
  ] as const;
  const front = rectilinearFacet(outline, holes, (t, z) => at(t, 0, z), out, part);
  if (front && gable) {
    const tops = [0, w, ...(shape.window ? [shape.window.t0, shape.window.t1] : [])].sort((u, v) => u - v);
    const apex = at(w / 2, 0, zt);
    const triangles = [...front.triangles];
    for (let k = 0; k + 1 < tops.length; k++) pushOriented(triangles, at(tops[k]!, 0, ze), at(tops[k + 1]!, 0, ze), apex, out);
    facets.push({ triangles, part });
  } else {
    facets.push(front);
  }
  if (shape.window) {
    const frame = { ux: shape.ux, uy: shape.uy, nx: shape.nx, ny: shape.ny, length: w };
    facets.push(...openingFacets(shape.frontLeft, frame, shape.window));
  }

  // Joues : de l'avant à l'arrière, sous l'égout (deux pans) ou sous la pente (appentis).
  const backTop = gable ? ze : zt;
  facets.push(convexFacet([at(0, 0, zb), at(0, d, zb), at(0, d, backTop), at(0, 0, ze)], left, part));
  facets.push(convexFacet([at(w, 0, zb), at(w, 0, ze), at(w, d, backTop), at(w, d, zb)], right, part));

  // Petit toit.
  if (gable) {
    facets.push(convexFacet([at(0, 0, ze), at(w / 2, 0, zt), at(w / 2, d, zt), at(0, d, ze)], [-shape.ux, -shape.uy, 1], part));
    facets.push(convexFacet([at(w, 0, ze), at(w, d, ze), at(w / 2, d, zt), at(w / 2, 0, zt)], [shape.ux, shape.uy, 1], part));
  } else {
    facets.push(convexFacet([at(0, 0, ze), at(w, 0, ze), at(w, d, zt), at(0, d, zt)], [0, 0, 1], part));
  }

  // Arrière (enfoui dans le pan) et dessous.
  const backFace = gable
    ? [at(0, d, zb), at(w, d, zb), at(w, d, ze), at(w / 2, d, zt), at(0, d, ze)]
    : [at(0, d, zb), at(w, d, zb), at(w, d, zt), at(0, d, zt)];
  facets.push(convexFacet(backFace, backward, part));
  facets.push(convexFacet([at(0, 0, zb), at(w, 0, zb), at(w, d, zb), at(0, d, zb)], [0, 0, -1], part));
  return facets.filter((f): f is Facet => f !== null);
}
