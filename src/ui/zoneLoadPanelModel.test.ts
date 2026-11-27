import { describe, expect, it } from 'vitest';
import type { ZoneLoadState } from '../data/zone/types';
import { ZONE_LOAD_TEXTS, cityLineView, formatDuration, formatElapsed, sourceText, zoneLoadPanelView } from './zoneLoadPanelModel';
import { zoneAround } from '../geo/zone';

/** Espace fine insécable des milliers en français. */
const n = (value: number): string => value.toLocaleString('fr-FR');

const zone = { west: 2.1364, south: 43.924, east: 2.1488, north: 43.933 };

function load(patch: Partial<ZoneLoadState> = {}): ZoneLoadState {
  return {
    status: 'en-cours',
    zone,
    refresh: false,
    startedAt: 0,
    durationMs: null,
    progress: { batiments: { status: 'en-attente' }, osm: { status: 'en-attente' }, relief: { status: 'en-attente' } },
    ...patch,
  };
}

describe('sourceText', () => {
  it('décrit chaque étape en français', () => {
    expect(sourceText('batiments', { status: 'en-attente' })).toBe('Bâtiments… en attente');
    expect(sourceText('batiments', { status: 'en-cours' })).toBe('Bâtiments… en cours');
    expect(sourceText('batiments', { status: 'en-cours', count: 1234, total: null })).toBe(`Bâtiments… ${n(1234)} trouvés`);
    expect(sourceText('batiments', { status: 'en-cours', count: 1234, total: 2189 })).toBe(
      `Bâtiments… ${n(1234)} trouvés sur ${n(2189)}`,
    );
    expect(sourceText('batiments', { status: 'termine', count: 1, fromCache: false })).toBe('Bâtiments… 1 trouvé');
    expect(sourceText('batiments', { status: 'termine', count: 2105, fromCache: true })).toBe(`Bâtiments… ${n(2105)} trouvés (cache)`);
    expect(sourceText('osm', { status: 'termine', count: 845 })).toBe('Routes, eau et végétation… 845 objets');
    expect(sourceText('relief', { status: 'en-cours', done: 1, total: 4 })).toBe('Relief… tuile 1 sur 4');
    expect(sourceText('relief', { status: 'en-cours', done: 1, total: 1 })).toBe('Relief… en cours');
    expect(sourceText('relief', { status: 'termine', count: 40_000 })).toBe('Relief… terminé');
    expect(sourceText('relief', { status: 'erreur', error: { message: 'Panne.' } })).toBe('Relief… erreur');
  });
});

describe('formatDuration', () => {
  it('donne des millisecondes sous la seconde, puis des secondes à une décimale', () => {
    expect(formatDuration(42.4)).toBe('42 ms');
    expect(formatDuration(2430)).toBe('2,4 s');
  });
});

describe('zoneLoadPanelView', () => {
  it('reste caché sans chargement', () => {
    expect(zoneLoadPanelView(null).visible).toBe(false);
  });

  it('pendant le chargement : pas de bouton, résumé « Chargement des données… »', () => {
    const view = zoneLoadPanelView(load({ progress: { batiments: { status: 'en-cours' }, osm: { status: 'erreur', error: { message: 'Overpass sature.' } }, relief: { status: 'en-attente' } } }));
    expect(view).toMatchObject({ visible: true, busy: true, summary: 'Chargement des données…', canReload: false });
    // L'erreur s'affiche tout de suite, le bouton « Réessayer » à la fin du chargement.
    expect(view.rows[1]).toMatchObject({ source: 'osm', error: 'Overpass sature.', canRetry: false });
  });

  it('chargement fini avec une erreur : message, « Réessayer » sur la seule source en échec', () => {
    const view = zoneLoadPanelView(
      load({
        status: 'termine',
        durationMs: 2430,
        progress: {
          batiments: { status: 'termine', count: 2105, fromCache: false },
          osm: { status: 'termine', count: 845, fromCache: false },
          relief: { status: 'erreur', error: { message: 'Le service du relief ne répond pas.' } },
        },
      }),
    );
    expect(view.summary).toBe('Données chargées en partie en 2,4 s');
    expect(view.summaryKind).toBe('warning');
    expect(view.rows.map((row) => row.canRetry)).toEqual([false, false, true]);
    expect(view.rows[2]!.error).toBe('Le service du relief ne répond pas.');
    expect(view.canReload).toBe(true);
  });

  it('tout vient du cache : le résumé le dit', () => {
    const done = { status: 'termine', count: 3, fromCache: true } as const;
    const view = zoneLoadPanelView(load({ status: 'termine', durationMs: 35, progress: { batiments: done, osm: done, relief: done } }));
    expect(view.summary).toBe('Données chargées en 35 ms depuis le cache local');
    expect(view.summaryKind).toBe('success');
  });

  it('zone impossible : message global', () => {
    const view = zoneLoadPanelView(load({ status: 'erreur', message: 'Impossible de charger les données de cette zone.' }));
    expect(view).toMatchObject({ summary: 'Impossible de charger les données de cette zone.', summaryKind: 'error', canReload: true });
  });
});

