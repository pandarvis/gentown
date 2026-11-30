/**
 * Sous-type d'une facette pour le fichier SVG (`data-type`) : en français, sans accents,
 * en minuscules avec des tirets.
 *
 * | Facette | `data-type` |
 * |---|---|
 * | sous-partie d'un bâtiment (`part`) | `ouverture` (fond et tableaux d'une fenêtre, d'une porte, d'une vitrine), `cheminee`, `lucarne`, `balcon`, `devanture` |
 * | autre facette de bâtiment ou de monument | `toit` (normale vers le haut, pente de moins de ~78°), `mur` (verticale à ±12° près), `dessous` (vers le bas : débords, arches) |
 * | relief | `terrain` |
 * | routes OSM : `routes`, `ponts`, `pont-vieux` | `route`, `pont`, `pont` |
 * | eau : `surfaces`, `cours-d-eau` | `plan-d-eau`, `cours-d-eau` |
 * | végétation : `surfaces`, `arbres`, `troncs` | `espace-vert`, `arbre`, `tronc` |
 *
 * Module pur.
 */
import type { ExportFacet } from './collectFacets';

/** Seuil `|normale.y|` sous lequel une facette de bâtiment est un mur (sin 12°). */
const WALL_MAX_NY = 0.2;

const KIND_TYPES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  route: { routes: 'route', ponts: 'pont' },
  monument: { 'pont-vieux': 'pont' },
  eau: { surfaces: 'plan-d-eau', 'cours-d-eau': 'cours-d-eau' },
  vegetation: { surfaces: 'espace-vert', arbres: 'arbre', troncs: 'tronc' },
};

/** Sous-type d'une facette (`data-type`). */
export function facetType(facet: Pick<ExportFacet, 'category' | 'kind' | 'part' | 'normal' | 'source'>): string {
  if (facet.part) return facet.part;
  if (facet.category === 'relief') return 'terrain';
  if (facet.kind !== undefined) {
    const byKind = KIND_TYPES[facet.category]?.[facet.kind];
    if (byKind) return byKind;
    if (facet.source !== 'batiments') return slug(facet.kind);
  }
  const ny = facet.normal.y;
  if (ny >= WALL_MAX_NY) return 'toit';
  if (ny <= -WALL_MAX_NY) return 'dessous';
  return 'mur';
}

/** « Cathédrale Sainte-Cécile » → « cathedrale-sainte-cecile ». */
export function slug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
