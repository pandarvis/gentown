/**
 * Cadre à l'écran, projection perspective ou orthographique à vue équivalente, caméra de
 * l'export et échelle. Logique pure (simples objets `{ x, y, z }`), testée sans WebGL.
 *
 * Axes de la scène : `x` est, `y` haut, `z` sud, en mètres (`src/geo/sceneAxes.ts`).
 */
import type { ScenePoint } from '../../geo/sceneAxes';
import type { NavigationMode } from '../navigation/settings';
import { frenchNumber } from './formats';

/** Les deux projections de l'export. */
export type Projection = 'perspective' | 'orthographique';

export const PROJECTIONS: readonly Projection[] = ['perspective', 'orthographique'];

export function isProjection(value: unknown): value is Projection {
  return value === 'perspective' || value === 'orthographique';
}

/**
 * Instantané de la caméra de navigation (toujours perspective : c'est elle que la vue du
 * ciel et la vue piéton déplacent). La vue orthographique en est déduite.
 */
export interface ViewSnapshot {
  readonly mode: NavigationMode;
  /** Position de la caméra (scène, m). */
  readonly position: ScenePoint;
  /** Direction du regard (vecteur unitaire). */
  readonly direction: ScenePoint;
  /** Haut de l'image (vecteur unitaire, perpendiculaire au regard). */
  readonly up: ScenePoint;
  /**
   * Distance du sujet au centre de l'écran (m) : la cible en vue du ciel, le point visé
   * (ou une distance par défaut) en vue piéton. La vue orthographique a la même taille que
   * la vue perspective à cette distance.
   */
  readonly referenceDistance: number;
  /** Champ vertical de la caméra perspective (degrés). */
  readonly fovDeg: number;
  /** Rapport largeur / hauteur de la vue (fenêtre). */
  readonly aspect: number;
  readonly near: number;
  readonly far: number;
}

/** Taille d'une zone d'affichage (pixels CSS). */
export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/** Rectangle à l'écran (pixels CSS, depuis le coin haut gauche de la vue). */
export interface ScreenRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Marges autour du cadre (pixels CSS), de chaque côté : le cadre reste centré. */
export interface FrameMargins {
  readonly x: number;
  readonly y: number;
}

/** Plus petit côté du cadre (pixels) quand la fenêtre est minuscule. */
export const MIN_FRAME_PX = 40;

const DEG = Math.PI / 180;

/**
 * Le cadre de l'export à l'écran : le plus grand rectangle au rapport `aspect` (largeur /
 * hauteur) qui tient dans la vue moins ses marges, **centré** dans la vue (la caméra de
 * l'export garde ainsi l'axe de la caméra de la vue). Les marges cèdent si la fenêtre est
 * trop petite : le cadre reste toujours entièrement dans la fenêtre.
 */
export function frameRect(viewport: Viewport, aspect: number, margins: FrameMargins): ScreenRect {
  const width = Math.max(1, Number.isFinite(viewport.width) ? viewport.width : 1);
  const height = Math.max(1, Number.isFinite(viewport.height) ? viewport.height : 1);
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const fit = (mx: number, my: number): { w: number; h: number } => {
    const availW = Math.max(0, width - 2 * mx);
    const availH = Math.max(0, height - 2 * my);
    const w = Math.min(availW, availH * a);
    return { w, h: w / a };
  };
  let { w, h } = fit(Math.max(0, margins.x), Math.max(0, margins.y));
  if (Math.min(w, h) < MIN_FRAME_PX) ({ w, h } = fit(0, 0));
  return { left: (width - w) / 2, top: (height - h) / 2, width: w, height: h };
}

/** Moitié de la hauteur vue en orthographique pour la même taille qu'en perspective à `distance` m. */
export function orthoHalfHeight(distance: number, fovDeg: number): number {
  return Math.max(1e-6, distance) * Math.tan((fovDeg * DEG) / 2);
}

/** Champ vertical (degrés) d'une perspective qui montre `halfHeight` m de demi-hauteur à `distance` m. */
export function fovForHalfHeight(halfHeight: number, distance: number): number {
  return (2 * Math.atan(halfHeight / Math.max(1e-6, distance))) / DEG;
}

/** Demi-largeur et demi-hauteur (m) de la vue orthographique équivalente à la vue perspective. */
export function viewOrthoExtents(view: Pick<ViewSnapshot, 'referenceDistance' | 'fovDeg' | 'aspect'>): {
  halfWidth: number;
  halfHeight: number;
} {
  const halfHeight = orthoHalfHeight(view.referenceDistance, view.fovDeg);
  return { halfWidth: halfHeight * view.aspect, halfHeight };
}

