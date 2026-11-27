/**
 * Boîte à outils low poly des monuments : des volumes simples (prisme, tour, flèche,
 * toit à deux pans, demi-cylindre, contrefort), toujours **fermés**, à **facettes planes**,
 * normales vers l'extérieur.
 *
 * Tout se construit dans le repère du modèle (mètres) : `x` le long de l'axe du monument
 * (par exemple de l'ouest vers le chevet), `y` à sa gauche, `z` vers le haut à partir du
 * sol (`z = 0`). `placeMonument` (voir `place.ts`) pose ensuite le modèle sur l'emprise
 * réelle. Les anneaux au sol sont dans le sens trigonométrique vu de dessus.
 *
 * Module pur : ni DOM ni WebGL.
 */
import { signedArea } from '../../data/buildings/geometry';
import type { Ring } from '../../data/buildings';
import type { LocalPoint } from '../../geo/types';
import { triangulatePolygon } from '../buildings/roof';
import type { Facet, LocalPoint3 } from '../buildings/types';

/** Point du repère du modèle : `x` le long de l'axe, `y` à gauche, `z` hauteur au-dessus du sol (m). */
export type ModelPoint = LocalPoint3;

/**
 * Volume fermé : facettes planes (une facette = un polygone de l'export SVG), normales
 * vers l'extérieur. `part` nomme la partie du monument (« nef », « clocher »…) ;
 * `footprint` est son contour vu de dessus (anneau trigonométrique), pour l'emprise.
 */
export interface Solid {
  readonly part: string;
  readonly facets: readonly Facet[];
  readonly footprint: Ring;
}

const TAU = 2 * Math.PI;

function check(condition: boolean, message: string): void {
  if (!condition) throw new RangeError(message);
}

/** Facette d'un polygone plan **convexe**, sommets dans le sens trigonométrique vu de l'extérieur (éventail). */
export function convexFacet(points: readonly ModelPoint[]): Facet {
  const triangles: ModelPoint[] = [];
  for (let i = 1; i + 1 < points.length; i++) triangles.push(points[0]!, points[i]!, points[i + 1]!);
  return { triangles };
}

/** Facette horizontale d'un anneau (même concave) à l'altitude `z`, tournée vers le haut ou vers le bas. */
export function capFacet(ring: Ring, z: number, facing: 'haut' | 'bas'): Facet {
  const flat = triangulatePolygon({ outer: ring, holes: [] });
  const triangles: ModelPoint[] = [];
  for (let i = 0; i + 2 < flat.length; i += 3) {
    const [a, b, c] = [flat[i]!, flat[i + 1]!, flat[i + 2]!];
    if (facing === 'haut') triangles.push({ ...a, z }, { ...b, z }, { ...c, z });
    else triangles.push({ ...a, z }, { ...c, z }, { ...b, z });
  }
  return { triangles };
}

/**
 * Polygone régulier à `sides` côtés (sens trigonométrique), de rayon `radius` (centre →
 * sommet). `startAngle` (radians) : angle du premier sommet ; `Math.PI / sides` met un
 * côté face à chaque axe pour un nombre de côtés pair.
 */
export function regularPolygon(center: LocalPoint, radius: number, sides: number, startAngle = 0): LocalPoint[] {
  check(Number.isInteger(sides) && sides >= 3, `Un polygone régulier a au moins 3 côtés (reçu ${sides}).`);
  check(radius > 0, `Rayon nul ou négatif : ${radius}.`);
  const ring: LocalPoint[] = [];
  for (let i = 0; i < sides; i++) {
    const a = startAngle + (TAU * i) / sides;
    ring.push({ x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) });
  }
  return ring;
}

/**
 * Demi-disque à `sides` côtés courbes : arc de `facing − 90°` à `facing + 90°` (sens
 * trigonométrique), fermé par le diamètre. `facing` (radians) : direction du bombé.
 */
export function halfDisk(center: LocalPoint, radius: number, sides: number, facing: number): LocalPoint[] {
  check(Number.isInteger(sides) && sides >= 2, `Un demi-cylindre a au moins 2 côtés courbes (reçu ${sides}).`);
  check(radius > 0, `Rayon nul ou négatif : ${radius}.`);
  const ring: LocalPoint[] = [];
  for (let i = 0; i <= sides; i++) {
    const a = facing - Math.PI / 2 + (Math.PI * i) / sides;
    ring.push({ x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) });
  }
  return ring;
}

/**
 * Prisme droit sur un anneau (contour trigonométrique, convexe ou non, sans trou), de
 * `bottom` à `top` : un mur par côté, dessus et dessous. C'est la brique de base : nef,
 * étage de tour, contrefort…
 */
