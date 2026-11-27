/**
 * Palais de la Berbie (Albi) : ancien palais épiscopal fortifié en brique, entre la
 * cathédrale et le Tarn, avec son donjon (tour Mage), ses ailes, ses remparts et les
 * terrasses de son jardin à la française. Modèle low poly paramétrique.
 *
 * Repère du modèle : origine au centre du rectangle orienté de l'emprise BD TOPO du
 * palais, `x` le long de son grand côté, vers le nord (cap ≈ 10°, vers le Tarn), `y` à
 * gauche (vers l'ouest), `z` hauteur au-dessus du sol du modèle.
 *
 * Le palais est à flanc de pente : la cour d'honneur est à 165 m, le jardin à 155 m, la
 * berge du Tarn au pied des remparts à 142 m. Les niveaux sont donc donnés en **altitudes
 * NGF** (LiDAR HD de l'IGN) et convertis par `modelLevels` à partir du sol du modèle.
 * Dimensions et sources : `BERBIE` ci-dessous et `src/scene/monuments/README.md`.
 */
import type { LocalPoint } from '../../../geo/types';
import { modelLevels } from '../levels';
import {
  box,
  ccw,
  gableRoof,
  hipRoof,
  prism,
  regularPolygon,
  roundTower,
  spire,
  wallAlong,
  type Solid,
} from '../lowpoly';
import type { MonumentBuildContext, MonumentDefinition } from '../types';

type Point = readonly [number, number];

const pt = ([x, y]: Point): LocalPoint => ({ x, y });

/**
 * Plan et niveaux. Plan (m, repère du modèle) : « BD TOPO » (emprises du palais, du donjon
 * et de la tour de la Rivière, édition servie le 27/11/2026) ou « OSM » (jardin, murs de
 * soutènement, enceinte du musée). Niveaux (altitudes NGF, m) : « LiDAR » (MNS/MNT du
 * LiDAR HD de l'IGN, médiane ou 90e centile sur la partie) ou « BD TOPO ». « estimé » :
 * faute de mesure.
 */
