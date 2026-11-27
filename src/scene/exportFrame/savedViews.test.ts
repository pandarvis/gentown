import { describe, expect, it } from 'vitest';
import { ALBI_ZONE, memoryStorage } from './exportFrame.fixtures';
import { DEFAULT_FORMAT_CHOICE } from './formats';
import {
  addSavedView,
  createViewId,
  defaultViewName,
  MAX_SAVED_VIEWS,
  normalizeViewName,
  parseSavedViews,
  readSavedViews,
  removeSavedView,
  savedViewsKey,
  serializeSavedViews,
  VIEW_NAME_MAX,
  writeSavedViews,
  type SavedView,
} from './savedViews';

function view(name: string, id = name): SavedView {
  return {
    id,
    name,
    savedAt: '2026-11-27T10:00:00.000Z',
    mode: 'ciel',
    position: { x: 10, y: 300, z: 250 },
    target: { x: 0, y: 150, z: 0 },
    projection: 'orthographique',
    format: { ...DEFAULT_FORMAT_CHOICE, id: 'a3-portrait' },
  };
}

describe('vues enregistrées', () => {
  it('une clé de stockage par zone, stable à 5 décimales', () => {
    expect(savedViewsKey(ALBI_ZONE)).toBe('gentown.vues-enregistrees.2.13640,43.92400,2.14880,43.93300');
    expect(savedViewsKey({ ...ALBI_ZONE, west: 2.136400001 })).toBe(savedViewsKey(ALBI_ZONE));
    expect(savedViewsKey({ ...ALBI_ZONE, west: 2.1365 })).not.toBe(savedViewsKey(ALBI_ZONE));
  });

  it('noms : nettoyés, bornés ; nom proposé « Vue n » libre', () => {
    expect(normalizeViewName('  Cathédrale   depuis le   Tarn ')).toBe('Cathédrale depuis le Tarn');
    expect(normalizeViewName('x'.repeat(200))).toHaveLength(VIEW_NAME_MAX);
    expect(normalizeViewName('   ')).toBe('');
    expect(defaultViewName([])).toBe('Vue 1');
    expect(defaultViewName([view('Vue 1'), view('vue 2')])).toBe('Vue 3');
  });

  it('ajout en tête ; même nom : remplacée ; suppression ; nombre borné', () => {
    let views = addSavedView([], view('Pont-Vieux', 'a'));
    views = addSavedView(views, view('Cathédrale', 'b'));
    expect(views.map((v) => v.name)).toEqual(['Cathédrale', 'Pont-Vieux']);
    views = addSavedView(views, view('pont-vieux', 'c'));
    expect(views.map((v) => v.id)).toEqual(['c', 'b']);
    expect(removeSavedView(views, 'b').map((v) => v.id)).toEqual(['c']);
    let many: SavedView[] = [];
    for (let i = 0; i < MAX_SAVED_VIEWS + 5; i++) many = addSavedView(many, view(`V${i}`));
    expect(many).toHaveLength(MAX_SAVED_VIEWS);
    expect(many[0]!.name).toBe(`V${MAX_SAVED_VIEWS + 4}`);
  });

  it('identifiants différents', () => {
    const now = new Date('2026-11-27T10:00:00Z');
    expect(createViewId(now, () => 0.1)).not.toBe(createViewId(now, () => 0.2));
  });

  it('conservées dans le stockage, par zone : relues à l’identique', () => {
    const storage = memoryStorage();
    const views = [view('Cathédrale'), view('Pont-Vieux')];
    expect(writeSavedViews(storage, ALBI_ZONE, views)).toBe(true);
    expect(readSavedViews(storage, ALBI_ZONE)).toEqual(views);
    const other = { west: 1.4, south: 43.5, east: 1.45, north: 43.55 };
    expect(readSavedViews(storage, other)).toEqual([]);
    // Liste vide : la clé disparaît.
    expect(writeSavedViews(storage, ALBI_ZONE, [])).toBe(true);
    expect(storage.data.size).toBe(0);
  });

  it('stockage absent, refusé ou abîmé : pas d’erreur', () => {
    expect(readSavedViews(null, ALBI_ZONE)).toEqual([]);
    expect(writeSavedViews(null, ALBI_ZONE, [view('A')])).toBe(false);
    const refusing = {
      getItem: () => {
        throw new Error('refusé');
      },
      setItem: () => {
        throw new Error('plein');
      },
      removeItem: () => undefined,
    };
    expect(readSavedViews(refusing, ALBI_ZONE)).toEqual([]);
    expect(writeSavedViews(refusing, ALBI_ZONE, [view('A')])).toBe(false);
    expect(parseSavedViews('{pas du json')).toEqual([]);
    expect(parseSavedViews(JSON.stringify({ version: 99, views: [view('A')] }))).toEqual([]);
  });

  it('une vue abîmée est ignorée, les autres restent', () => {
    const text = serializeSavedViews([view('Bonne'), { ...view('Sans cible'), target: { x: 'a' } } as unknown as SavedView]);
    const data = JSON.parse(text);
    data.views.push({ ...view('Mode inconnu'), mode: 'avion' });
    data.views.push({ ...view('Même point'), target: { x: 10, y: 300, z: 250 } });
    data.views.push({ ...view('Projection inconnue'), projection: 'cavaliere' });
    expect(parseSavedViews(JSON.stringify(data)).map((v) => v.name)).toEqual(['Bonne']);
  });
});