describe('cityLineView', () => {
  const base = { startedAt: 0, durationMs: null, notes: [] };

  it('n’affiche rien avant les données', () => {
    expect(cityLineView(null)).toBeNull();
  });

  it('affiche « Construction de la ville… » et la couche en cours', () => {
    expect(cityLineView({ ...base, status: 'construction' })).toEqual({
      text: 'Construction de la ville…',
      kind: 'info',
      busy: true,
      notes: [],
    });
    expect(cityLineView({ ...base, status: 'construction', layer: 'batiments', step: 2, steps: 3 })!.text).toBe(
      'Construction de la ville… bâtiments (2 sur 3)',
    );
    expect(cityLineView({ ...base, status: 'construction', layer: 'terrain', step: 1, steps: 1 })!.text).toBe(
      'Construction de la ville… relief',
    );
  });

  it('donne les triangles et la durée une fois prête, en avertissement si quelque chose manque', () => {
    expect(cityLineView({ ...base, status: 'prete', durationMs: 840, triangles: 123456 })).toEqual({
      text: `Ville construite : ${n(123456)} triangles en 840 ms`,
      kind: 'success',
      busy: false,
      notes: [],
    });
    const partial = cityLineView({ ...base, status: 'prete', durationMs: 2430, triangles: 10, notes: ['Relief absent : sol plat à 172 m.'] });
    expect(partial).toMatchObject({ kind: 'warning', notes: ['Relief absent : sol plat à 172 m.'] });
    expect(partial!.text).toBe('Ville construite : 10 triangles en 2,4 s');
  });

  it('affiche l’erreur de construction', () => {
    expect(cityLineView({ ...base, status: 'erreur', durationMs: 5, message: 'Mémoire insuffisante.' })).toMatchObject({
      text: 'Construction de la ville impossible : Mémoire insuffisante.',
      kind: 'error',
      busy: false,
    });
  });
});

describe('zoneLoadPanelView avec la ville', () => {
  it('ajoute la ligne de la ville et reste occupé pendant la construction', () => {
    const done = { status: 'termine' as const, count: 1 };
    const view = zoneLoadPanelView(
      load({ status: 'termine', durationMs: 35, progress: { batiments: done, osm: done, relief: done } }),
      { status: 'construction', startedAt: 0, durationMs: null, notes: [] },
    );
    expect(view.busy).toBe(true);
    expect(view.canReload).toBe(true);
    expect(view.city?.text).toBe('Construction de la ville…');
  });

  it('sans ville : pas de ligne', () => {
    expect(zoneLoadPanelView(load()).city).toBeNull();
    expect(zoneLoadPanelView(null)).toMatchObject({ visible: false, city: null });
  });
});

describe('grandes zones : progression lisible', () => {
  it('donne la partie OpenStreetMap en cours d’une zone découpée', () => {
    expect(sourceText('osm', { status: 'en-cours', done: 0, total: 4 })).toBe('Routes, eau et végétation… partie 1 sur 4');
    expect(sourceText('osm', { status: 'en-cours', done: 3, total: 4 })).toBe('Routes, eau et végétation… partie 4 sur 4');
    expect(sourceText('osm', { status: 'en-cours', done: 4, total: 4 })).toBe('Routes, eau et végétation… partie 4 sur 4');
    expect(sourceText('osm', { status: 'en-cours' })).toBe('Routes, eau et végétation… en cours');
  });

  it('formate le temps écoulé à la seconde', () => {
    expect(formatElapsed(0)).toBe('0 s');
    expect(formatElapsed(8_900)).toBe('8 s');
    expect(formatElapsed(65_000)).toBe('1 min 05 s');
    expect(formatElapsed(-20)).toBe('0 s');
  });

  it('montre le temps écoulé pendant le chargement, sans toucher au résumé annoncé', () => {
    const view = zoneLoadPanelView(load({ startedAt: 1_000 }), null, 26_500);
    expect(view.summary).toBe('Chargement des données…');
    expect(view.elapsed).toBe('Depuis 25 s');
    expect(zoneLoadPanelView(load()).elapsed).toBeNull();
    expect(zoneLoadPanelView(load({ status: 'termine', durationMs: 2_000 }), null, 50_000).elapsed).toBeNull();
  });

  it('rappelle la durée attendue pour une zone de plus de 3 km', () => {
    const large = zoneAround({ lon: 2.142778, lat: 43.928611 }, 6_000, 6_000);
    const view = zoneLoadPanelView(load({ zone: large, startedAt: 0 }), null, 12_000);
    expect(view.elapsed).toBe(`Depuis 12 s · ${ZONE_LOAD_TEXTS.largeZone}`);
    const small = zoneAround({ lon: 2.142778, lat: 43.928611 }, 3_000, 3_000);
    expect(zoneLoadPanelView(load({ zone: small, startedAt: 0 }), null, 12_000).elapsed).toBe('Depuis 12 s');
  });
});
