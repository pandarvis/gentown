/**
 * Collégiale Saint-Salvi d'Albi : église en croix latine, nef à bas-côtés, chevet à pans,
 * clocher carré sur le bras nord du transept (base romane en pierre, étage gothique en
 * pierre, étage de brique de 1382, tour de guet au sommet), petite tour sud, et la galerie
 * sud du cloître, la seule conservée. Modèle low poly paramétrique.
 *
 * Repère du modèle : origine au centre du rectangle orienté de l'emprise BD TOPO de
 * l'église, `x` le long de la nef, de la façade ouest vers le chevet (cap ≈ 78°), `y` à
 * gauche (vers le nord), `z` hauteur au-dessus du sol du modèle. Niveaux en altitudes NGF
 * (LiDAR HD), convertis par `modelLevels`. Dimensions et sources : `SAINT_SALVI`
 * ci-dessous et `src/scene/monuments/README.md`.
 */
import type { LocalPoint } from '../../../geo/types';
import { modelLevels } from '../levels';
import {
  box,
  gableRoof,
  halfDisk,
  prism,
  pyramid,
  rotatedBox,
  shedRoof,
  spire,
  squareTower,
  wallAlong,
  type Solid,
} from '../lowpoly';
import type { MonumentBuildContext, MonumentDefinition } from '../types';

type Point = readonly [number, number];

const pt = ([x, y]: Point): LocalPoint => ({ x, y });

/**
 * Plan (m, repère du modèle) : « BD TOPO » (emprises de l'église et du bas-côté nord,
 * édition servie le 27/11/2026) ou « OSM » (jardin du cloître). Niveaux (altitudes NGF, m) :
 * « LiDAR » (MNS du LiDAR HD de l'IGN) ; « estimé » faute de mesure ou de chiffre publié.
 */
export const SAINT_SALVI = {
  /** Sol IGN de l'église (BD TOPO, `altitude_minimale_sol`) : référence des niveaux sans relief. */
  groundReference: 174.3,
  /**
   * Vaisseau central, de la façade ouest au chevet (BD TOPO : 59,5 m hors œuvre avec
   * l'abside ; 53 m dans œuvre selon l'Inventaire) ; gouttière 195 m, faîtage 197,3 m
   * (LiDAR), tuile creuse à longs pans (Inventaire).
   */
  nave: { westX: -31, eastX: 21, minY: -7, maxY: 5, eave: 195, ridge: 197.3 },
  /** Bas-côtés en appentis (BD TOPO ; le nord est saisi à part) : gouttière 185 m, haut 189,5 m contre la nef (LiDAR). */
  aisles: {
    north: { minX: -30.5, maxX: 7.5, outerY: 12.5 },
    south: { minX: -31, maxX: 7.5, outerY: -14 },
    eave: 185,
    top: 189.5,
  },
  /**
   * Absidioles « greffées sur le transept » (Inventaire), de part et d'autre du chœur :
   * emprises BD TOPO, en appentis comme les bas-côtés (hauteurs estimées).
   */
  chapels: [
    { a: [21, -7], b: [16, -7], depth: 7.5 },
    { a: [16, 5], b: [19.5, 5], depth: 8 },
  ] as const,
  /** Transept, toit au niveau de la nef (BD TOPO, LiDAR). */
  transept: { minX: 7.5, maxX: 16, minY: -13.5, maxY: 11.75, eave: 195, ridge: 197.3 },
  /** Bras sud du transept, plus bas (BD TOPO ; toit LiDAR 191 à 192 m). */
  southArm: { minX: 7.5, maxX: 15.5, minY: -21.5, maxY: -13.5, eave: 189, ridge: 192 },
  /**
   * Chevet : abside à cinq pans (« chevet pentagonal », Inventaire), rayon 7 m (BD TOPO),
   * gouttière 194 m (LiDAR), contreforts droits (BD TOPO), toit en demi-cône jusqu'au faîtage.
   */
  apse: { center: [21, -1], radius: 7, sides: 5, eave: 194, buttress: { halfWidth: 0.7, depth: 1.6, top: 192.5 } },
  /**
   * Clocher (tour nord), carré de 9,5 m sur le bras nord du transept (BD TOPO, LiDAR).
   * Trois étages (Wikipédia : « partie basse, en pierre … roman languedocien à bandes
   * lombardes ; l'intermédiaire … gothique en pierre à arcatures brisées ; le sommet en
   * brique rouge », étage de 1382) : sommet de la tour à 201 m (LiDAR) ; hauteurs des étages
   * estimées ; léger retrait à chaque étage (estimé).
   */
  tower: {
    center: [11.5, 16.5],
    stages: [
      { name: 'clocher-roman', halfSide: 4.75, top: 188.3 },
      { name: 'clocher-gothique', halfSide: 4.55, top: 193.3 },
      { name: 'clocher-brique', halfSide: 4.35, top: 201 },
    ],
  },
  /** Tour de guet (« gachole ») sur l'angle sud-ouest du clocher : 3,6 m de côté, 209,3 m, pointe 210,1 m (LiDAR). */
  watchtower: { center: [9, 14], halfSide: 1.8, top: 209.3, roof: 210.1 },
  /** Petite tour sud, contre le bras sud du transept : 4 m de côté, 201,5 m, pointe 202,5 m (LiDAR). */
  southTower: { center: [10.6, -13.4], halfSide: 2, top: 201.5, roof: 202.5 },
  /**
   * Cloître trapézoïdal au sud de l'église (Inventaire, OSM « Jardin du Cloître
   * Saint-Salvi ») ; seule sa galerie sud est conservée en entier (Wikipédia). Galerie le
   * long du côté sud du préau (OSM), 4 m de profondeur (estimé), toit en appentis de 177,3 à
   * 178,8 m (LiDAR ≈ 178 à 179 m), arcade sur piles (estimé).
   */
  cloister: {
    from: [-18, -29],
    to: [4, -39],
    depth: 4,
    backWall: 0.6,
    eave: 177.3,
    top: 178.8,
    lintel: 176.6,
    pier: 0.6,
    piers: 9,
  },
} as const;