export function prism(part: string, ring: Ring, bottom: number, top: number): Solid {
  check(ring.length >= 3, 'Un prisme demande au moins 3 sommets.');
  check(top > bottom, `Prisme « ${part} » : le haut (${top}) doit dépasser le bas (${bottom}).`);
  check(signedArea(ring) > 0, `Prisme « ${part} » : l'anneau doit être dans le sens trigonométrique.`);
  const facets: Facet[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    // Contour trigonométrique : l'extérieur est à droite de a → b.
    facets.push(
      convexFacet([
        { x: a.x, y: a.y, z: bottom },
        { x: b.x, y: b.y, z: bottom },
        { x: b.x, y: b.y, z: top },
        { x: a.x, y: a.y, z: top },
      ]),
    );
  }
  facets.push(capFacet(ring, top, 'haut'), capFacet(ring, bottom, 'bas'));
  return { part, facets, footprint: [...ring] };
}

/** Prisme sur un rectangle aligné sur les axes du modèle. */
export function box(part: string, minX: number, minY: number, maxX: number, maxY: number, bottom: number, top: number): Solid {
  check(maxX > minX && maxY > minY, `Boîte « ${part} » vide.`);
  const ring: LocalPoint[] = [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
  return prism(part, ring, bottom, top);
}

/** Tour ronde à `sides` côtés (un prisme sur un polygone régulier, un côté face à l'axe `x`). */
export function roundTower(
  part: string,
  center: LocalPoint,
  radius: number,
  sides: number,
  bottom: number,
  top: number,
): Solid {
  return prism(part, regularPolygon(center, radius, sides, Math.PI / sides), bottom, top);
}

/** Tour carrée de demi-côté `halfSide`, tournée de `angle` radians (0 : côtés alignés sur les axes). */
export function squareTower(
  part: string,
  center: LocalPoint,
  halfSide: number,
  bottom: number,
  top: number,
  angle = 0,
): Solid {
  return prism(part, regularPolygon(center, halfSide * Math.SQRT2, 4, Math.PI / 4 + angle), bottom, top);
}

/**
 * Pyramide sur un anneau (posé à `bottom`) jusqu'au sommet `apex` : toit pyramidal, flèche,
 * toit en demi-cône d'une abside. Chaque côté de l'anneau donne une facette triangulaire ;
 * l'anneau doit être vu « en étoile » depuis l'aplomb du sommet (convexe, ou demi-disque
 * avec le sommet sur le diamètre).
 */
export function pyramid(part: string, ring: Ring, bottom: number, apex: ModelPoint): Solid {
  check(ring.length >= 3, 'Une pyramide demande au moins 3 sommets.');
  check(apex.z > bottom, `Pyramide « ${part} » : le sommet (${apex.z}) doit dépasser la base (${bottom}).`);
  check(signedArea(ring) > 0, `Pyramide « ${part} » : l'anneau doit être dans le sens trigonométrique.`);
  const facets: Facet[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    facets.push(convexFacet([{ x: a.x, y: a.y, z: bottom }, { x: b.x, y: b.y, z: bottom }, apex]));
  }
  facets.push(capFacet(ring, bottom, 'bas'));
  return { part, facets, footprint: [...ring] };
}

/** Flèche (ou toit pyramidal) sur un polygone régulier à `sides` côtés, de `bottom` à la pointe `top`. */
export function spire(
  part: string,
  center: LocalPoint,
  radius: number,
  sides: number,
  bottom: number,
  top: number,
): Solid {
  return pyramid(part, regularPolygon(center, radius, sides, Math.PI / sides), bottom, { ...center, z: top });
}

/**
 * Toit à deux pans : faîtage de `a` à `b` (au sol, vus de dessus) à l'altitude `ridge`,
 * gouttières à `halfWidth` de part et d'autre, à `eave`. Deux pans, deux pignons
 * triangulaires verticaux et un dessous : un prisme à section triangulaire.
 */
export function gableRoof(
  part: string,
  a: LocalPoint,
  b: LocalPoint,
  halfWidth: number,
  eave: number,
  ridge: number,
): Solid {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  check(length > 0, `Toit « ${part} » : faîtage de longueur nulle.`);
  check(halfWidth > 0 && ridge > eave, `Toit « ${part} » : largeur ou hauteur nulle.`);
  // u : le long du faîtage ; v : à sa gauche.
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  const vx = -uy * halfWidth;
  const vy = ux * halfWidth;
  const a0 = { x: a.x - vx, y: a.y - vy, z: eave }; // droite de a
  const a1 = { x: a.x + vx, y: a.y + vy, z: eave }; // gauche de a
  const b0 = { x: b.x - vx, y: b.y - vy, z: eave };
  const b1 = { x: b.x + vx, y: b.y + vy, z: eave };
  const ra = { x: a.x, y: a.y, z: ridge };
  const rb = { x: b.x, y: b.y, z: ridge };
  const facets: Facet[] = [
    convexFacet([a0, b0, rb, ra]), // pan de droite
    convexFacet([b1, a1, ra, rb]), // pan de gauche
    convexFacet([a1, a0, ra]), // pignon côté a
    convexFacet([b0, b1, rb]), // pignon côté b
    convexFacet([a0, a1, b1, b0]), // dessous
  ];
  return { part, facets, footprint: [a0, b0, b1, a1] };
}

/**
 * Demi-cylindre à `sides` côtés courbes, de `bottom` à `top`, bombé dans la direction
 * `facing` (radians) : abside, chevet, contrefort semi-circulaire. Le côté plat est sur
 * le diamètre qui passe par `center`.
 */
export function halfCylinder(
  part: string,
  center: LocalPoint,
  radius: number,
  sides: number,
  facing: number,
  bottom: number,
  top: number,
): Solid {
  return prism(part, halfDisk(center, radius, sides, facing), bottom, top);
}

/** Enfoncement (m) du côté plat d'un contrefort dans le mur, pour qu'aucune fente ne paraisse. */
export const BUTTRESS_EMBED_M = 0.1;

/**
 * Contrefort semi-circulaire posé contre un mur : demi-cylindre de rayon `radius` centré
 * sur le point `at` du parement, bombé vers l'extérieur (`facing`, radians), de `bottom`
 * à `top`. Le côté plat est enfoncé de `BUTTRESS_EMBED_M` dans le mur.
 */
export function buttress(
  part: string,
  at: LocalPoint,
  facing: number,
  radius: number,
  bottom: number,
  top: number,
  sides = 4,
): Solid {
  const center = { x: at.x - BUTTRESS_EMBED_M * Math.cos(facing), y: at.y - BUTTRESS_EMBED_M * Math.sin(facing) };
  return halfCylinder(part, center, radius + BUTTRESS_EMBED_M, sides, facing, bottom, top);
}

/**
 * Rangée de `count` contreforts régulièrement espacés le long du parement, de `a` à `b`
 * (extrémités comprises), bombés vers la droite de `a → b` : l'extérieur pour un contour
 * parcouru dans le sens trigonométrique.
 */
export function buttressRow(
  part: string,
  a: LocalPoint,
  b: LocalPoint,
  count: number,
  radius: number,
  bottom: number,
  top: number,
  sides = 4,
): Solid[] {
  check(Number.isInteger(count) && count >= 1, `Nombre de contreforts invalide : ${count}.`);
  const facing = Math.atan2(b.y - a.y, b.x - a.x) - Math.PI / 2;
  const solids: Solid[] = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    solids.push(buttress(part, at, facing, radius, bottom, top, sides));
  }
  return solids;
}

