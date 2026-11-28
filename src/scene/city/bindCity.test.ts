import { BoxGeometry, Group, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { ZoneData } from '../../data/zone/types';
import { ZONE } from '../../data/zone/zone.fixtures';
import { createStore, INITIAL_STATE, selectZone, type AppState } from '../../state';
import { bindCityView, FOCUS_WATCH_MS, type CityDisplay } from './bindCity';
import { buildCityAsync, type BuildCityHooks, type CityGroup, type CityOptions } from './buildCity';
import { albiZoneData } from './city.fixtures';

function fakeDisplay() {
  const shown: Object3D[] = [];
  const display = {
    showCity: vi.fn((group: Object3D) => {
      shown.push(group);
    }),
    clearCity: vi.fn(),
  } satisfies CityDisplay;
  return { display, shown };
}

function setup(options: { build?: (z: ZoneData, o: CityOptions, h: BuildCityHooks) => Promise<CityGroup> } = {}) {
  const store = createStore<AppState>({ ...INITIAL_STATE, zone: ZONE });
  const { display, shown } = fakeDisplay();
  let clock = 1000;
  const binding = bindCityView({ store, display, pause: () => Promise.resolve(), now: () => (clock += 250), ...options });
  return { store, display, shown, binding };
}

describe('bindCityView', () => {
  it('construit et affiche la ville dès que les données arrivent', async () => {
    const { store, display, shown, binding } = setup();
    const data = albiZoneData();
    const states: (AppState['city'] | null)[] = [];
    store.subscribe((s) => states.push(s.city));

    store.set({ zoneData: data });
    expect(store.get().city).toMatchObject({ status: 'construction' });
    await binding.settled();

    expect(display.showCity).toHaveBeenCalledTimes(1);
    const group = shown[0] as CityGroup;
    expect(binding.current()).toBe(group);
    expect(display.showCity).toHaveBeenCalledWith(group, group.userData.extent);
    expect(store.get().city).toMatchObject({ status: 'prete', triangles: group.userData.stats.triangles, notes: [] });
    expect(store.get().city!.durationMs).toBeGreaterThan(0);
    // Avancement couche par couche (un même état peut être notifié deux fois : il est
    // posé pendant la notification de `zoneData`).
    const building = states.filter((s, i) => s?.status === 'construction' && s !== states[i - 1]);
    expect(building.map((s) => s!.layer)).toEqual([
      undefined,
      'terrain',
      'batiments',
      'sol',
    ]);
  });

  it('signale ce qui manque quand une source est absente', async () => {
    const { store, binding } = setup();
    store.set({ zoneData: albiZoneData(['relief']) });
    await binding.settled();
    expect(store.get().city).toMatchObject({ status: 'prete' });
    expect(store.get().city!.notes[0]).toMatch(/^Relief absent : sol plat/);
  });

  it('changer de zone retire la ville et efface l’état de construction', async () => {
    const { store, display, binding } = setup();
    store.set({ zoneData: albiZoneData() });
    await binding.settled();

    selectZone(store, { ...ZONE, west: ZONE.west - 0.001 });

    expect(display.clearCity).toHaveBeenCalledTimes(1);
    expect(binding.current()).toBeNull();
    expect(store.get().city).toBeNull();
  });

  it('de nouvelles données remplacent la ville (la vue libère l’ancienne)', async () => {
    const { store, display, shown, binding } = setup();
    store.set({ zoneData: albiZoneData() });
    await binding.settled();
    store.set({ zoneData: albiZoneData(['osm']) });
    await binding.settled();

    expect(display.showCity).toHaveBeenCalledTimes(2);
    expect(binding.current()).toBe(shown[1]);
    expect(shown[1]!.children.map((c) => c.name)).toEqual(['terrain', 'buildings']);
  });

  it('abandonne et libère une construction dépassée par un changement de zone', async () => {
    let release!: () => void;
    const geometry = new BoxGeometry();
    const disposed = vi.fn();
    geometry.addEventListener('dispose', disposed);
    const build = vi.fn(
      () =>
        new Promise<CityGroup>((resolve) => {
          release = () => {
            const group = new Group() as CityGroup;
            group.add(new Mesh(geometry, new MeshStandardMaterial()));
            resolve(group);
          };
        }),
    );
    const { store, display, binding } = setup({ build });

    store.set({ zoneData: albiZoneData() });
    store.set({ zoneData: null, city: null });
    release();
    await binding.settled();

    expect(display.showCity).not.toHaveBeenCalled();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(store.get().city).toBeNull();
    const hooks = build.mock.calls[0] as unknown as [ZoneData, CityOptions, BuildCityHooks];
    expect(hooks[2].signal!.aborted).toBe(true);
  });

  it('signale une erreur de construction', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, display, binding } = setup({ build: () => Promise.reject(new Error('Mémoire insuffisante.')) });
    store.set({ zoneData: albiZoneData() });
    await binding.settled();
    expect(display.showCity).not.toHaveBeenCalled();
    expect(store.get().city).toMatchObject({ status: 'erreur', message: 'Mémoire insuffisante.' });
    error.mockRestore();
  });

  it('construit aussi les données déjà présentes au branchement', async () => {
    const store = createStore<AppState>({ ...INITIAL_STATE, zone: ZONE, zoneData: albiZoneData() });
    const { display } = fakeDisplay();
    const binding = bindCityView({ store, display, pause: () => Promise.resolve() });
    await binding.settled();
    expect(display.showCity).toHaveBeenCalledTimes(1);
    binding.dispose();
    expect(display.clearCity).toHaveBeenCalledTimes(1);
  });

  it('sans vue (pas de WebGL) : ne construit rien', async () => {
    const store = createStore<AppState>({ ...INITIAL_STATE, zone: ZONE });
    const build = vi.fn();
    const binding = bindCityView({ store, display: null, build });
    store.set({ zoneData: albiZoneData() });
    await binding.settled();
    expect(build).not.toHaveBeenCalled();
    expect(store.get().city).toBeNull();
  });
});

