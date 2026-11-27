import { BoxGeometry, Group, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { ZoneData } from '../../data/zone/types';
import { ZONE } from '../../data/zone/zone.fixtures';
import { createStore, INITIAL_STATE, selectZone, type AppState } from '../../state';
import { bindCityView, type CityDisplay } from './bindCity';
import type { BuildCityHooks, CityGroup, CityOptions } from './buildCity';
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
