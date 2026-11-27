/**
 * Cathédrale Sainte-Cécile d'Albi : modèle low poly paramétrique.
 *
 * Repère du modèle : origine au centre du rectangle orienté de l'emprise BD TOPO, `x`
 * de l'ouest (clocher) vers l'est (chevet), `y` vers le nord, `z` hauteur au-dessus du sol.
 * Dimensions et sources : `SAINTE_CECILE` ci-dessous et `src/scene/monuments/README.md`.
 */
import type { LocalPoint } from '../../../geo/types';
import {
  box,
  buttress,
  buttressRow,
  gableRoof,
  halfDisk,
  prism,
  pyramid,
  roundTower,
  spire,
  squareTower,
  type Solid,
} from '../lowpoly';
import type { MonumentBuildContext, MonumentDefinition } from '../types';

/**
 * Dimensions (m). « source » : chiffre publié (voir le README) ; « BD TOPO » : mesuré sur
 * les emprises BD TOPO (édition servie le 27/11/2026) ; « estimé » : proportion lue sur
 * les photographies, faute de chiffre publié.
 */
export const SAINTE_CECILE = {
  /** Longueur totale hors œuvre, clocher et contreforts du chevet compris (source : 113,5 m ; BD TOPO : 113,8 m). */
  length: 113.5,
  /** Largeur totale, contreforts compris (source : 35 m). */
  width: 35,
  /** Hauteur des murs de la nef (source : 40 m ; BD TOPO, sol → gouttière : 38,3 m). */
  wallHeight: 40,
  /** Hauteur du clocher-donjon (source : 78 m). */
  towerHeight: 78,
  /** Rayon des contreforts semi-cylindriques (estimé : 35 m de largeur totale − 31,8 m entre parements BD TOPO). */
  buttressRadius: 1.6,
  /** Contreforts par flanc de la nef (estimé : onze travées droites, travées 1 à 11 de la notice Mérimée). */
  buttressesPerSide: 11,
  /** Pente du toit en tuile creuse (estimé : 30 %, pente usuelle de la tuile canal). */
  roofSlope: 0.3,
  /** Retrait (m) du mur ouest de la nef derrière la face ouest des tourelles du clocher (BD TOPO). */
  naveWestOffset: 10.5,
  /** Clocher : face ouest à 1,2 m du point le plus à l'ouest, corps carré de 17 m (BD TOPO). */
  tower: {
    westOffset: 1.2,
    halfSide: 8.5,
    /** Tourelles d'angle cylindriques : rayon et retrait du centre depuis les faces (BD TOPO). */
    turretRadius: 3.8,
    turretInset: 2.1,
    /**
     * Étages (hauteurs estimées, total publié 78 m) : base carrée à tourelles d'angle,
     * étage carré en retrait, puis trois étages octogonaux de plus en plus petits (1492).
     */
    base: 48,
    baseTurrets: 50,
    upper: { halfSide: 6.2, top: 58, turretRadius: 2.4, turretTop: 60.5 },
    octagons: [
      { radius: 6.0, top: 65.5 },
      { radius: 4.8, top: 72 },
      { radius: 3.6, top: 78 },
    ],
  },
  /** Grosses tours rondes aux angles ouest de la nef (BD TOPO : rayon ≈ 5 m). */
  westTowers: { radius: 5, offset: 14.6, halfSpan: 13, top: 41 },
  /**
   * Baldaquin (porche sud) : bâtiment BD TOPO BATIMENT0000000339384977, 10 m le long du
   * mur, 9 m de saillie, 17,9 m de haut, centré à 55,3 m de l'extrémité ouest.
   */
  baldaquin: { center: 55.3, halfLength: 5, depth: 9, eave: 15, ridge: 17.9, pinnacle: 0.6, pinnacleTop: 16, spireTop: 21 },
} as const;

/** Identifiant BD TOPO de la cathédrale (nature « Eglise », 38,3 m). */
export const SAINTE_CECILE_ID = 'BATIMENT0000000339387174';

/** Identifiant BD TOPO du baldaquin, saisi à part : remplacé par le modèle. */
export const SAINTE_CECILE_BALDAQUIN_ID = 'BATIMENT0000000339384977';