/** L'anneau dans le sens trigonométrique (retourné s'il est horaire). */
export function ccw(ring: readonly LocalPoint[]): LocalPoint[] {
  return signedArea(ring) >= 0 ? [...ring] : [...ring].reverse();
}

/**
 * Rectangle tourné : centre, demi-longueur le long de la direction `angle` (radians),
 * demi-largeur en travers ; prisme de `bottom` à `top`. Contrefort droit, pile, pavillon
 * de biais.
 */
export function rotatedBox(
  part: string,
  center: LocalPoint,
  angle: number,
  halfLength: number,
  halfWidth: number,
  bottom: number,
  top: number,
): Solid {
  check(halfLength > 0 && halfWidth > 0, `Boîte « ${part} » vide.`);
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const corner = (s: number, t: number): LocalPoint => ({
    x: center.x + s * halfLength * ux - t * halfWidth * uy,
    y: center.y + s * halfLength * uy + t * halfWidth * ux,
  });
  return prism(part, [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], bottom, top);
}

/**
 * Mur droit d'épaisseur `thickness` dont un parement suit le segment `a → b` (vu de
 * dessus) ; le mur s'étend à **gauche** de `a → b`. Rempart, mur de terrasse, parapet.
 */
export function wallAlong(
  part: string,
  a: LocalPoint,
  b: LocalPoint,
  thickness: number,
  bottom: number,
  top: number,
): Solid {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  check(length > 0 && thickness > 0, `Mur « ${part} » de longueur ou d'épaisseur nulle.`);
  const nx = (-(b.y - a.y) / length) * thickness;
  const ny = ((b.x - a.x) / length) * thickness;
  return prism(part, [a, b, { x: b.x + nx, y: b.y + ny }, { x: a.x + nx, y: a.y + ny }], bottom, top);
}

/**
 * Toit en croupe sur un rectangle aligné sur les axes : gouttières à `eave` sur les quatre
 * côtés, faîtage à `ridge` le long du grand côté (réduit à un point sur un carré : toit en
 * pavillon). Deux pans trapézoïdaux, deux croupes triangulaires, un dessous.
 */
