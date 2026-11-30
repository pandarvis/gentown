/**
 * Écriture du fichier SVG : volontairement simple et regroupée ici, pour l'adapter
 * facilement au programme de l'ébéniste quand on aura un exemple de fichier qu'il lit.
 * Format : voir `README.md` (« Fichier SVG »).
 *
 * Module pur : du texte, ni DOM ni WebGL. Même entrée → même fichier, octet pour octet.
 */
import { PALETTE, PALETTE_KIND_COLORS, SCENE_CATEGORIES, type SceneCategory } from '../palette';
import type { MmPoint } from './hidden';

/** `visible` : parties cachées retirées (défaut) ; `empile` : facettes entières, de l'arrière vers l'avant. */
export type SvgExportMode = 'visible' | 'empile';

/** Une forme du fichier : un polygone fermé (contour), avec ses trous éventuels. */
export interface SvgShape {
  readonly category: SceneCategory;
  /** Sous-type (`data-type`) : `mur`, `toit`, `ouverture`, `route`, `pont`… (`facetType`). */
  readonly type: string;
  /** Identifiant IGN du bâtiment ou du monument (`data-id`). */
  readonly id?: string;
  /** Nom du monument (`data-nom`). */
  readonly name?: string;
  /** Numéro de la facette 3D d'origine (`data-facette`) : ses morceaux le partagent. */
  readonly facet: number;
  /** Sous-type OSM (`troncs`…), pour la couleur de l'aperçu seulement. */
  readonly kind?: string;
  /** Contour puis trous (mm sur la pièce, premier point non répété). */
  readonly rings: readonly (readonly MmPoint[])[];
}

/** Ce que dit l'en-tête du fichier (`<title>`, `<desc>`, `<metadata>`). */
export interface SvgMetadata {
  readonly commune: string | null;
  readonly codeInsee: string | null;
  /** Emprise de la zone (WGS84). */
  readonly zone: { readonly west: number; readonly south: number; readonly east: number; readonly north: number };
  /** Date de l'export (ISO 8601). */
  readonly date: string;
  /** Date de validation du cadrage (ISO 8601). */
  readonly frameDate: string;
  readonly formatLabel: string;
  readonly projection: 'perspective' | 'orthographique';
  readonly detail: 'simple' | 'detaille' | null;
  /** « 1 cm ≈ 17 m », ou `null` quand l'échelle n'a pas de sens (vue piéton en perspective). */
  readonly scale: string | null;
  readonly attributions: readonly string[];
}

export interface SvgDocument {
  readonly widthMm: number;
  readonly heightMm: number;
  readonly mode: SvgExportMode;
  readonly metadata: SvgMetadata;
  /**
   * Formes, dans l'ordre d'écriture : en `visible`, regroupées ensuite par catégorie (ordre
   * de `SVG_CATEGORY_ORDER`) ; en `empile`, l'ordre du peintre (de l'arrière vers l'avant).
   */
  readonly shapes: readonly SvgShape[];
}

export interface SvgStyle {
  /** Épaisseur du trait (mm, 0,1 par défaut). */
  readonly strokeWidthMm?: number;
  /** Aperçu en couleurs (palette de la vue 3D) ; sinon `fill="none"`. */
  readonly colorPreview?: boolean;
}

export const DEFAULT_STROKE_WIDTH_MM = 0.1;

/** Ordre fixe des groupes de catégories dans le fichier (`visible`). */
export const SVG_CATEGORY_ORDER: readonly SceneCategory[] = SCENE_CATEGORIES;

/** Espace de noms des métadonnées gentown. */
export const SVG_METADATA_NAMESPACE = 'urn:gentown:export-svg:1';

/** Millimètres arrondis au centième, sans zéros inutiles : 12, 12.5, 12.34, -0.07. */
export function mm(value: number): string {
  const n = Math.round(value * 100);
  if (n === 0) return '0';
  const abs = Math.abs(n);
  const int = Math.floor(abs / 100);
  const frac = abs % 100;
  const sign = n < 0 ? '-' : '';
  if (frac === 0) return `${sign}${int}`;
  return `${sign}${int}.${frac % 10 === 0 ? String(frac / 10) : String(frac).padStart(2, '0')}`;
}