describe('bindCityView : niveau de détail', () => {
  it('construit au niveau de l’état ; en changer reconstruit la même zone sans bouger la vue', async () => {
    const options: CityOptions[] = [];
    const { store, display, shown, binding } = setup({
      build: (zoneData, cityOptions, hooks) => {
        options.push(cityOptions);
        return buildCityAsync(zoneData, cityOptions, hooks);
      },
    });
    const data = albiZoneData();
    store.set({ zoneData: data });
    await binding.settled();
    expect(options.map((o) => o.detail)).toEqual(['simple']);
    expect(display.showCity).toHaveBeenLastCalledWith(shown[0], (shown[0] as CityGroup).userData.extent);

    store.set({ buildingDetail: 'detaille' });
    expect(store.get().city).toMatchObject({ status: 'construction' });
    await binding.settled();
    expect(options.map((o) => o.detail)).toEqual(['simple', 'detaille']);
    expect(display.showCity).toHaveBeenCalledTimes(2);
    const detailed = shown[1] as CityGroup;
    expect(display.showCity).toHaveBeenLastCalledWith(detailed, detailed.userData.extent, { keepView: true });
    expect(binding.current()).toBe(detailed);
    expect(store.get().zoneData).toBe(data); // données gardées, rien n'est rechargé
    expect(store.get().city).toMatchObject({ status: 'prete', triangles: detailed.userData.stats.triangles });
    const buildings = detailed.getObjectByName('buildings')!;
    expect(buildings.userData.stats.detail).toBe('detaille');
    expect(detailed.userData.stats.triangles).toBeGreaterThan((shown[0] as CityGroup).userData.stats.triangles);
  });

  it('sans données, changer de niveau ne construit rien', async () => {
    const build = vi.fn();
    const { store, binding } = setup({ build });
    store.set({ buildingDetail: 'detaille' });
    await binding.settled();
    expect(build).not.toHaveBeenCalled();
  });
});