export function hipRoof(
  part: string,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  eave: number,
  ridge: number,
): Solid {
  check(maxX > minX && maxY > minY, `Toit « ${part} » vide.`);
  check(ridge > eave, `Toit « ${part} » : le faîtage (${ridge}) doit dépasser la gouttière (${eave}).`);
  const alongX = maxX - minX >= maxY - minY;
  const half = (alongX ? maxY - minY : maxX - minX) / 2;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const c0 = { x: minX, y: minY, z: eave };
  const c1 = { x: maxX, y: minY, z: eave };
  const c2 = { x: maxX, y: maxY, z: eave };
  const c3 = { x: minX, y: maxY, z: eave };
  const facets: Facet[] = [convexFacet([c0, c3, c2, c1])]; // dessous
  if (alongX) {
    const r0 = { x: minX + half, y: cy, z: ridge };
    const r1 = { x: maxX - half, y: cy, z: ridge };
    if (r1.x - r0.x < 1e-9) {
      const apex = { x: cx, y: cy, z: ridge };
      facets.push(convexFacet([c0, c1, apex]), convexFacet([c1, c2, apex]), convexFacet([c2, c3, apex]), convexFacet([c3, c0, apex]));
    } else {
      facets.push(
        convexFacet([c0, c1, r1, r0]), // pan sud (y min)
        convexFacet([c1, c2, r1]), // croupe x max
        convexFacet([c2, c3, r0, r1]), // pan nord (y max)
        convexFacet([c3, c0, r0]), // croupe x min
      );
    }
  } else {
    const r0 = { x: cx, y: minY + half, z: ridge };
    const r1 = { x: cx, y: maxY - half, z: ridge };
    if (r1.y - r0.y < 1e-9) {
      const apex = { x: cx, y: cy, z: ridge };
      facets.push(convexFacet([c0, c1, apex]), convexFacet([c1, c2, apex]), convexFacet([c2, c3, apex]), convexFacet([c3, c0, apex]));
    } else {
      facets.push(
        convexFacet([c0, c1, r0]), // croupe y min
        convexFacet([c1, c2, r1, r0]), // pan x max
        convexFacet([c2, c3, r1]), // croupe y max
        convexFacet([c3, c0, r0, r1]), // pan x min
      );
    }
  }
  return { part, facets, footprint: [c0, c1, c2, c3].map(({ x, y }) => ({ x, y })) };
}

/**
 * Toit en appentis (un seul pan) : le haut du pan suit le segment `a → b` à l'altitude
 * `high`, le pan descend sur `depth` m à **gauche** de `a → b` jusqu'à `low`. Volume en
 * coin : dessous horizontal à `low`, pan incliné, face verticale côté haut, deux côtés
 * triangulaires. Bas-côté contre une nef, galerie de cloître contre un mur.
 */
export function shedRoof(
  part: string,
  a: LocalPoint,
  b: LocalPoint,
  depth: number,
  low: number,
  high: number,
): Solid {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  check(length > 0 && depth > 0, `Appentis « ${part} » de longueur ou de profondeur nulle.`);
  check(high > low, `Appentis « ${part} » : le haut (${high}) doit dépasser le bas (${low}).`);
  const nx = (-(b.y - a.y) / length) * depth;
  const ny = ((b.x - a.x) / length) * depth;
  const a0 = { x: a.x, y: a.y, z: low };
  const b0 = { x: b.x, y: b.y, z: low };
  const aTop = { x: a.x, y: a.y, z: high };
  const bTop = { x: b.x, y: b.y, z: high };
  const c = { x: b.x + nx, y: b.y + ny, z: low }; // bas du pan, côté b
  const d = { x: a.x + nx, y: a.y + ny, z: low }; // bas du pan, côté a
  const facets: Facet[] = [
    convexFacet([a0, b0, bTop, aTop]), // face verticale, côté haut (à droite de a → b)
    convexFacet([aTop, bTop, c, d]), // pan
    convexFacet([a0, d, c, b0]), // dessous
    convexFacet([b0, c, bTop]), // côté b
    convexFacet([a0, aTop, d]), // côté a
  ];
  return { part, facets, footprint: [a, b, { x: c.x, y: c.y }, { x: d.x, y: d.y }] };
}

/** Applique `transform` à tous les sommets d'un volume (le contour au sol suit `x`, `y`). */
export function mapSolid(solid: Solid, transform: (p: ModelPoint) => ModelPoint): Solid {
  return {
    part: solid.part,
    facets: solid.facets.map((facet) => ({ triangles: facet.triangles.map(transform) })),
    footprint: solid.footprint.map((p) => {
      const q = transform({ x: p.x, y: p.y, z: 0 });
      return { x: q.x, y: q.y };
    }),
  };
}