export const BERBIE = {
  /** Sol IGN du palais (BD TOPO, `altitude_minimale_sol`) : référence des niveaux sans relief. */
  groundReference: 156.5,
  /** Aile nord, entre la cour et le jardin (BD TOPO) ; toit en long pan (gouttière BD TOPO 183,4 m, faîtage LiDAR 188,5 m). */
  northWing: {
    ring: [[-4.5, -17], [10, -17], [10, 38], [7, 43], [2, 41], [-5.5, 38.5]] as const satisfies readonly Point[],
    roof: { from: [2.75, -17], to: [2.75, 38], halfWidth: 7.25 } as const,
    eave: 183.4,
    ridge: 188.5,
    /** Tourelles rondes du parement nord (BD TOPO) ; haut des murs LiDAR ≈ 182,5 m, toit conique estimé. */
    turrets: [
      { center: [10.5, 18.5], radius: 2.4 },
      { center: [8.5, 39.5], radius: 2.6 },
    ] as const,
    turretTop: 182.5,
    turretSpire: 186,
  },
  /**
   * Donjon, tour Mage (tours Saint-Michel et Sainte-Catherine) : emprise BD TOPO
   * (BATIMENT0000000339387171, 17 m × 26,5 m), « énorme donjon carré aux angles munis de
   * contreforts cylindriques » (Wikipédia) ; près de 50 m à l'origine, arasé sous Henri IV,
   * « toiture plate en tuile » : murs à 200,5 m, toit à 202,9 m (LiDAR ; BD TOPO 200,2 à 202 m).
   */
  donjon: { minX: -22, minY: 12, maxX: -5, maxY: 38.5, top: 200.5, roof: 202.9, turretRadius: 2.6, turretTop: 201.5 },
  /** Aile est, sur la cour (BD TOPO) ; gouttière 183,4 m, faîtage 187,6 m (LiDAR). */
  eastWing: { minX: -16, minY: -33, maxX: 12.5, maxY: -17.5, eave: 183.4, ridge: 187.6 },
  /** Pavillon sud de l'aile est, plus haut (LiDAR : 190 à 193,7 m). */
  pavilion: { minX: -29, minY: -33, maxX: -16, maxY: -17.5, eave: 188.5, ridge: 193.7 },
  /** Aile sud de la cour, étroite (BD TOPO) ; toit à 181,6 m (LiDAR), gouttière estimée. */
  southWing: { minX: -24, minY: -17.5, maxX: -19, maxY: 12, eave: 180, ridge: 182 },
  /** Courtine du sud-est vers le chevet de la cathédrale (BD TOPO), crête à 176 m (LiDAR). */
  curtain: {
    ring: [[-29, -30], [-35, -32], [-39, -24], [-52, -31], [-51, -42], [-50, -43], [-35, -34], [-29, -33]] as const satisfies readonly Point[],
    top: 176,
  },
  /** Aile en retour vers le Tarn, à l'est du jardin (BD TOPO), crête à 177,7 m (LiDAR). */
  northEastArm: {
    ring: [[12.5, -33.5], [34, -39], [39, -42], [44, -36], [48, -22], [46, -13], [42, -14], [36, -32], [33, -34], [12.5, -29]] as const satisfies readonly Point[],
    top: 177.7,
  },
  /** Tour ronde de l'angle nord-est, découronnée (BD TOPO ; haut LiDAR 170,1 m). */
  northEastTower: { center: [49, -12], radius: 3.6, top: 170.1 },
  /**
   * Tour de la Rivière, angle nord-ouest : seule tour à avoir « conservé sa taille
   * initiale », plan polygonal, « toit pointu, également en brique » (Wikipédia) ;
   * emprise BD TOPO BATIMENT0000000051926497 (≈ 5 m), gouttière 166,9 m (BD TOPO), pointe
   * 172,6 m (LiDAR).
   */
  riverTower: { center: [30.5, 81], radius: 2.7, eave: 166.9, top: 172.6 },
  /**
   * Remparts nord, sur le Tarn, devenus promenoir (Wikipédia, Mérimée IA81000219) : parement
   * extérieur sur l'enceinte du musée (OSM), 4 m d'épaisseur (estimé), chemin à 160 m et
   * parapet à 161,1 m (LiDAR : 159,9 à 161,9 m) ; la berge est à 142 m.
   */
  ramparts: {
    lines: [
      [[52, -8.5], [54, 6], [31.5, 79]],
      [[28.5, 80.5], [5, 74.5]],
    ] as const satisfies readonly (readonly Point[])[],
    thickness: 4,
    walk: 160,
    parapet: 161.1,
    parapetThickness: 0.6,
  },
  /**
   * Murs de soutènement du jardin (OSM) : à l'est, la terrasse haute (159,5 m, LiDAR) au-dessus
   * du parterre (155,3 m) ; à l'ouest, le terre-plein du donjon (167,5 m). Parapets compris.
   */
  terraces: [
    { from: [48, 0], to: [10, 8], thickness: 1.2, top: 160.3 },
    { from: [8, 40], to: [3, 64], thickness: 1.5, top: 168.3 },
  ] as const,
  /**
   * Tour ronde « éperon à bec » de l'ouest (barbacane arasée en belvédère, Wikipédia) : plan
   * OSM (mur de soutènement circulaire), plate-forme à 169,3 m (LiDAR), parapet d'1 m (estimé).
   */
  bastion: { center: [-4, 69], radius: 6.5, sides: 12, top: 169.3, parapet: 1, parapetThickness: 0.5 },
  /** Jardin à la française (OSM, 0,5 ha), parterre à 155,3 m (LiDAR) : surface `vegetation` du sol, pas un volume du modèle. */
  gardenLevel: 155.3,
} as const;

/** Identifiant BD TOPO du palais (nature « Château », 26,9 m, sol 156,5 m). */
export const BERBIE_ID = 'BATIMENT0000000339387172';

/** Identifiant BD TOPO du donjon, saisi à part : remplacé par le modèle. */
export const BERBIE_DONJON_ID = 'BATIMENT0000000339387171';

/** Identifiant BD TOPO de la tour de la Rivière (« Tour, donjon »), saisie à part : remplacée par le modèle. */
export const BERBIE_TOUR_RIVIERE_ID = 'BATIMENT0000000051926497';