describe('bindCityView : détail par proximité (mode Détaillé)', () => {
  /** Ville factice dont les bâtiments ont un détail par proximité (`update` espionné). */
  function proximityCity(proximity: boolean) {
    const group = new Group() as CityGroup;
    const update = vi.fn((_focus: { x: number; y: number } | null, _hooks?: unknown) => Promise.resolve());
    const dispose = vi.fn();
    const details = { proximity: proximity ? { tileSizeM: 250, radiusM: 500, hysteresisM: 150 } : null, update, dispose };
    group.userData = { extent: null, plan: { notes: [] }, failures: [], stats: { triangles: 1 }, details } as unknown as CityGroup['userData'];
    return { group, update, dispose };
  }

  function setupFocus(proximity = true) {
    const store = createStore<AppState>({ ...INITIAL_STATE, zone: ZONE, buildingDetail: 'detaille' });
    let focus = { x: 0, y: 0, z: 0 };
    const { display } = fakeDisplay();
    const withFocus = { ...display, viewFocus: () => focus } satisfies CityDisplay;
    const options: CityOptions[] = [];
    const cities: ReturnType<typeof proximityCity>[] = [];
    let tick: () => void = () => {};
    let period = 0;
    const binding = bindCityView({
      store,
      display: withFocus,
      pause: () => Promise.resolve(),
      build: (_z, cityOptions) => {
        options.push(cityOptions);
        const city = proximityCity(proximity);
        cities.push(city);
        return Promise.resolve(city.group);
      },
      every: (ms, fn) => {
        period = ms;
        tick = fn;
        return () => {};
      },
    });
    return {
      store,
      display: withFocus,
      options,
      cities,
      binding,
      period: () => period,
      tick: () => tick(),
      moveTo: (x: number, z: number) => (focus = { x, y: 0, z }),
    };
  }

  it('nouvelle zone : détails autour du centre ; la vue bouge : tuiles mises à jour, ville jamais reconstruite', async () => {
    const { store, options, cities, binding, tick, moveTo, period } = setupFocus();
    expect(period()).toBe(FOCUS_WATCH_MS);
    store.set({ zoneData: albiZoneData() });
    await binding.settled();
    expect(options[0]!.facadeFocus).toBeUndefined(); // défaut de buildCity : le centre de la zone

    moveTo(300, 0);
    tick();
    moveTo(600, -200);
    tick();
    await binding.settled();
    expect(options).toHaveLength(1); // aucune reconstruction
    // Scène : x est, z sud → repère local : x est, y nord.
    expect(cities[0]!.update.mock.calls.map((c) => c[0])).toEqual([
      { x: 300, y: 0 },
      { x: 600, y: 200 },
    ]);
    // Les tranches rendent la main avec la pause de la vue.
    expect(cities[0]!.update.mock.calls[0]![1]).toMatchObject({ pause: expect.any(Function) });
  });

  it('rien à suivre sans détail par proximité (mode Simple, petite ville entière)', async () => {
    const simple = setupFocus(false);
    simple.store.set({ buildingDetail: 'simple', zoneData: albiZoneData() });
    await simple.binding.settled();
    simple.moveTo(900, 0);
    simple.tick();
    expect(simple.cities[0]!.update).not.toHaveBeenCalled();
    expect(simple.options).toHaveLength(1);
  });

  it('passer en Détaillé centre les détails sur le point visé ; la ville remplacée arrête ses tuiles', async () => {
    const { store, options, cities, binding, moveTo } = setupFocus();
    store.set({ buildingDetail: 'simple', zoneData: albiZoneData() });
    await binding.settled();
    moveTo(-200, 400);
    store.set({ buildingDetail: 'detaille' });
    await binding.settled();
    expect(options[1]!.facadeFocus).toEqual({ x: -200, y: -400 });
    expect(cities[0]!.dispose).toHaveBeenCalled();
    expect(cities[1]!.dispose).not.toHaveBeenCalled();
    store.set({ zoneData: null });
    expect(cities[1]!.dispose).toHaveBeenCalled();
  });
});