/** Caméra de l'export : exactement ce que montre le cadre. */
export interface ExportCamera {
  readonly projection: Projection;
  /** Position de la caméra (scène, m). En orthographique aussi : rien de ce qui est derrière n'est exporté. */
  readonly position: ScenePoint;
  /** Point visé au centre du cadre, à `referenceDistance` m dans l'axe (scène, m). */
  readonly target: ScenePoint;
  /** Direction du regard (unitaire) ; égale à `normalize(target − position)`. */
  readonly direction: ScenePoint;
  /** Haut du cadre (unitaire, perpendiculaire à `direction`). */
  readonly up: ScenePoint;
  /** Perspective : champ **vertical** du cadre (degrés). `null` en orthographique. */
  readonly fovDeg: number | null;
  /** Orthographique : demi-largeur et demi-hauteur du cadre (m). `null` en perspective. */
  readonly halfWidth: number | null;
  readonly halfHeight: number | null;
  /** Plans de coupe proche et lointain (m, le long du regard depuis `position`). */
  readonly near: number;
  readonly far: number;
}

/**
 * Caméra de l'export, déduite de la vue et du cadre (centré, `frameRect`) : même position
 * et même regard ; le champ (perspective) ou la demi-hauteur (orthographique) sont réduits
 * dans le rapport hauteur du cadre / hauteur de la vue ; la largeur suit `aspect` (le
 * rapport du format, égal à celui du cadre).
 */
export function exportCamera(view: ViewSnapshot, projection: Projection, frameHeightFraction: number, aspect: number): ExportCamera {
  const f = Math.min(1, Math.max(1e-6, frameHeightFraction));
  const tanHalf = Math.tan((view.fovDeg * DEG) / 2) * f;
  const d = view.referenceDistance;
  const target = {
    x: view.position.x + view.direction.x * d,
    y: view.position.y + view.direction.y * d,
    z: view.position.z + view.direction.z * d,
  };
  const ortho = projection === 'orthographique';
  const halfHeight = d * tanHalf;
  return {
    projection,
    position: { ...view.position },
    target,
    direction: { ...view.direction },
    up: { ...view.up },
    fovDeg: ortho ? null : (2 * Math.atan(tanHalf)) / DEG,
    halfWidth: ortho ? halfHeight * aspect : null,
    halfHeight: ortho ? halfHeight : null,
    near: view.near,
    far: view.far,
  };
}

/**
 * Mètres de la ville par centimètre de la pièce, au centre du cadre (à la distance du
 * sujet, perpendiculairement au regard) : exact partout en orthographique, approché en
 * perspective (le proche est plus grand, le lointain plus petit).
 */
export function metersPerCm(camera: ExportCamera, referenceDistance: number, heightMm: number): number {
  const halfHeight =
    camera.halfHeight ?? Math.max(1e-6, referenceDistance) * Math.tan(((camera.fovDeg ?? 0) * DEG) / 2);
  return (2 * halfHeight) / (Math.max(1e-6, heightMm) / 10);
}

/** Arrondi à deux chiffres significatifs (25, 2,5, 250, 1 200). */
export function roundSignificant(value: number, digits = 2): number {
  if (!(value > 0) || !Number.isFinite(value)) return 0;
  const magnitude = Math.floor(Math.log10(value));
  const step = 10 ** (magnitude - digits + 1);
  return Math.round(value / step) * step;
}

/** Nombre entier avec des espaces fines entre les milliers (2 500, 12 000). */
function groupThousands(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Échelle lisible : « 1 cm ≈ 25 m », « 1 cm ≈ 45 cm », « 1 cm ≈ 1,2 km ». */
export function scaleLabel(metersPerCmValue: number): string {
  const m = roundSignificant(metersPerCmValue);
  if (!(m > 0)) return '';
  if (m < 1) return `1 cm ≈ ${frenchNumber(m * 100, 1)} cm`;
  if (m >= 1000) return `1 cm ≈ ${frenchNumber(m / 1000, 1)} km`;
  return `1 cm ≈ ${frenchNumber(m, 1)} m`;
}

/** Échelle en rapport (« 1:2 500 ») : 1 cm de la pièce pour `metersPerCm` m. */
export function scaleRatio(metersPerCmValue: number): number {
  return roundSignificant(metersPerCmValue * 100);
}

export function scaleRatioLabel(metersPerCmValue: number): string {
  const ratio = scaleRatio(metersPerCmValue);
  return ratio > 0 ? `1:${groupThousands(ratio)}` : '';
}

/**
 * L'échelle a-t-elle un sens ? Oui en orthographique, et en vue du ciel en perspective
 * (approchée au centre) ; pas en vue piéton en perspective, où elle change du tout au
 * tout entre le premier plan et l'horizon.
 */
export function scaleIsMeaningful(mode: NavigationMode, projection: Projection): boolean {
  return projection === 'orthographique' || mode === 'ciel';
}
