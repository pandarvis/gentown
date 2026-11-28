/**
 * `exportFrame` : le cadrage validé, entrée de l'export SVG. Objet autonome et
 * sérialisable en JSON (aucune instance three.js) : caméra, projection, format physique,
 * zone. Contrat détaillé dans `README.md` (même dossier).
 *
 * Logique pure, testée sans WebGL.
 */
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { bboxCenter } from '../../geo/localFrame';
import type { ScenePoint } from '../../geo/sceneAxes';
import type { GeoBBox, LonLat } from '../../geo/types';
import type { BuildingDetail } from '../buildings/detail';
import type { SceneExtent } from '../city/stats';
import type { NavigationMode } from '../navigation/settings';
import { formatAspect, isFormatId, type FrameFormat, type FormatOrientation } from './formats';
import {
  exportCamera,
  frameRect,
  isProjection,
  metersPerCm,
  scaleLabel,
  scaleRatio,
  type ExportCamera,
  type FrameMargins,
  type Projection,
  type ScreenRect,
  type ViewSnapshot,
  type Viewport,
} from './projection';

/** Version du contrat : à augmenter à chaque changement incompatible. */
export const EXPORT_FRAME_VERSION = 1;

/** Rappel des axes, recopié dans chaque `exportFrame`. */
export const EXPORT_FRAME_AXES = 'scène three.js, en mètres : x = est, y = haut (altitude NGF), z = sud' as const;

/** Le cadrage validé : tout ce qu'il faut pour exporter exactement la vue cadrée. */
export interface ExportFrame {
  readonly version: typeof EXPORT_FRAME_VERSION;
  /** Date de validation (ISO 8601, UTC). */
  readonly createdAt: string;
  readonly axes: typeof EXPORT_FRAME_AXES;
  /** La zone modélisée : emprise WGS84, origine du repère local, boîte de la ville dans la scène. */
  readonly zone: {
    readonly bbox: GeoBBox;
    /** Origine de la scène (x = 0, z = 0) : centre de l'emprise, WGS84. */
    readonly origin: LonLat;
    /** Boîte englobante de la ville dans la scène (m), `null` si inconnue. */
    readonly extent: SceneExtent | null;
  };
  /** Format de la pièce : dimensions physiques (mm), déjà orientées. */
  readonly format: FrameFormat;
  /** Rapport largeur / hauteur du cadre = `format.widthMm / format.heightMm`. */
  readonly aspect: number;
  /** Caméra de l'export : position, cible, haut, projection, champ ou demi-largeur, near/far. */
  readonly camera: ExportCamera;
  /** Comment la vue a été obtenue. */
  readonly view: {
    readonly mode: NavigationMode;
    /** Distance de la caméra au point visé au centre du cadre (m). */
    readonly referenceDistance: number;
  };
  /** Échelle au centre du cadre (exacte en orthographique, approchée en perspective). */
  readonly scale: {
    /** Mètres de la ville par centimètre de la pièce. */
    readonly metersPerCm: number;
    /** Dénominateur arrondi de l'échelle (2500 pour 1:2 500). */
    readonly ratio: number;
    /** « 1 cm ≈ 25 m ». */
    readonly label: string;
  };
  /** Pour information : la vue et le cadre à l'écran au moment de la validation (pixels CSS). */
  readonly screen: {
    readonly viewport: Viewport;
    readonly frame: ScreenRect;
  };
  /**
   * Niveau de détail des bâtiments choisi à la validation (`simple` ou `detaille`).
   * Champ facultatif de la version 1 (absent des cadrages validés avant lui) : l'export
   * prend alors le niveau de la ville affichée. En `detaille`, tous les bâtiments vus dans
   * le cadre sont exportés au niveau Détaillé complet, quelle que soit leur distance
   * (`buildExportCity`, `src/scene/city/exportCity.ts`).
   */
  readonly detail?: BuildingDetail;
}

export interface ExportFrameInput {
  readonly view: ViewSnapshot;
  readonly projection: Projection;
  readonly format: FrameFormat;
  readonly viewport: Viewport;
  readonly margins: FrameMargins;
  readonly zone: GeoBBox;
  readonly extent: SceneExtent | null;
  readonly now: Date;
  /** Niveau de détail des bâtiments choisi (`appState.buildingDetail`) ; absent : champ omis. */
  readonly detail?: BuildingDetail;
}

/** Arrondi (le JSON perd le signe de −0 : on le ramène à 0 pour une relecture à l'identique). */
const round = (value: number, decimals = 4): number => Number(value.toFixed(decimals)) + 0;
const roundPoint = (p: ScenePoint, decimals = 4): ScenePoint => ({ x: round(p.x, decimals), y: round(p.y, decimals), z: round(p.z, decimals) });