/** Texte sûr dans un attribut ou un élément XML. */
export function xml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/** Couleur de l'aperçu d'une forme dont le sous-type a sa propre couleur (troncs), sinon `null`. */
function kindColor(shape: SvgShape): string | null {
  const color = shape.kind !== undefined ? PALETTE_KIND_COLORS[shape.kind] : undefined;
  return color === undefined ? null : hex(color);
}

/** Anneau arrondi au centième, sans points répétés ; `null` s'il ne reste pas un vrai polygone. */
function roundRing(ring: readonly MmPoint[]): string[] | null {
  const out: string[] = [];
  let area2 = 0;
  let prev: [number, number] | null = null;
  let first: [number, number] | null = null;
  for (const p of ring) {
    const q: [number, number] = [Math.round(p.x * 100), Math.round(p.y * 100)];
    if (prev && prev[0] === q[0] && prev[1] === q[1]) continue;
    if (prev) area2 += prev[0] * q[1] - q[0] * prev[1];
    out.push(`${mm(q[0] / 100)},${mm(q[1] / 100)}`);
    prev = q;
    first ??= q;
  }
  if (prev && first && prev[0] === first[0] && prev[1] === first[1]) {
    out.pop();
  } else if (prev && first) {
    area2 += prev[0] * first[1] - first[0] * prev[1];
  }
  return out.length >= 3 && area2 !== 0 ? out : null;
}

/** Attributs d'une forme : catégorie, sous-type, identifiant, nom, facette. */
function shapeAttributes(shape: SvgShape, fill: string | null): string {
  let attrs = `class="${shape.category}" data-categorie="${shape.category}" data-type="${xml(shape.type)}"`;
  if (shape.id !== undefined) attrs += ` data-id="${xml(shape.id)}"`;
  if (shape.name !== undefined) attrs += ` data-nom="${xml(shape.name)}"`;
  attrs += ` data-facette="${shape.facet}"`;
  if (fill) attrs += ` fill="${fill}"`;
  return attrs;
}

/**
 * Un élément : `<polygon>` pour un contour seul, `<path fill-rule="evenodd">` (contour puis
 * trous, chacun fermé par `Z`) quand il y a des trous. `null` si la forme disparaît à l'arrondi.
 */
export function shapeElement(shape: SvgShape, fill: string | null = null): string | null {
  const [outerRing, ...holeRings] = shape.rings;
  if (!outerRing) return null;
  const outer = roundRing(outerRing);
  if (!outer) return null;
  const holes = holeRings.map(roundRing).filter((h): h is string[] => h !== null);
  const attrs = shapeAttributes(shape, fill);
  if (holes.length === 0) return `<polygon ${attrs} points="${outer.join(' ')}"/>`;
  const sub = (ring: string[]): string => `M${ring[0]!.replace(',', ' ')} L${ring.slice(1).map((p) => p.replace(',', ' ')).join(' ')} Z`;
  return `<path ${attrs} fill-rule="evenodd" d="${[outer, ...holes].map(sub).join(' ')}"/>`;
}

function describe(meta: SvgMetadata, doc: SvgDocument): string[] {
  const z = meta.zone;
  const projection = meta.projection === 'perspective' ? 'perspective' : 'orthographique';
  const detail = meta.detail === 'detaille' ? 'Détaillé' : meta.detail === 'simple' ? 'Simple' : 'non précisé';
  return [
    `Commune : ${meta.commune ?? 'non précisée'}${meta.codeInsee ? ` (INSEE ${meta.codeInsee})` : ''}`,
    `Zone (WGS84, ouest, sud, est, nord) : ${z.west.toFixed(5)}, ${z.south.toFixed(5)}, ${z.east.toFixed(5)}, ${z.north.toFixed(5)}`,
    `Date de l’export : ${meta.date}`,
    `Format : ${meta.formatLabel} (${mm(doc.widthMm)} × ${mm(doc.heightMm)} mm)`,
    `Projection : ${projection}`,
    `Niveau de détail : ${detail}`,
    `Échelle : ${meta.scale ?? 'variable (vue piéton en perspective)'}`,
    doc.mode === 'visible'
      ? 'Contenu : parties visibles seulement, aucune forme n’en recouvre une autre'
      : 'Contenu : facettes entières empilées, de l’arrière vers l’avant (ordre du peintre)',
    `Données : ${meta.attributions.join(' ; ')}`,
  ];
}

