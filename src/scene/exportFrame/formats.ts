/**
 * Formats de la pièce à fabriquer : A4 et A3 (portrait, paysage), carré, ou dimensions
 * saisies en centimètres. Logique pure, testée sans DOM.
 *
 * Les dimensions sont gardées en millimètres (entiers ou décimaux) : largeur × hauteur de
 * la pièce telle qu'elle sera posée, donc déjà orientée (A4 paysage = 297 × 210 mm).
 */

/** Identifiant d'un format proposé. */
export type FormatId = 'a4-paysage' | 'a4-portrait' | 'a3-paysage' | 'a3-portrait' | 'carre' | 'sur-mesure';

/** Orientation de la pièce. */
export type FormatOrientation = 'paysage' | 'portrait' | 'carre';

/** Format résolu : nom, dimensions physiques (mm), orientation. */
export interface FrameFormat {
  readonly id: FormatId;
  /** Libellé affiché (« A4 paysage », « 40 × 30 cm »). */
  readonly label: string;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly orientation: FormatOrientation;
}

/** Choix de l'utilisatrice : un format, et les dimensions saisies pour « sur mesure ». */
export interface FormatChoice {
  readonly id: FormatId;
  /** Largeur de la pièce sur mesure (cm). */
  readonly customWidthCm: number;
  /** Hauteur de la pièce sur mesure (cm). */
  readonly customHeightCm: number;
}

/** Formats fixes (mm). Carré : 30 × 30 cm. */
export const FIXED_FORMATS: Readonly<Record<Exclude<FormatId, 'sur-mesure'>, Omit<FrameFormat, 'id'>>> = {
  'a4-paysage': { label: 'A4 paysage', widthMm: 297, heightMm: 210, orientation: 'paysage' },
  'a4-portrait': { label: 'A4 portrait', widthMm: 210, heightMm: 297, orientation: 'portrait' },
  'a3-paysage': { label: 'A3 paysage', widthMm: 420, heightMm: 297, orientation: 'paysage' },
  'a3-portrait': { label: 'A3 portrait', widthMm: 297, heightMm: 420, orientation: 'portrait' },
  carre: { label: 'Carré 30 × 30 cm', widthMm: 300, heightMm: 300, orientation: 'carre' },
};

/** Ordre de la liste des formats, et libellés. */
export const FORMAT_OPTIONS: readonly { readonly id: FormatId; readonly label: string }[] = [
  { id: 'a4-paysage', label: 'A4 paysage (29,7 × 21 cm)' },
  { id: 'a4-portrait', label: 'A4 portrait (21 × 29,7 cm)' },
  { id: 'a3-paysage', label: 'A3 paysage (42 × 29,7 cm)' },
  { id: 'a3-portrait', label: 'A3 portrait (29,7 × 42 cm)' },
  { id: 'carre', label: 'Carré (30 × 30 cm)' },
  { id: 'sur-mesure', label: 'Dimensions de la pièce…' },
];

/** Bornes des dimensions sur mesure (cm). */
export const CUSTOM_LIMITS = { minCm: 1, maxCm: 500 } as const;

export const DEFAULT_FORMAT_CHOICE: FormatChoice = { id: 'a4-paysage', customWidthCm: 40, customHeightCm: 30 };

export function isFormatId(value: unknown): value is FormatId {
  return typeof value === 'string' && FORMAT_OPTIONS.some((option) => option.id === value);
}

/** Nombre au format français, sans zéros inutiles (29,7 ; 30 ; 12,25). */
export function frenchNumber(value: number, maxDecimals = 2): string {
  const rounded = Number(value.toFixed(maxDecimals));
  return String(rounded).replace('.', ',');
}

/** Format résolu d'un choix (dimensions sur mesure bornées). */
export function resolveFormat(choice: FormatChoice): FrameFormat {
  if (choice.id !== 'sur-mesure') return { id: choice.id, ...FIXED_FORMATS[choice.id] };
  const clamp = (cm: number): number =>
    Number.isFinite(cm) ? Math.min(CUSTOM_LIMITS.maxCm, Math.max(CUSTOM_LIMITS.minCm, cm)) : CUSTOM_LIMITS.minCm;
  const widthCm = clamp(choice.customWidthCm);
  const heightCm = clamp(choice.customHeightCm);
  const orientation: FormatOrientation = widthCm > heightCm ? 'paysage' : widthCm < heightCm ? 'portrait' : 'carre';
  return {
    id: 'sur-mesure',
    label: `${frenchNumber(widthCm)} × ${frenchNumber(heightCm)} cm`,
    widthMm: widthCm * 10,
    heightMm: heightCm * 10,
    orientation,
  };
}

/** Rapport largeur / hauteur d'un format. */
export function formatAspect(format: Pick<FrameFormat, 'widthMm' | 'heightMm'>): number {
  return format.widthMm / format.heightMm;
}

/** Résultat de la lecture d'une dimension saisie. */
export type DimensionInput = { readonly ok: true; readonly cm: number } | { readonly ok: false; readonly message: string };

/**
 * Lit une dimension saisie en centimètres (« 42 », « 29,7 », « 29.7 cm »). Refuse le vide,
 * le texte, et ce qui sort de `CUSTOM_LIMITS`, avec un message en français.
 */
export function parseDimensionCm(text: string): DimensionInput {
  const cleaned = text.trim().replace(/\s*cm$/i, '').replace(',', '.').trim();
  if (cleaned === '') return { ok: false, message: 'Indiquez une dimension en centimètres.' };
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return { ok: false, message: 'Dimension invalide : un nombre de centimètres, par exemple 42 ou 29,7.' };
  const cm = Number(cleaned);
  if (cm < CUSTOM_LIMITS.minCm || cm > CUSTOM_LIMITS.maxCm) {
    return { ok: false, message: `Entre ${CUSTOM_LIMITS.minCm} et ${CUSTOM_LIMITS.maxCm} cm.` };
  }
  return { ok: true, cm };
}

/** Choix relu (stockage, vue enregistrée) : `null` s'il n'est pas valide. */
export function parseFormatChoice(value: unknown): FormatChoice | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (!isFormatId(v.id)) return null;
  const width = Number(v.customWidthCm);
  const height = Number(v.customHeightCm);
  const ok = (cm: number): boolean => Number.isFinite(cm) && cm >= CUSTOM_LIMITS.minCm && cm <= CUSTOM_LIMITS.maxCm;
  return {
    id: v.id,
    customWidthCm: ok(width) ? width : DEFAULT_FORMAT_CHOICE.customWidthCm,
    customHeightCm: ok(height) ? height : DEFAULT_FORMAT_CHOICE.customHeightCm,
  };
}
