import { describe, expect, it } from 'vitest';
import type { Building } from '../../data/buildings';
import { BERBIE_ALBI, BERBIE_DONJON_ID, BERBIE_ID, BERBIE_TOUR_RIVIERE_ID } from './albi/berbie';
import { SAINT_SALVI_ALBI, SAINT_SALVI_ID, SAINT_SALVI_NORTH_AISLE_ID } from './albi/saintSalvi';
import { SAINTE_CECILE_ALBI, SAINTE_CECILE_ID } from './albi/sainteCecile';
import { findMonumentBuilding } from './identify';
import { monumentModels, type PlacedMonument } from './monumentModels';
import { MONUMENTS } from './registry';
import { albiMonumentsBuildings, ALBI_FRAME, byId, renamed } from './monuments.fixtures';

/** Chapelle et annexes « Eglise » accolées au flanc nord de la cathédrale, entre elle et la Berbie. */
const CATHEDRAL_ANNEXES = [
  'BATIMENT0000000339387173',
  'BATIMENT0000000339384980',
  'BATIMENT0000000339384982',
  'BATIMENT0000000339384983',
  'BATIMENT0000000339384984',
];

/** Bâtiments voisins du donjon de la Berbie, côté place Sainte-Cécile. */
const BERBIE_NEIGHBOURS = [
  'BATIMENT0000000339386907',
  'BATIMENT0000000339386801',
  'BATIMENT0000000339384251',
  'BATIMENT0000000339384252',
  'BATIMENT0000000339385000',
  'BATIMENT0000000339385001',
  'BATIMENT0000000339385002',
];

function models(buildings: readonly Building[]): Map<string, PlacedMonument> {
  return monumentModels({ frame: ALBI_FRAME })(buildings) as Map<string, PlacedMonument>;
}

describe('identification des monuments d’Albi (cathédrale, Berbie, Saint-Salvi)', () => {
  it('le registre contient les trois monuments, la cathédrale en premier', () => {
    expect(MONUMENTS.map((m) => m.key)).toEqual(['albi-sainte-cecile', 'albi-berbie', 'albi-saint-salvi']);
  });

  it('chacun reconnaît son bâtiment par son identifiant, et seulement le sien', () => {
    const found = models(albiMonumentsBuildings());
    expect(Object.fromEntries([...found].map(([id, m]) => [id, m.key]))).toEqual({
      [SAINTE_CECILE_ID]: 'albi-sainte-cecile',
      [BERBIE_ID]: 'albi-berbie',
      [SAINT_SALVI_ID]: 'albi-saint-salvi',
    });
    for (const model of found.values()) expect(model.method).toBe('identifiant');
  });

  it('nouvelle édition (tous les identifiants changés) : le repli par position rend à chacun le sien', () => {
    const buildings = albiMonumentsBuildings().map((b) => renamed(b, `NOUVEAU_${b.id}`));
    const found = models(buildings);
    expect(Object.fromEntries([...found].map(([id, m]) => [id, [m.key, m.method]]))).toEqual({
      [`NOUVEAU_${SAINTE_CECILE_ID}`]: ['albi-sainte-cecile', 'position'],
      [`NOUVEAU_${BERBIE_ID}`]: ['albi-berbie', 'position'],
      [`NOUVEAU_${SAINT_SALVI_ID}`]: ['albi-saint-salvi', 'position'],
    });
  });

  it('la Berbie ne prend pas la cathédrale voisine, ni la cathédrale la Berbie', () => {
    const all = albiMonumentsBuildings();
    // Sans le palais : la Berbie ne se rabat ni sur la cathédrale (« Eglise ») ni sur le donjon (trop petit, « Indifférenciée »).
    const withoutPalace = all.filter((b) => b.id !== BERBIE_ID);
    expect(findMonumentBuilding(BERBIE_ALBI, withoutPalace, ALBI_FRAME)).toBeNull();
    // Sans la cathédrale : elle ne se rabat ni sur le palais (« Château »), ni sur ses chapelles accolées (trop petites), ni sur Saint-Salvi (trop loin).
    const withoutCathedral = all.filter((b) => b.id !== SAINTE_CECILE_ID);
    expect(findMonumentBuilding(SAINTE_CECILE_ALBI, withoutCathedral, ALBI_FRAME)).toBeNull();
    // Même en position de repli, aucune ne prend le bâtiment de l'autre.
    const renamedAll = all.map((b) => renamed(b, `NOUVEAU_${b.id}`));
    expect(findMonumentBuilding(BERBIE_ALBI, renamedAll, ALBI_FRAME)?.building.id).toBe(`NOUVEAU_${BERBIE_ID}`);
    expect(findMonumentBuilding(SAINTE_CECILE_ALBI, renamedAll, ALBI_FRAME)?.building.id).toBe(`NOUVEAU_${SAINTE_CECILE_ID}`);
  });

  it('Saint-Salvi ne se rabat pas sur une autre église (chapelles de la cathédrale, cathédrale)', () => {
    const withoutSalvi = albiMonumentsBuildings().filter((b) => b.id !== SAINT_SALVI_ID);
    expect(findMonumentBuilding(SAINT_SALVI_ALBI, withoutSalvi, ALBI_FRAME)).toBeNull();
    // La même église déplacée de 300 m : hors du rayon de repli.
    const real = byId(albiMonumentsBuildings(), SAINT_SALVI_ID);
    expect(findMonumentBuilding(SAINT_SALVI_ALBI, [...withoutSalvi, renamed(real, 'AILLEURS', 0, 300)], ALBI_FRAME)).toBeNull();
  });

  it('absorptions sans empiètement : chacun ne remplace que ses parties saisies à part', () => {
    const found = models(albiMonumentsBuildings());
    expect(found.get(SAINTE_CECILE_ID)!.absorbs).toEqual([]);
    expect([...found.get(BERBIE_ID)!.absorbs!].sort()).toEqual([BERBIE_TOUR_RIVIERE_ID, BERBIE_DONJON_ID].sort());
    expect(found.get(SAINT_SALVI_ID)!.absorbs).toEqual([SAINT_SALVI_NORTH_AISLE_ID]);
    const absorbed = [...found.values()].flatMap((m) => m.absorbs ?? []);
    for (const id of [...CATHEDRAL_ANNEXES, ...BERBIE_NEIGHBOURS]) expect(absorbed).not.toContain(id);
  });
});
