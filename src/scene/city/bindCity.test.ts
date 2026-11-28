import { BoxGeometry, Group, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { ZoneData } from '../../data/zone/types';
import { ZONE } from '../../data/zone/zone.fixtures';
import { createStore, INITIAL_STATE, selectZone, type AppState } from '../../state';
import { bindCityView, FACADE_REFOCUS, type CityDisplay } from './bindCity';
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

describe('bindCityView : façades autour du point visé (mode Détaillé)', () => {
  /** Ville factice dont les façades ont été limitées (des bâtiments trop loin du point de vue). */
  function limitedCity(beyondDistance: number): CityGroup {
    const group = new Group() as CityGroup;
    const buildings = new Group();
    buildings.name = 'buildings';
    buildings.userData = { stats: { facades: { beyondDistance } } };
    group.add(buildings);
    group.userData = { extent: null, plan: { notes: [] }, failures: [], stats: { triangles: 1 } } as unknown as CityGroup['userData'];
    return group;
  }

  function setupFocus(beyondDistance: number) {
    const store = createStore<AppState>({ ...INITIAL_STATE, zone: ZONE, buildingDetail: 'detaille' });
    let focus = { x: 0, y: 0, z: 0 };
    const { display } = fakeDisplay();
    const withFocus = { ...display, viewFocus: () => focus } satisfies CityDisplay;
    const options: CityOptions[] = [];
    let tick: () => void = () => {};
    const binding = bindCityView({
      store,
      display: withFocus,
      pause: () => Promise.resolve(),
      build: (_z, cityOptions) => {
        options.push(cityOptions);
        return Promise.resolve(limitedCity(beyondDistance));
      },
      every: (_ms, fn) => {
        tick = fn;
        return () => {};
      },
    });
    return { store, display: withFocus, options, binding, tick: () => tick(), moveTo: (x: number, z: number) => (focus = { x, y: 0, z }) };
  }

  it('nouvelle zone : façades autour du centre ; vue posée loin : reconstruite autour du point visé, vue gardée', async () => {
    const { store, display, options, binding, tick, moveTo } = setupFocus(10);
    store.set({ zoneData: albiZoneData() });
    await binding.settled();
    expect(options[0]!.facadeFocus).toBeUndefined(); // défaut de buildCity : le centre de la zone

    // La vue bouge (pas de reconstruction pendant le mouvement), puis se pose à 600 m à l'est.
    moveTo(300, 0);
    tick();
    moveTo(600, 0);
    tick();
    expect(options).toHaveLength(1);
    tick();
    tick();
    await binding.settled();
    expect(options).toHaveLength(2);
    // Scène : x est, z sud → repère local : x est, y nord.
    expect(options[1]!.facadeFocus).toEqual({ x: 600, y: 0 });
    expect(display.showCity).toHaveBeenLastCalledWith(expect.anything(), null, { keepView: true });

    // Petit déplacement (sous le seuil de recentrage) : rien.
    moveTo(600 + FACADE_REFOCUS.refocusDistanceM - 10, 0);
    for (let i = 0; i < 4; i++) tick();
    await binding.settled();
    expect(options).toHaveLength(2);
  });

  it('pas de recentrage si toute la zone a ses façades, ni en mode Simple', async () => {
    const full = setupFocus(0);
    full.store.set({ zoneData: albiZoneData() });
    await full.binding.settled();
    full.moveTo(900, 0);
    for (let i = 0; i < 4; i++) full.tick();
    await full.binding.settled();
    expect(full.options).toHaveLength(1);

    const simple = setupFocus(10);
    simple.store.set({ buildingDetail: 'simple', zoneData: albiZoneData() });
    await simple.binding.settled();
    simple.moveTo(900, 0);
    for (let i = 0; i < 4; i++) simple.tick();
    await simple.binding.settled();
    expect(simple.options).toHaveLength(1);
  });

  it('passer en Détaillé centre les façades sur le point visé', async () => {
    const { store, options, binding, moveTo } = setupFocus(10);
    store.set({ buildingDetail: 'simple', zoneData: albiZoneData() });
    await binding.settled();
    moveTo(-200, 400);
    store.set({ buildingDetail: 'detaille' });
    await binding.settled();
    expect(options[1]!.facadeFocus).toEqual({ x: -200, y: -400 });
  });
});
