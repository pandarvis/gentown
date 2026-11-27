/**
 * Données OpenStreetMap d'une zone : requête Overpass → objets normalisés en mètres.
 *
 * `loadOsmData` fait tout (la requête, découpée si besoin, puis la lecture) ; `buildOsmData` ne fait que la
 * lecture d'une réponse déjà reçue : pure, testée sur des réponses enregistrées.
 */
import type { GeoBBox, LocalBBox, LocalPoint } from '../../geo/types';
import { createLocalFrame, localBounds, type LocalFrame } from '../../geo/localFrame';
import { clipPolygon, clipPolyline, dedupe } from './geometry';
import { assembleRings, nestingDepths, orientByNesting, type MemberWay } from './multipolygon';
import { OsmError } from './overpass';
import { fetchOverpassZone, type OverpassZoneOptions } from './split';
import { parseWidth, readRoadTags, readWaterwayLine, vegetationAreaType, waterAreaType } from './tags';
import type {
  OsmData,
  OsmRoad,
  OsmTags,
  OsmVegetation,
  OsmWater,
} from './types';

export interface LoadOsmOptions extends OverpassZoneOptions {
  /** Repère local à utiliser ; créé depuis la zone si absent. */
  frame?: LocalFrame;
}

/**
 * Charge les routes, l'eau et la végétation d'une zone depuis OpenStreetMap.
 * Une requête Overpass ; une grande zone trop lourde est découpée en parties, fusionnées
 * avant la lecture (voir `split.ts`). Lève une `OsmError` (message en français) en cas d'échec.
 */
export async function loadOsmData(bbox: GeoBBox, options: LoadOsmOptions = {}): Promise<OsmData> {
  const { frame: givenFrame, ...overpass } = options;
  const frame = givenFrame ?? createLocalFrame(bbox);
  const response = await fetchOverpassZone(bbox, overpass);
  return buildOsmData(response, frame);
}

export interface BuildOsmOptions {
  /** Rectangle de découpe (m) ; par défaut l'emprise de la zone, `localBounds(frame)`. */
  clip?: LocalBBox;
}

// --- Lecture de la réponse brute -----------------------------------------------------

interface RawNode {
  readonly id: number;
  readonly lat: number;
  readonly lon: number;
  readonly tags?: OsmTags;
}
interface RawWay {
  readonly id: number;
  readonly nodes: readonly number[];
  readonly tags?: OsmTags;
}
interface RawRelation {
  readonly id: number;
  readonly members: readonly { readonly type: string; readonly ref: number; readonly role: string }[];
  readonly tags?: OsmTags;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readTags(value: unknown): OsmTags | undefined {
  if (!isRecord(value)) return undefined;
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string') tags[k] = v;
  }
  return tags;
}

function invalid(detail: string): OsmError {
  return new OsmError('reponse-invalide', undefined, { cause: new Error(detail) });
}

/** Indexe les éléments de la réponse. Lève une `OsmError` si sa forme est inattendue. */
function readElements(response: unknown): {
  nodes: Map<number, RawNode>;
  ways: Map<number, RawWay>;
  relations: RawRelation[];
} {
  if (!isRecord(response) || !Array.isArray(response.elements)) {
    throw invalid('Réponse Overpass sans « elements ».');
  }
  const nodes = new Map<number, RawNode>();
  const ways = new Map<number, RawWay>();
  const relations: RawRelation[] = [];
  for (const element of response.elements as unknown[]) {
    if (!isRecord(element) || typeof element.id !== 'number') {
      throw invalid('Élément Overpass sans identifiant.');
    }
    const { id } = element;
    const tags = readTags(element.tags);
    switch (element.type) {
      case 'node': {
        if (typeof element.lat !== 'number' || typeof element.lon !== 'number') {
          throw invalid(`Nœud ${id} sans coordonnées.`);
        }
        // Un nœud peut apparaître deux fois (avec étiquettes, puis via `>`) : on garde les étiquettes.
        const known = nodes.get(id);
        nodes.set(id, { id, lat: element.lat, lon: element.lon, tags: tags ?? known?.tags });
        break;
      }
      case 'way': {
        if (!Array.isArray(element.nodes) || !element.nodes.every((n) => typeof n === 'number')) {
          throw invalid(`Chemin ${id} sans liste de nœuds.`);
        }
        const known = ways.get(id);
        ways.set(id, { id, nodes: element.nodes as number[], tags: tags ?? known?.tags });
        break;
      }
      case 'relation': {
        if (!Array.isArray(element.members)) {
          throw invalid(`Relation ${id} sans membres.`);
        }
        const members = (element.members as unknown[]).filter(isRecord).map((m) => ({
          type: String(m.type),
          ref: Number(m.ref),
          role: typeof m.role === 'string' ? m.role : '',
        }));
        relations.push(tags === undefined ? { id, members } : { id, members, tags });
        break;
      }
      default:
        break; // « area », « count »… : pas demandés, ignorés.
    }
  }
  return { nodes, ways, relations };
}

// --- Construction des objets ---------------------------------------------------------

/**
 * Lit une réponse Overpass (`[out:json]`, `out body; >; out skel qt;`) et en tire les
 * routes, l'eau et la végétation, projetées dans le repère local et découpées à la zone.
 * Lève une `OsmError` de type `reponse-invalide` si la réponse est mal formée.
 */