/** Construit le cadrage validé à partir de la vue, de la projection et du format. */
export function buildExportFrame(input: ExportFrameInput): ExportFrame {
  const aspect = formatAspect(input.format);
  const frame = frameRect(input.viewport, aspect, input.margins);
  const fraction = frame.height / Math.max(1, input.viewport.height);
  const raw = exportCamera(input.view, input.projection, fraction, aspect);
  const camera: ExportCamera = {
    ...raw,
    position: roundPoint(raw.position),
    target: roundPoint(raw.target),
    direction: roundPoint(raw.direction, 8),
    up: roundPoint(raw.up, 8),
    fovDeg: raw.fovDeg === null ? null : round(raw.fovDeg, 6),
    halfWidth: raw.halfWidth === null ? null : round(raw.halfWidth),
    halfHeight: raw.halfHeight === null ? null : round(raw.halfHeight),
    near: round(raw.near),
    far: round(raw.far),
  };
  const perCm = metersPerCm(raw, input.view.referenceDistance, input.format.heightMm);
  return {
    version: EXPORT_FRAME_VERSION,
    createdAt: input.now.toISOString(),
    axes: EXPORT_FRAME_AXES,
    zone: {
      bbox: { ...input.zone },
      origin: bboxCenter(input.zone),
      extent: input.extent ? { min: { ...input.extent.min }, max: { ...input.extent.max } } : null,
    },
    format: { ...input.format },
    aspect,
    camera,
    view: { mode: input.view.mode, referenceDistance: round(input.view.referenceDistance) },
    scale: { metersPerCm: round(perCm), ratio: scaleRatio(perCm), label: scaleLabel(perCm) },
    screen: {
      viewport: { width: input.viewport.width, height: input.viewport.height },
      frame: { left: round(frame.left, 1), top: round(frame.top, 1), width: round(frame.width, 1), height: round(frame.height, 1) },
    },
    ...(input.detail ? { detail: input.detail } : {}),
  };
}

/** Texte JSON du cadrage (indenté, lisible). */
export function serializeExportFrame(frame: ExportFrame): string {
  return JSON.stringify(frame, null, 2);
}

/** Erreur de relecture d'un cadrage. */
export class ExportFrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportFrameError';
  }
}

function fail(message: string): never {
  throw new ExportFrameError(`Cadrage invalide : ${message}`);
}