/** Identifiant BD TOPO de la collégiale (nature « Eglise », 19 m, sol 174,3 m). */
export const SAINT_SALVI_ID = 'BATIMENT0000000339387181';

/** Identifiant BD TOPO du bas-côté nord, saisi à part : remplacé par le modèle. */
export const SAINT_SALVI_NORTH_AISLE_ID = 'BATIMENT0000000339387178';

/** Construit les volumes de la collégiale (repère du modèle). */
export function buildSaintSalvi(context: MonumentBuildContext): Solid[] {
  const d = SAINT_SALVI;
  const { bottom } = context;
  const level = modelLevels(context, d.groundReference);
  const top = (altitude: number, from = bottom): number => level.top(altitude, from);
  const solids: Solid[] = [];

  // Vaisseau central et toit à deux pans, du pignon ouest à l'abside.
  const n = d.nave;
  const axis = (n.minY + n.maxY) / 2;
  const halfWidth = (n.maxY - n.minY) / 2;
  const naveEave = top(n.eave);
  const naveRidge = top(n.ridge, naveEave);
  solids.push(box('nef', n.westX, n.minY, n.eastX, n.maxY, bottom, naveEave));
  solids.push(gableRoof('toits', { x: n.westX, y: axis }, { x: n.eastX, y: axis }, halfWidth, naveEave, naveRidge));

  // Bas-côtés en appentis contre la nef.
  const a = d.aisles;
  const aisleEave = top(a.eave);
  const aisleTop = top(a.top, aisleEave);
  solids.push(box('bas-cotes', a.north.minX, n.maxY, a.north.maxX, a.north.outerY, bottom, aisleEave));
  solids.push(shedRoof('toits', { x: a.north.minX, y: n.maxY }, { x: a.north.maxX, y: n.maxY }, a.north.outerY - n.maxY, aisleEave, aisleTop));
  solids.push(box('bas-cotes', a.south.minX, a.south.outerY, a.south.maxX, n.minY, bottom, aisleEave));
  solids.push(shedRoof('toits', { x: a.south.maxX, y: n.minY }, { x: a.south.minX, y: n.minY }, n.minY - a.south.outerY, aisleEave, aisleTop));

  // Absidioles de part et d'autre du chœur.
  for (const chapel of d.chapels) {
    const p = pt(chapel.a);
    const q = pt(chapel.b);
    solids.push(wallAlong('bas-cotes', p, q, chapel.depth, bottom, aisleEave));
    solids.push(shedRoof('toits', p, q, chapel.depth, aisleEave, aisleTop));
  }

  // Transept (toit perpendiculaire à la nef) et bras sud plus bas.
  const t = d.transept;
  const tx = (t.minX + t.maxX) / 2;
  const tEave = top(t.eave);
  solids.push(box('transept', t.minX, t.minY, t.maxX, t.maxY, bottom, tEave));
  solids.push(gableRoof('toits', { x: tx, y: t.minY }, { x: tx, y: t.maxY }, (t.maxX - t.minX) / 2, tEave, top(t.ridge, tEave)));
  const s = d.southArm;
  const sx = (s.minX + s.maxX) / 2;
  const sEave = top(s.eave);
  solids.push(box('transept', s.minX, s.minY, s.maxX, s.maxY, bottom, sEave));
  solids.push(gableRoof('toits', { x: sx, y: s.minY }, { x: sx, y: s.maxY }, (s.maxX - s.minX) / 2, sEave, top(s.ridge, sEave)));

  // Chevet à cinq pans, toit en demi-cône jusqu'au faîtage, contreforts droits aux angles.
  const ap = d.apse;
  const apseCenter = pt(ap.center);
  const apseRing = halfDisk(apseCenter, ap.radius, ap.sides, 0);
  const apseEave = top(ap.eave);
  solids.push(prism('chevet', apseRing, bottom, apseEave));
  solids.push(pyramid('toits', apseRing, apseEave, { ...apseCenter, z: Math.max(naveRidge, apseEave + 0.5) }));
  for (let k = 1; k < ap.sides; k++) {
    const angle = -Math.PI / 2 + (k * Math.PI) / ap.sides;
    const b = ap.buttress;
    const at = { x: apseCenter.x + (ap.radius + b.depth / 2 - 0.1) * Math.cos(angle), y: apseCenter.y + (ap.radius + b.depth / 2 - 0.1) * Math.sin(angle) };
    solids.push(rotatedBox('chevet', at, angle, b.depth / 2, b.halfWidth, bottom, top(b.top)));
  }

  // Clocher : trois étages en léger retrait, tour de guet sur l'angle sud-ouest.
  const tw = d.tower;
  let floor = bottom;
  for (const stage of tw.stages) {
    const stageTop = top(stage.top, floor);
    solids.push(squareTower(stage.name, pt(tw.center), stage.halfSide, floor, stageTop));
    floor = stageTop;
  }
  const w = d.watchtower;
  const wTop = top(w.top, floor);
  solids.push(squareTower('tour-de-guet', pt(w.center), w.halfSide, floor, wTop));
  solids.push(spire('tour-de-guet', pt(w.center), w.halfSide * Math.SQRT2, 4, wTop, top(w.roof, wTop)));

  // Petite tour sud.
  const st = d.southTower;
  const stTop = top(st.top);
  solids.push(squareTower('tour-sud', pt(st.center), st.halfSide, bottom, stTop));
  solids.push(spire('tour-sud', pt(st.center), st.halfSide * Math.SQRT2, 4, stTop, top(st.roof, stTop)));

  // Galerie sud du cloître : mur du fond, piles de l'arcade, linteau, toit en appentis.
  const c = d.cloister;
  const from = pt(c.from);
  const to = pt(c.to);
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const ux = (to.x - from.x) / length;
  const uy = (to.y - from.y) / length;
  const left = { x: -uy, y: ux }; // vers le préau
  const front = (p: LocalPoint, offset: number): LocalPoint => ({ x: p.x + left.x * offset, y: p.y + left.y * offset });
  const eave = top(c.eave);
  const lintel = top(c.lintel);
  solids.push(wallAlong('cloitre', from, to, c.backWall, bottom, eave));
  const frontFrom = front(from, c.depth - c.pier);
  const frontTo = front(to, c.depth - c.pier);
  solids.push(wallAlong('cloitre', frontFrom, frontTo, c.pier, lintel, eave));
  const angle = Math.atan2(uy, ux);
  for (let i = 0; i < c.piers; i++) {
    const along = c.pier / 2 + ((length - c.pier) * i) / (c.piers - 1);
    const center = front({ x: from.x + ux * along, y: from.y + uy * along }, c.depth - c.pier / 2);
    solids.push(rotatedBox('cloitre', center, angle, c.pier / 2, c.pier / 2, bottom, lintel));
  }
  solids.push(shedRoof('cloitre', from, to, c.depth, eave, top(c.top, eave)));
  return solids;
}

/** Entrée du registre : la collégiale Saint-Salvi. */
export const SAINT_SALVI_ALBI: MonumentDefinition = {
  key: 'albi-saint-salvi',
  name: "Collégiale Saint-Salvi d'Albi",
  identify: {
    ids: [SAINT_SALVI_ID],
    // Repli si l'identifiant change : 43,92801° N, 2,1446° E (Wikidata Q2984025), église de plus de 800 m².
    near: { lon: 2.1446, lat: 43.92801, radius: 60 },
    natures: ['Eglise'],
    minArea: 800,
  },
  axisBearing: 90, // chevet à l'est
  absorbIds: [SAINT_SALVI_NORTH_AISLE_ID],
  category: 'monument',
  build: buildSaintSalvi,
};