export function buildOsmData(response: unknown, frame: LocalFrame, options: BuildOsmOptions = {}): OsmData {
  const clip = options.clip ?? localBounds(frame);
  const { nodes, ways, relations } = readElements(response);
  const roads: OsmRoad[] = [];
  const water: OsmWater[] = [];
  const vegetation: OsmVegetation[] = [];
  const warnings: string[] = [];

  // Chaque nœud n'est projeté qu'une fois, même partagé par plusieurs chemins.
  const projected = new Map<number, LocalPoint>();
  const project = (id: number): LocalPoint | undefined => {
    let p = projected.get(id);
    if (p === undefined) {
      const node = nodes.get(id);
      if (node === undefined) return undefined;
      p = frame.fromLonLat(node);
      projected.set(id, p);
    }
    return p;
  };
  const wayPoints = (way: { readonly id: number; readonly nodes: readonly number[] }): LocalPoint[] | undefined => {
    const points: LocalPoint[] = [];
    for (const id of way.nodes) {
      const p = project(id);
      if (p === undefined) {
        warnings.push(`Objet OSM ${way.id} incomplet (nœud ${id} absent de la réponse) : ignoré.`);
        return undefined;
      }
      points.push(p);
    }
    return points;
  };

  const addArea = (osmId: string, tags: OsmTags, rings: LocalPoint[][]): void => {
    const waterType = waterAreaType(tags);
    const vegetationType = waterType === undefined ? vegetationAreaType(tags) : undefined;
    if (waterType === undefined && vegetationType === undefined) return;
    const polygons = clipPolygon(orientByNesting(rings), clip);
    const base = withName({ osmId, tags }, tags);
    for (const polygon of polygons) {
      if (waterType !== undefined) {
        water.push({ ...base, category: 'eau', shape: 'surface', type: waterType, polygon });
      } else {
        vegetation.push({ ...base, category: 'vegetation', shape: 'surface', type: vegetationType!, polygon });
      }
    }
  };

  // Nœuds : arbres isolés.
  for (const node of nodes.values()) {
    if (node.tags?.natural !== 'tree') continue;
    const position = project(node.id)!;
    if (!inRect(position, clip)) continue;
    const height = parseWidth(node.tags.height);
    vegetation.push({
      ...withName({ osmId: `node/${node.id}`, tags: node.tags }, node.tags),
      category: 'vegetation',
      shape: 'point',
      type: 'tree',
      position,
      ...(height === undefined ? {} : { height }),
    });
  }

  // Chemins : lignes (routes, cours d'eau) et surfaces fermées.
  for (const way of ways.values()) {
    const tags = way.tags;
    if (tags === undefined) continue;
    const osmId = `way/${way.id}`;
    const road = readRoadTags(tags);
    const waterway = readWaterwayLine(tags);
    const closed = way.nodes.length >= 4 && way.nodes[0] === way.nodes[way.nodes.length - 1];
    const isArea = closed && (waterAreaType(tags) !== undefined || vegetationAreaType(tags) !== undefined);
    if (road === null && waterway === null && !isArea) continue;

    const points = wayPoints(way);
    if (points === undefined) continue;
    const base = withName({ osmId, tags }, tags);

    if (road !== null) {
      for (const line of clipPolyline(points, clip)) {
        roads.push({ ...base, category: 'route', shape: 'ligne', ...road, line });
      }
    }
    if (waterway !== null && !isArea) {
      for (const line of clipPolyline(points, clip)) {
        water.push({ ...base, category: 'eau', shape: 'ligne', ...waterway, line });
      }
    }
    if (isArea) {
      addArea(osmId, tags, [dedupe(points, true)]);
    }
  }

  // Relations multipolygones : anneaux recousus à partir de leurs chemins.
  for (const relation of relations) {
    const tags = relation.tags;
    if (tags?.type !== 'multipolygon') continue;
    if (waterAreaType(tags) === undefined && vegetationAreaType(tags) === undefined) continue;
    const members: MemberWay[] = [];
    const roles = new Map<number, string>();
    let missing = 0;
    for (const member of relation.members) {
      if (member.type !== 'way') continue;
      const way = ways.get(member.ref);
      if (way === undefined) {
        missing++;
        continue;
      }
      members.push(way);
      roles.set(way.id, member.role);
    }
    const { rings, ringWays, unclosedWays } = assembleRings(members);
    const label = tags.name === undefined ? `relation ${relation.id}` : `relation ${relation.id} (« ${tags.name} »)`;
    if (missing > 0) {
      warnings.push(`Multipolygone OSM ${label} : ${missing} chemin(s) absent(s) de la réponse.`);
    }
    if (unclosedWays.length > 0) {
      warnings.push(
        `Multipolygone OSM ${label} : anneau non fermé (chemins ${unclosedWays.join(', ')}) ignoré.`,
      );
    }
    const localRings: LocalPoint[][] = [];
    const innerOnly: boolean[] = [];
    rings.forEach((ring, i) => {
      const points = wayPoints({ id: relation.id, nodes: ring });
      if (points === undefined) return;
      localRings.push(dedupe(points, true));
      innerOnly.push(ringWays[i]!.every((id) => roles.get(id) === 'inner'));
    });
    // Un trou (rôle « inner ») qui n'est dans aucun extérieur vient d'un extérieur
    // manquant ou non fermé : le garder ferait d'un îlot une surface d'eau.
    const depths = nestingDepths(localRings);
    const kept = localRings.filter((_, i) => !(innerOnly[i] && depths[i] === 0));
    if (kept.length < localRings.length) {
      warnings.push(`Multipolygone OSM ${label} : trou sans anneau extérieur ignoré.`);
    }
    if (kept.length > 0) {
      addArea(`relation/${relation.id}`, tags, kept);
    }
  }

  return { roads, water, vegetation, clip, warnings };
}

function withName<T extends object>(base: T, tags: OsmTags): T & { name?: string } {
  return tags.name === undefined ? base : { ...base, name: tags.name };
}

function inRect(p: LocalPoint, r: LocalBBox): boolean {
  return p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY;
}
