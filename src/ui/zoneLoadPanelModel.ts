/**
 * Ce que le panneau de chargement affiche : une ligne par source, le résumé, les
 * boutons possibles. Logique pure, sans DOM.
 */
import { ZONE_SOURCES, type SourceProgress, type ZoneLoadState, type ZoneSource } from '../data/zone/types';
import { zoneSize } from '../geo/localFrame';
import { isLargeZone } from '../geo/zone';
import type { CityBuildState } from '../scene/city/buildState';
import { CITY_LAYER_LABELS } from '../scene/city/plan';

export const ZONE_LOAD_TEXTS = {
  title: 'Données de la zone',
  loading: 'Chargement des données…',
  elapsed: 'Depuis',
  largeZone: 'grande zone : environ 1 minute sans le cache',
  done: 'Données chargées',
  partial: 'Données chargées en partie',
  fromCache: 'depuis le cache local',
  retry: 'Réessayer',
  reload: 'Recharger les données',
  reloadTitle: 'Ignorer le cache local et redemander toutes les données aux services',
  attributionsLabel: 'Données :',
  cityBuilding: 'Construction de la ville…',
  cityReady: 'Ville construite',
  cityError: 'Construction de la ville impossible',
} as const;

/** Nom de chaque source dans le panneau. */
export const SOURCE_LABELS: Readonly<Record<ZoneSource, string>> = {
  batiments: 'Bâtiments',
  osm: 'Routes, eau et végétation',
  relief: 'Relief',
};

export interface SourceRowView {
  readonly source: ZoneSource;
  readonly status: SourceProgress['status'];
  /** « Bâtiments… 1 234 trouvés », « Relief… terminé »… */
  readonly text: string;
  /** Message d'erreur en français, ou `null`. */
  readonly error: string | null;
  /** Vrai si le bouton « Réessayer » est proposé. */
  readonly canRetry: boolean;
}

export interface ZoneLoadPanelView {
  readonly visible: boolean;
  readonly busy: boolean;
  /** Ligne de résumé : « Chargement des données… », « Données chargées en 2,4 s »… */
  readonly summary: string;
  readonly summaryKind: 'info' | 'success' | 'warning' | 'error';
  /**
   * Pendant le chargement (avec `now`) : temps écoulé, et durée attendue d'une grande zone :
   * « Depuis 25 s · grande zone : environ 1 minute sans le cache ». `null` sinon. Redessiné
   * chaque seconde, il est affiché hors de la zone annoncée aux lecteurs d'écran.
   */
  readonly elapsed: string | null;
  readonly rows: readonly SourceRowView[];
  /** Vrai si « Recharger les données » est proposé. */
  readonly canReload: boolean;
  /** Ligne de la construction de la ville 3D, ou `null` avant les données. */
  readonly city: CityLineView | null;
}

const formatCount = (n: number): string => n.toLocaleString('fr-FR');

/** Durée lisible : « 850 ms », « 2,4 s ». */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  return `${(ms / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
}

/** « 0 trouvé », « 1 trouvé », « 1 234 trouvés ». */
function found(n: number): string {
  return `${formatCount(n)} ${n > 1 ? 'trouvés' : 'trouvé'}`;
}

/** Texte d'une ligne : « Bâtiments… 1 234 trouvés ». */
export function sourceText(source: ZoneSource, progress: SourceProgress): string {
  const label = SOURCE_LABELS[source];
  const cache = progress.fromCache ? ' (cache)' : '';
  switch (progress.status) {
    case 'en-attente':
      return `${label}… en attente`;
    case 'erreur':
      return `${label}… erreur`;
    case 'en-cours': {
      if (source === 'batiments' && progress.count !== undefined) {
        const total = progress.total ?? null;
        return total !== null && total > progress.count
          ? `${label}… ${found(progress.count)} sur ${formatCount(total)}`
          : `${label}… ${found(progress.count)}`;
      }
      if (source === 'relief' && progress.done !== undefined && (progress.total ?? 0) > 1) {
        return `${label}… tuile ${formatCount(progress.done)} sur ${formatCount(progress.total!)}`;
      }
      if (source === 'osm' && progress.done !== undefined && (progress.total ?? 0) > 1) {
        // Grande zone découpée : la partie en cours est la suivante de celles reçues.
        const current = Math.min(progress.done + 1, progress.total!);
        return `${label}… partie ${formatCount(current)} sur ${formatCount(progress.total!)}`;
      }
      return `${label}… en cours`;
    }
    case 'termine': {
      if (source === 'batiments' && progress.count !== undefined) return `${label}… ${found(progress.count)}${cache}`;
      if (source === 'osm' && progress.count !== undefined) {
        return `${label}… ${formatCount(progress.count)} ${progress.count > 1 ? 'objets' : 'objet'}${cache}`;
      }
      return `${label}… terminé${cache}`;
    }
  }
}

/**
 * Temps écoulé pendant le chargement, à la seconde : « 8 s », « 1 min 05 s ».
 * Affiché dans le résumé, pour montrer que le chargement avance encore.
 */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`;
}