/** Construit les volumes du palais (repère du modèle). */
export function buildBerbie(context: MonumentBuildContext): Solid[] {
  const d = BERBIE;
  const { bottom } = context;
  const level = modelLevels(context, d.groundReference);
  const top = (altitude: number, from = bottom): number => level.top(altitude, from);
  const solids: Solid[] = [];

  // Aile nord : murs et toit à deux pans, tourelles rondes côté jardin.
  const nw = d.northWing;
  const nwEave = top(nw.eave);
  solids.push(prism('aile-nord', nw.ring.map(pt), bottom, nwEave));
  solids.push(gableRoof('toits', pt(nw.roof.from), pt(nw.roof.to), nw.roof.halfWidth, nwEave, top(nw.ridge, nwEave)));
  for (const turret of nw.turrets) {
    const turretTop = top(nw.turretTop);
    solids.push(roundTower('tourelles', pt(turret.center), turret.radius, 10, bottom, turretTop));
    solids.push(spire('tourelles', pt(turret.center), turret.radius, 10, turretTop, top(nw.turretSpire, turretTop)));
  }

  // Donjon (tour Mage) : grand corps carré, contreforts cylindriques aux angles, toit plat en tuile.
  const dj = d.donjon;
  const djTop = top(dj.top);
  solids.push(box('donjon', dj.minX, dj.minY, dj.maxX, dj.maxY, bottom, djTop));
  solids.push(hipRoof('donjon', dj.minX, dj.minY, dj.maxX, dj.maxY, djTop, top(dj.roof, djTop)));
  for (const x of [dj.minX + 0.5, dj.maxX - 0.5]) {
    for (const y of [dj.minY + 0.5, dj.maxY - 0.5]) {
      solids.push(roundTower('donjon', { x, y }, dj.turretRadius, 10, bottom, top(dj.turretTop)));
    }
  }

  // Aile est (toit à deux pans) et son pavillon sud (toit en croupe), aile sud étroite.
  const ew = d.eastWing;
  const ewEave = top(ew.eave);
  const ewMidY = (ew.minY + ew.maxY) / 2;
  solids.push(box('aile-est', ew.minX, ew.minY, ew.maxX, ew.maxY, bottom, ewEave));
  solids.push(gableRoof('toits', { x: ew.minX, y: ewMidY }, { x: ew.maxX, y: ewMidY }, (ew.maxY - ew.minY) / 2, ewEave, top(ew.ridge, ewEave)));
  const pv = d.pavilion;
  const pvEave = top(pv.eave);
  solids.push(box('aile-est', pv.minX, pv.minY, pv.maxX, pv.maxY, bottom, pvEave));
  solids.push(hipRoof('toits', pv.minX, pv.minY, pv.maxX, pv.maxY, pvEave, top(pv.ridge, pvEave)));
  const sw = d.southWing;
  const swEave = top(sw.eave);
  const swMidX = (sw.minX + sw.maxX) / 2;
  solids.push(box('aile-sud', sw.minX, sw.minY, sw.maxX, sw.maxY, bottom, swEave));
  solids.push(gableRoof('toits', { x: swMidX, y: sw.minY }, { x: swMidX, y: sw.maxY }, (sw.maxX - sw.minX) / 2, swEave, top(sw.ridge, swEave)));

  // Courtine du sud-est, aile en retour vers le Tarn et tours d'angle.
  solids.push(prism('courtine', ccw(d.curtain.ring.map(pt)), bottom, top(d.curtain.top)));
  solids.push(prism('aile-nord-est', ccw(d.northEastArm.ring.map(pt)), bottom, top(d.northEastArm.top)));
  const ne = d.northEastTower;
  solids.push(roundTower('tours', pt(ne.center), ne.radius, 12, bottom, top(ne.top)));
  const rt = d.riverTower;
  const rtEave = top(rt.eave);
  solids.push(prism('tours', regularPolygon(pt(rt.center), rt.radius, 8, Math.PI / 8), bottom, rtEave));
  solids.push(spire('tours', pt(rt.center), rt.radius, 8, rtEave, top(rt.top, rtEave)));

  // Remparts nord sur le Tarn : mur épais jusqu'au promenoir, parapet côté rivière.
  const rp = d.ramparts;
  const walk = top(rp.walk);
  for (const line of rp.lines) {
    for (let i = 0; i + 1 < line.length; i++) {
      const a = pt(line[i]!);
      const b = pt(line[i + 1]!);
      solids.push(wallAlong('remparts', a, b, rp.thickness, bottom, walk));
      solids.push(wallAlong('remparts', a, b, rp.parapetThickness, walk, top(rp.parapet, walk)));
    }
  }

  // Terrasses du jardin : murs de soutènement entre les niveaux.
  for (const wall of d.terraces) {
    solids.push(wallAlong('terrasses', pt(wall.from), pt(wall.to), wall.thickness, bottom, top(wall.top)));
  }

  // Éperon de l'ouest, arasé en belvédère : plate-forme ronde et parapet.
  const bs = d.bastion;
  const ring = regularPolygon(pt(bs.center), bs.radius, bs.sides, Math.PI / bs.sides);
  const platform = top(bs.top);
  solids.push(prism('terrasses', ring, bottom, platform));
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    solids.push(wallAlong('terrasses', a, b, bs.parapetThickness, platform, top(bs.top + bs.parapet, platform)));
  }
  return solids;
}

/** Entrée du registre : le palais de la Berbie. */
export const BERBIE_ALBI: MonumentDefinition = {
  key: 'albi-berbie',
  name: 'Palais de la Berbie',
  identify: {
    ids: [BERBIE_ID],
    // Repli si l'identifiant change : 43,9292° N, 2,14306° E (Wikidata Q3361047), château de plus de 1 500 m².
    near: { lon: 2.14306, lat: 43.9292, radius: 60 },
    natures: ['Château'],
    minArea: 1500,
  },
  axisBearing: 0, // grand côté vers le nord, le Tarn
  absorbIds: [BERBIE_DONJON_ID, BERBIE_TOUR_RIVIERE_ID],
  category: 'monument',
  build: buildBerbie,
};
