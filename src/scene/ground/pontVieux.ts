/**
 * Le Pont-Vieux d'Albi : identification dans OSM et modèle paramétrique.
 *
 * Pont médiéval sur le Tarn (vers 1035–1042, refait au XIIIe siècle, revêtu de brique et
 * élargi au XIXe), classé monument historique. Sources des dimensions : voir
 * `README.md` (§ Pont-Vieux d'Albi). Ce qui n'est pas publié est une **estimation**,
 * signalée comme telle ci-dessous.
 */
import type { OsmRoad } from '../../data/osm/types';
import type { LocalPoint, LonLat } from '../../geo/types';
import type { BridgeChain, BridgeDesign } from './bridges';
import type { ArchShape } from './solids';

/** Ce qu'il faut pour situer un point local sur la Terre (un `LocalFrame` convient). */
export interface GeoLocator {
  toLonLat(p: LocalPoint): LonLat;
}

/** Identifiants publics du Pont-Vieux d'Albi. */
export const PONT_VIEUX_ALBI = {
  label: 'Pont-Vieux',
  /** Wikidata « Vieux pont d'Albi ». */
  wikidata: 'Q3396772',
  /** Base Mérimée (monuments historiques). */
  refMhs: 'PA00095481',
  /** Article Wikipédia (étiquette OSM `wikipedia`). */
  wikipedia: 'fr:Pont Vieux (Albi)',
  /** Milieu du chemin OSM 34007318 (novembre 2026). */
  position: { lon: 2.14456, lat: 43.93121 } as LonLat,
  /** Rayon de reconnaissance par le nom et la position (m). */
  radius: 150,
} as const;

/** « Pont Vieux », « Pont-Vieux », « le pont vieux », « Vieux pont d'Albi »… */
const NAME = /^(le\s+)?(pont[\s-]+vieux|vieux[\s-]+pont)(\s+d['’]\s*albi)?$/i;

/** Distance au sol entre deux points WGS84 (m), approximation locale. */
function distanceM(a: LonLat, b: LonLat): number {
  const R = 6_371_000;
  const toRad = Math.PI / 180;
  const dx = (b.lon - a.lon) * toRad * Math.cos(((a.lat + b.lat) / 2) * toRad) * R;
  const dy = (b.lat - a.lat) * toRad * R;
  return Math.hypot(dx, dy);
}

/**
 * Vrai si le chemin OSM est (un morceau du) Pont-Vieux d'Albi.
 *
 * Dans l'ordre, sur un chemin `bridge=*` :
 * 1. `wikidata`, s'il est présent, décide seul (Q3396772) ;
 * 2. sinon `ref:mhs` (PA00095481) ;
 * 3. sinon `wikipedia` (« fr:Pont Vieux (Albi) ») ;
 * 4. sinon le nom (« Pont Vieux »…) **et** la position, à moins de 150 m du pont réel :
 *    il y a des « Pont Vieux » ailleurs (Montauban, sur le Tarn aussi ; Carcassonne…).
 *    Sans `locator`, pas de reconnaissance par la position.
 */
export function isPontVieux(road: OsmRoad, locator?: GeoLocator): boolean {
  if (!road.bridge) return false;
  const tags = road.tags;
  if (tags.wikidata !== undefined) return tags.wikidata.trim() === PONT_VIEUX_ALBI.wikidata;
  if (tags['ref:mhs'] !== undefined) return tags['ref:mhs'].trim() === PONT_VIEUX_ALBI.refMhs;
  if (tags.wikipedia !== undefined) {
    return tags.wikipedia.replace(/[-_]/g, ' ').trim().toLowerCase() === PONT_VIEUX_ALBI.wikipedia.toLowerCase();
  }
  const name = road.name ?? tags.name;
  if (name === undefined || !NAME.test(name.trim()) || !locator || road.line.length === 0) return false;
  const mid = road.line[Math.floor(road.line.length / 2)]!;
  const ends = [road.line[0]!, mid, road.line[road.line.length - 1]!];
  return ends.some((p) => distanceM(locator.toLonLat(p), PONT_VIEUX_ALBI.position) <= PONT_VIEUX_ALBI.radius);
}

/**
 * Dimensions du modèle. Publiées (voir `README.md`) : 8 arches, 7 brisées (« ogivales »)
 * et 1 en plein cintre en tête de pont ; piles à éperon (avant-bec) ; ~150 m.
 * Estimées (non publiées) : épaisseur des piles, largeur, saillie des avant-becs,
 * acuité des arches. La hauteur au-dessus de l'eau n'est pas un paramètre : elle vient
 * du relief (tablier à l'altitude des rues aux deux bouts, arches sous le tablier).
 */
export const PONT_VIEUX_DIMENSIONS = {
  /** Nombre d'arches (Mérimée PA00095481). */
  arches: 8,
  /** Épaisseur des piles le long du pont (m), estimation (≈ 30 % de l'ouverture). */
  pierThickness: 4.5,
  /** Largeur du tablier entre parements (m), estimation : une voie, deux trottoirs. */
  deckWidth: 7.5,
  /** Saillie des piles sur les parements (m de chaque côté), estimation. */
  pierProjection: 0.5,
  /** Saillie des avant-becs triangulaires (m), estimation. */
  cutwaterLength: 3,
  /** Hauteur des avant-becs : fraction de la flèche des arches voisines. */
  cutwaterRise: 0.6,
  /** Flèche des arches brisées, en demi-ouvertures : arc brisé peu aigu (estimation). */
  pointedRise: 1.15,
  /** Épaisseur du tablier et de la maçonnerie au-dessus des clés (m). */
  deckThickness: 1,
  crownThickness: 1.2,
  /** Parapets (m). */
  parapetHeight: 1,
  parapetThickness: 0.45,
} as const;

/**
 * Formes des arches dans l'ordre de la chaîne : la tête en plein cintre est placée au
 * bout **nord** (rive droite, la Madeleine). La notice Mérimée la dit « située à la tête
 * du pont » sans dire laquelle : ce choix n'est pas vérifié.
 */
export function pontVieuxArchShapes(chain: Pick<BridgeChain, 'line'>, count: number = PONT_VIEUX_DIMENSIONS.arches): ArchShape[] {
  const shapes: ArchShape[] = Array.from({ length: count }, () => 'brise');
  const northAtEnd = chain.line[chain.line.length - 1]!.y >= chain.line[0]!.y;
  shapes[northAtEnd ? count - 1 : 0] = 'plein-cintre';
  return shapes;
}

/** Modèle paramétrique du Pont-Vieux, posé sur la chaîne OSM réelle. */
export function pontVieuxDesign(chain: BridgeChain): BridgeDesign {
  const d = PONT_VIEUX_DIMENSIONS;
  return {
    structure: 'arches',
    spans: d.arches,
    pierThickness: d.pierThickness,
    pierWidth: d.deckWidth + 2 * d.pierProjection,
    deckWidth: d.deckWidth,
    deckThickness: d.deckThickness,
    archShapes: pontVieuxArchShapes(chain, d.arches),
    pointedRise: d.pointedRise,
    archSegments: 8,
    crownThickness: d.crownThickness,
    cutwater: { length: d.cutwaterLength, riseFraction: d.cutwaterRise },
    parapet: { height: d.parapetHeight, thickness: d.parapetThickness },
  };
}