function obj(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${name} manquant`);
  return value as Record<string, unknown>;
}

function num(value: unknown, name: string, check: (n: number) => boolean = () => true): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || !check(value)) fail(`${name} doit être un nombre valide`);
  return value;
}

function point(value: unknown, name: string): ScenePoint {
  const p = obj(value, name);
  return { x: num(p.x, `${name}.x`), y: num(p.y, `${name}.y`), z: num(p.z, `${name}.z`) };
}

function unit(value: unknown, name: string): ScenePoint {
  const p = point(value, name);
  if (Math.abs(Math.hypot(p.x, p.y, p.z) - 1) > 1e-3) fail(`${name} doit être un vecteur unitaire`);
  return p;
}

const positive = (n: number): boolean => n > 0;
const ORIENTATIONS: readonly FormatOrientation[] = ['paysage', 'portrait', 'carre'];

/**
 * Relit un cadrage (texte JSON ou objet déjà lu) et vérifie le contrat : version, nombres
 * finis, vecteurs unitaires et perpendiculaires, champ ou demi-largeur selon la
 * projection, `near < far`, rapport cohérent avec le format. Lève `ExportFrameError`.
 */
export function parseExportFrame(input: string | unknown): ExportFrame {
  let value: unknown = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch {
      fail('texte JSON illisible');
    }
  }
  const root = obj(value, 'cadrage');
  if (root.version !== EXPORT_FRAME_VERSION) fail(`version ${String(root.version)} inconnue (attendue : ${EXPORT_FRAME_VERSION})`);
  if (typeof root.createdAt !== 'string' || Number.isNaN(Date.parse(root.createdAt))) fail('createdAt doit être une date ISO');

  const zone = obj(root.zone, 'zone');
  const bbox = obj(zone.bbox, 'zone.bbox');
  const geo: GeoBBox = {
    west: num(bbox.west, 'zone.bbox.west'),
    south: num(bbox.south, 'zone.bbox.south'),
    east: num(bbox.east, 'zone.bbox.east'),
    north: num(bbox.north, 'zone.bbox.north'),
  };
  if (!(geo.west < geo.east) || !(geo.south < geo.north)) fail('zone.bbox doit avoir west < east et south < north');
  const origin = obj(zone.origin, 'zone.origin');
  const extent =
    zone.extent === null || zone.extent === undefined
      ? null
      : (() => {
          const e = obj(zone.extent, 'zone.extent');
          return { min: point(e.min, 'zone.extent.min'), max: point(e.max, 'zone.extent.max') };
        })();

  const format = obj(root.format, 'format');
  if (!isFormatId(format.id)) fail('format.id inconnu');
  if (typeof format.label !== 'string') fail('format.label manquant');
  if (!ORIENTATIONS.includes(format.orientation as FormatOrientation)) fail('format.orientation inconnue');
  const frameFormat: FrameFormat = {
    id: format.id,
    label: format.label,
    widthMm: num(format.widthMm, 'format.widthMm', positive),
    heightMm: num(format.heightMm, 'format.heightMm', positive),
    orientation: format.orientation as FormatOrientation,
  };
  const aspect = num(root.aspect, 'aspect', positive);
  if (Math.abs(aspect - formatAspect(frameFormat)) > 1e-6 * aspect) fail('aspect ne correspond pas au format');

  const c = obj(root.camera, 'camera');
  if (!isProjection(c.projection)) fail('camera.projection doit être « perspective » ou « orthographique »');
  const direction = unit(c.direction, 'camera.direction');
  const up = unit(c.up, 'camera.up');
  if (Math.abs(direction.x * up.x + direction.y * up.y + direction.z * up.z) > 1e-3) fail('camera.up doit être perpendiculaire à camera.direction');
  const ortho = c.projection === 'orthographique';
  const near = num(c.near, 'camera.near', positive);
  const far = num(c.far, 'camera.far', (n) => n > near);
  const camera: ExportCamera = {
    projection: c.projection,
    position: point(c.position, 'camera.position'),
    target: point(c.target, 'camera.target'),
    direction,
    up,
    fovDeg: ortho ? null : num(c.fovDeg, 'camera.fovDeg', (n) => n > 0 && n < 180),
    halfWidth: ortho ? num(c.halfWidth, 'camera.halfWidth', positive) : null,
    halfHeight: ortho ? num(c.halfHeight, 'camera.halfHeight', positive) : null,
    near,
    far,
  };

  const view = obj(root.view, 'view');
  if (view.mode !== 'ciel' && view.mode !== 'pieton') fail('view.mode doit être « ciel » ou « pieton »');
  const scale = obj(root.scale, 'scale');
  const screen = obj(root.screen, 'screen');
  const viewport = obj(screen.viewport, 'screen.viewport');
  const rect = obj(screen.frame, 'screen.frame');
  // Champ facultatif (ajouté en version 1 sans la changer) : absent des anciens cadrages.
  if (root.detail !== undefined && root.detail !== 'simple' && root.detail !== 'detaille') fail('detail doit être « simple » ou « detaille »');
  const detail = root.detail as BuildingDetail | undefined;

  return {
    version: EXPORT_FRAME_VERSION,
    createdAt: root.createdAt,
    axes: EXPORT_FRAME_AXES,
    zone: { bbox: geo, origin: { lon: num(origin.lon, 'zone.origin.lon'), lat: num(origin.lat, 'zone.origin.lat') }, extent },
    format: frameFormat,
    aspect,
    camera,
    view: { mode: view.mode, referenceDistance: num(view.referenceDistance, 'view.referenceDistance', positive) },
    scale: {
      metersPerCm: num(scale.metersPerCm, 'scale.metersPerCm', positive),
      ratio: num(scale.ratio, 'scale.ratio'),
      label: typeof scale.label === 'string' ? scale.label : '',
    },
    screen: {
      viewport: { width: num(viewport.width, 'screen.viewport.width'), height: num(viewport.height, 'screen.viewport.height') },
      frame: {
        left: num(rect.left, 'screen.frame.left'),
        top: num(rect.top, 'screen.frame.top'),
        width: num(rect.width, 'screen.frame.width'),
        height: num(rect.height, 'screen.frame.height'),
      },
    },
    ...(detail ? { detail } : {}),
  };
}

/**
 * Caméra three.js qui voit exactement le cadre : `PerspectiveCamera` (champ vertical
 * `fovDeg`) ou `OrthographicCamera` (±`halfWidth`, ±`halfHeight`), au rapport `aspect`,
 * placée en `position`, regard vers `target`, haut `up`. C'est la recette de l'export SVG.
 */
export function cameraFromExportFrame(frame: ExportFrame): PerspectiveCamera | OrthographicCamera {
  const c = frame.camera;
  const camera =
    c.projection === 'orthographique'
      ? new OrthographicCamera(-c.halfWidth!, c.halfWidth!, c.halfHeight!, -c.halfHeight!, c.near, c.far)
      : new PerspectiveCamera(c.fovDeg!, frame.aspect, c.near, c.far);
  camera.position.set(c.position.x, c.position.y, c.position.z);
  camera.up.set(c.up.x, c.up.y, c.up.z);
  camera.lookAt(new Vector3(c.target.x, c.target.y, c.target.z));
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}
