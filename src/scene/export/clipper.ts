/**
 * Accès à Clipper (`clipper-lib`, Angus Johnson, Clipper 6.4.2 en JavaScript) : opérations
 * booléennes de polygones **en coordonnées entières**, donc sans erreur d'arrondi dans le
 * calcul des intersections ni cas dégénérés « presque » colinéaires.
 *
 * Le paquet est en CommonJS (`module.exports = ClipperLib`, propriétés ajoutées à
 * l'exécution) : selon l'outil (Vite, Vitest dans Node, Rollup), l'import « espace de
 * noms » donne l'objet lui-même ou un espace de noms dont `default` est l'objet.
 */
import * as ClipperNamespace from 'clipper-lib';

type ClipperModule = typeof ClipperNamespace;

export const ClipperLib: ClipperModule =
  ((ClipperNamespace as unknown as { default?: ClipperModule }).default ?? ClipperNamespace) as ClipperModule;

export type IntPoint = ClipperNamespace.IntPoint;
export type IntPath = ClipperNamespace.Path;
export type ExPolygons = ClipperNamespace.ExPolygons;