/** Construit les volumes de la cathédrale (repère du modèle). */
export function buildSainteCecile({ bottom }: MonumentBuildContext): Solid[] {
  const d = SAINTE_CECILE;
  const x0 = -d.length / 2; // point le plus à l'ouest (tourelles du clocher)
  const r = d.buttressRadius;
  const w = d.width / 2 - r; // demi-largeur entre parements
  const apseX = d.length / 2 - r - w; // centre du chevet (demi-cercle de rayon w)
  const naveX = x0 + d.naveWestOffset;
  const wall = d.wallHeight;
  const ridge = wall + w * d.roofSlope;
  const crown = wall + 0.5; // haut des contreforts, un peu au-dessus de la corniche
  const solids: Solid[] = [];

  // Nef et chevet : un seul mur continu, droit puis en demi-cercle à huit pans.
  const apse = halfDisk({ x: apseX, y: 0 }, w, 8, 0);
  const naveRing: LocalPoint[] = [{ x: naveX, y: -w }, ...apse, { x: naveX, y: w }];
  solids.push(prism('nef', naveRing, bottom, wall));
  solids.push(gableRoof('toit', { x: naveX, y: 0 }, { x: apseX, y: 0 }, w, wall, ridge));
  solids.push(pyramid('toit', apse, wall, { x: apseX, y: 0, z: ridge }));

  // Contreforts semi-cylindriques : deux rangées le long de la nef, puis autour du chevet.
  const firstButtress = x0 + d.westTowers.offset + d.westTowers.radius + 1.4;
  solids.push(...buttressRow('contreforts', { x: firstButtress, y: -w }, { x: apseX, y: -w }, d.buttressesPerSide, r, bottom, crown));
  solids.push(...buttressRow('contreforts', { x: apseX, y: w }, { x: firstButtress, y: w }, d.buttressesPerSide, r, bottom, crown));
  for (let k = 1; k < 8; k++) {
    const angle = -Math.PI / 2 + (k * Math.PI) / 8;
    const at = { x: apseX + w * Math.cos(angle), y: w * Math.sin(angle) };
    solids.push(buttress('contreforts', at, angle, r, bottom, crown));
  }

  // Grosses tours rondes aux angles ouest de la nef.
  for (const side of [-1, 1]) {
    const center = { x: x0 + d.westTowers.offset, y: side * d.westTowers.halfSpan };
    solids.push(roundTower('tours-ouest', center, d.westTowers.radius, 12, bottom, d.westTowers.top));
  }

  // Clocher-donjon : base carrée à tourelles d'angle, étage carré en retrait, trois octogones.
  const t = d.tower;
  const towerCenter = { x: x0 + t.westOffset + t.halfSide, y: 0 };
  solids.push(squareTower('clocher', towerCenter, t.halfSide, bottom, t.base));
  const inset = t.halfSide - t.turretInset;
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const center = { x: towerCenter.x + sx * inset, y: sy * inset };
    solids.push(roundTower('clocher', center, t.turretRadius, 12, bottom, t.baseTurrets));
  }
  solids.push(squareTower('clocher', towerCenter, t.upper.halfSide, t.base, t.upper.top));
  const upperInset = t.upper.halfSide - t.upper.turretRadius * 0.6;
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const center = { x: towerCenter.x + sx * upperInset, y: sy * upperInset };
    solids.push(roundTower('clocher', center, t.upper.turretRadius, 10, t.base, t.upper.turretTop));
  }
  let floor: number = t.upper.top;
  for (const stage of t.octagons) {
    solids.push(roundTower('clocher', towerCenter, stage.radius, 8, floor, stage.top));
    floor = stage.top;
  }

  // Baldaquin, porche du flanc sud (simplifié) : un volume, un toit à deux pans
  // perpendiculaire au mur, quatre pinacles à flèche.
  const b = d.baldaquin;
  const bx = x0 + b.center;
  const outer = -w - b.depth;
  solids.push(box('baldaquin', bx - b.halfLength, outer, bx + b.halfLength, -w + 0.1, bottom, b.eave));
  solids.push(gableRoof('baldaquin', { x: bx, y: outer }, { x: bx, y: -w + 0.1 }, b.halfLength, b.eave, b.ridge));
  for (const px of [bx - b.halfLength + b.pinnacle, bx + b.halfLength - b.pinnacle]) {
    for (const py of [outer + b.pinnacle, -w - b.pinnacle]) {
      solids.push(squareTower('baldaquin', { x: px, y: py }, b.pinnacle, bottom, b.pinnacleTop));
      solids.push(spire('baldaquin', { x: px, y: py }, b.pinnacle * Math.SQRT2, 4, b.pinnacleTop, b.spireTop));
    }
  }
  return solids;
}

/** Entrée du registre : la cathédrale Sainte-Cécile d'Albi. */
export const SAINTE_CECILE_ALBI: MonumentDefinition = {
  key: 'albi-sainte-cecile',
  name: "Cathédrale Sainte-Cécile d'Albi",
  identify: {
    ids: [SAINTE_CECILE_ID],
    // Repli si l'identifiant change : 43°55′43″ N, 2°08′34″ E (Wikipédia), église de plus de 2 000 m².
    near: { lon: 2.142778, lat: 43.928611, radius: 80 },
    natures: ['Eglise'],
    minArea: 2000,
  },
  axisBearing: 90, // chevet à l'est
  absorbIds: [SAINTE_CECILE_BALDAQUIN_ID],
  category: 'monument',
  build: buildSainteCecile,
};