/** Vrai si la zone en cours de chargement est une grande zone (plus de 3 km de côté). */
function loadingLargeZone(load: ZoneLoadState): boolean {
  try {
    return isLargeZone(zoneSize(load.zone));
  } catch {
    return false;
  }
}

/**
 * Vue du panneau pour l'état de chargement (`null` : panneau caché). Avec `now` (ms
 * depuis 1970), le résumé d'un chargement en cours donne le temps écoulé, et le rappel
 * de la durée attendue pour une grande zone.
 */
export function zoneLoadPanelView(
  load: ZoneLoadState | null,
  cityState: CityBuildState | null = null,
  now?: number,
): ZoneLoadPanelView {
  const city = cityLineView(cityState);
  if (!load) {
    return { visible: city !== null, busy: city?.busy ?? false, summary: '', summaryKind: 'info', elapsed: null, rows: [], canReload: false, city };
  }
  const busy = load.status === 'en-cours';
  const rows = ZONE_SOURCES.map((source): SourceRowView => {
    const progress = load.progress[source];
    return {
      source,
      status: progress.status,
      text: sourceText(source, progress),
      error: progress.status === 'erreur' ? (progress.error?.message ?? null) : null,
      canRetry: !busy && progress.status === 'erreur',
    };
  });

  let summary: string;
  let elapsed: string | null = null;
  let summaryKind: ZoneLoadPanelView['summaryKind'];
  if (load.status === 'erreur') {
    summary = load.message ?? 'Chargement impossible.';
    summaryKind = 'error';
  } else if (busy) {
    summary = load.refresh ? `${ZONE_LOAD_TEXTS.loading} (sans le cache)` : ZONE_LOAD_TEXTS.loading;
    if (now !== undefined) {
      elapsed = `${ZONE_LOAD_TEXTS.elapsed} ${formatElapsed(now - load.startedAt)}${loadingLargeZone(load) ? ` · ${ZONE_LOAD_TEXTS.largeZone}` : ''}`;
    }
    summaryKind = 'info';
  } else {
    const failed = rows.some((row) => row.status === 'erreur');
    const allCached = ZONE_SOURCES.every((source) => load.progress[source].fromCache === true);
    const duration = load.durationMs === null ? '' : ` en ${formatDuration(load.durationMs)}`;
    summary = `${failed ? ZONE_LOAD_TEXTS.partial : ZONE_LOAD_TEXTS.done}${duration}${allCached ? ` ${ZONE_LOAD_TEXTS.fromCache}` : ''}`;
    summaryKind = failed ? 'warning' : 'success';
  }

  return { visible: true, busy: busy || (city?.busy ?? false), summary, summaryKind, elapsed, rows, canReload: !busy, city };
}

/** Ligne de la construction de la ville 3D. */
export interface CityLineView {
  /** « Construction de la ville… bâtiments (2 sur 3) », « Ville construite : 12 345 triangles en 0,8 s »… */
  readonly text: string;
  readonly kind: 'info' | 'success' | 'warning' | 'error';
  /** Vrai pendant la construction. */
  readonly busy: boolean;
  /** Ce qui manque à la ville (sources absentes, couches en échec). */
  readonly notes: readonly string[];
}

/** Vue de la ligne « ville » du panneau (`null` : pas de ligne). */
export function cityLineView(city: CityBuildState | null): CityLineView | null {
  if (!city) return null;
  const duration = city.durationMs === null ? '' : ` en ${formatDuration(city.durationMs)}`;
  switch (city.status) {
    case 'construction': {
      const layer =
        city.layer !== undefined
          ? ` ${CITY_LAYER_LABELS[city.layer]}${city.step !== undefined && (city.steps ?? 0) > 1 ? ` (${city.step} sur ${city.steps})` : ''}`
          : '';
      return { text: `${ZONE_LOAD_TEXTS.cityBuilding}${layer}`, kind: 'info', busy: true, notes: city.notes };
    }
    case 'prete': {
      const triangles = city.triangles !== undefined ? ` : ${formatCount(city.triangles)} triangles` : '';
      return {
        text: `${ZONE_LOAD_TEXTS.cityReady}${triangles}${duration}`,
        kind: city.notes.length > 0 ? 'warning' : 'success',
        busy: false,
        notes: city.notes,
      };
    }
    case 'erreur':
      return {
        text: city.message ? `${ZONE_LOAD_TEXTS.cityError} : ${city.message}` : ZONE_LOAD_TEXTS.cityError,
        kind: 'error',
        busy: false,
        notes: city.notes,
      };
  }
}
