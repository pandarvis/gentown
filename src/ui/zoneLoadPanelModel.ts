/**
 * Ce que le panneau de chargement affiche : une ligne par source, le résumé, les
 * boutons possibles. Logique pure, sans DOM.
 */
import { ZONE_SOURCES, type SourceProgress, type ZoneLoadState, type ZoneSource } from '../data/zone/types';

export const ZONE_LOAD_TEXTS = {
  title: 'Données de la zone',
  loading: 'Chargement des données…',
  done: 'Données chargées',
  partial: 'Données chargées en partie',
  fromCache: 'depuis le cache local',
  retry: 'Réessayer',
  reload: 'Recharger les données',
  reloadTitle: 'Ignorer le cache local et redemander toutes les données aux services',
  attributionsLabel: 'Données :',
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
  readonly rows: readonly SourceRowView[];
  /** Vrai si « Recharger les données » est proposé. */
  readonly canReload: boolean;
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

/** Vue du panneau pour l'état de chargement (`null` : panneau caché). */
export function zoneLoadPanelView(load: ZoneLoadState | null): ZoneLoadPanelView {
  if (!load) {
    return { visible: false, busy: false, summary: '', summaryKind: 'info', rows: [], canReload: false };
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
  let summaryKind: ZoneLoadPanelView['summaryKind'];
  if (load.status === 'erreur') {
    summary = load.message ?? 'Chargement impossible.';
    summaryKind = 'error';
  } else if (busy) {
    summary = load.refresh ? `${ZONE_LOAD_TEXTS.loading} (sans le cache)` : ZONE_LOAD_TEXTS.loading;
    summaryKind = 'info';
  } else {
    const failed = rows.some((row) => row.status === 'erreur');
    const allCached = ZONE_SOURCES.every((source) => load.progress[source].fromCache === true);
    const duration = load.durationMs === null ? '' : ` en ${formatDuration(load.durationMs)}`;
    summary = `${failed ? ZONE_LOAD_TEXTS.partial : ZONE_LOAD_TEXTS.done}${duration}${allCached ? ` ${ZONE_LOAD_TEXTS.fromCache}` : ''}`;
    summaryKind = failed ? 'warning' : 'success';
  }

  return { visible: true, busy, summary, summaryKind, rows, canReload: !busy };
}