/** Le fichier écrit, avec le compte de ses formes. */
export interface SvgWriteResult {
  readonly svg: string;
  /** Éléments `<polygon>` et `<path>` écrits. */
  readonly elements: number;
  /** Dont avec des trous (`<path>`). */
  readonly withHoles: number;
  readonly byCategory: Readonly<Record<SceneCategory, number>>;
}

/** Le fichier SVG complet (texte UTF-8) et ses comptes. */
export function writeSvgDocument(doc: SvgDocument, style: SvgStyle = {}): SvgWriteResult {
  const stroke = style.strokeWidthMm ?? DEFAULT_STROKE_WIDTH_MM;
  const preview = style.colorPreview === true;
  const meta = doc.metadata;
  const W = mm(doc.widthMm);
  const H = mm(doc.heightMm);
  const counts = Object.fromEntries(SVG_CATEGORY_ORDER.map((c) => [c, 0])) as Record<SceneCategory, number>;
  let elements = 0;
  let withHoles = 0;
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">`,
    `<title>${xml(['gentown', meta.commune ?? '', meta.formatLabel].filter(Boolean).join(' – '))}</title>`,
    `<desc>${describe(meta, doc).map(xml).join('\n')}</desc>`,
    '<metadata>',
    `<gentown:export xmlns:gentown="${SVG_METADATA_NAMESPACE}" version="1"` +
      ` commune="${xml(meta.commune ?? '')}" code-insee="${xml(meta.codeInsee ?? '')}"` +
      ` zone="${[meta.zone.west, meta.zone.south, meta.zone.east, meta.zone.north].map((v) => v.toFixed(5)).join(',')}"` +
      ` date="${xml(meta.date)}" cadrage="${xml(meta.frameDate)}"` +
      ` format="${xml(meta.formatLabel)}" largeur-mm="${W}" hauteur-mm="${H}"` +
      ` projection="${meta.projection}" detail="${meta.detail ?? ''}" echelle="${xml(meta.scale ?? '')}"` +
      ` mode="${doc.mode}" unites="mm" attributions="${xml(meta.attributions.join(' ; '))}"/>`,
    '</metadata>',
    `<g id="dessin" fill="none" stroke="#000000" stroke-width="${Number(stroke.toFixed(3))}" stroke-linejoin="round" stroke-linecap="round">`,
  ];
  const push = (shape: SvgShape, fill: string | null): void => {
    const element = shapeElement(shape, fill);
    if (!element) return;
    lines.push(element);
    elements++;
    counts[shape.category]++;
    if (element.startsWith('<path')) withHoles++;
  };
  if (doc.mode === 'visible') {
    const byCategory = new Map<SceneCategory, SvgShape[]>(SVG_CATEGORY_ORDER.map((c) => [c, []]));
    for (const shape of doc.shapes) byCategory.get(shape.category)?.push(shape);
    for (const category of SVG_CATEGORY_ORDER) {
      const fill = preview ? ` fill="${hex(PALETTE[category])}"` : '';
      lines.push(`<g id="${category}" data-categorie="${category}"${fill}>`);
      for (const shape of byCategory.get(category)!) push(shape, preview ? kindColor(shape) : null);
      lines.push('</g>');
    }
  } else {
    // Ordre du peintre sur toute la pièce : un seul groupe, sinon les catégories écrites
    // plus tard passeraient devant celles écrites avant.
    lines.push('<g id="facettes-empilees" data-ordre="arriere-vers-avant">');
    for (const shape of doc.shapes) push(shape, preview ? (kindColor(shape) ?? hex(PALETTE[shape.category])) : null);
    lines.push('</g>');
  }
  lines.push('</g>', '</svg>', '');
  return { svg: lines.join('\n'), elements, withHoles, byCategory: counts };
}

/** Le fichier SVG complet (texte UTF-8). */
export function writeSvg(doc: SvgDocument, style: SvgStyle = {}): string {
  return writeSvgDocument(doc, style).svg;
}
