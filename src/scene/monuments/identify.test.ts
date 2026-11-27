import { describe, expect, it } from 'vitest';
import { SAINTE_CECILE_ALBI, SAINTE_CECILE_BALDAQUIN_ID, SAINTE_CECILE_ID } from './albi/sainteCecile';
import { findMonumentBuilding } from './identify';
import { monumentModels, type PlacedMonument } from './monumentModels';
import { albiBuildings, ALBI_FRAME, baldaquin, cathedrale, renamed } from './monuments.fixtures';

describe('identification des monuments', () => {
  it('reconnaît la cathédrale par son identifiant BD TOPO, et seulement elle', () => {
    const buildings = albiBuildings();
    const match = findMonumentBuilding(SAINTE_CECILE_ALBI, buildings, ALBI_FRAME);
    expect(match).toMatchObject({ method: 'identifiant', building: { id: SAINTE_CECILE_ID } });

    const models = monumentModels({ frame: ALBI_FRAME })(buildings);
    expect([...models.keys()]).toEqual([SAINTE_CECILE_ID]);
    // L'autre monument de l'échantillon (« Tour, donjon ») n'est pas pris pour la cathédrale.
    expect(buildings.some((b) => b.nature === 'Tour, donjon')).toBe(true);
  });

  it('se rabat sur la position si l’identifiant a changé (nouvelle édition)', () => {
    const buildings = albiBuildings().map((b) => (b.id === SAINTE_CECILE_ID ? renamed(b, 'BATIMENT_NOUVEAU') : b));
    const match = findMonumentBuilding(SAINTE_CECILE_ALBI, buildings, ALBI_FRAME);
    expect(match).toMatchObject({ method: 'position', building: { id: 'BATIMENT_NOUVEAU' } });
    // Sans repère, pas de repli : seul l'identifiant compte.
    expect(findMonumentBuilding(SAINTE_CECILE_ALBI, buildings, null)).toBeNull();
  });

  it('pas de faux positif : autre église ailleurs, bâtiment voisin d’une autre nature, petite église voisine', () => {
    const real = cathedrale();
    const others = albiBuildings().filter((b) => b.id !== SAINTE_CECILE_ID);
    // Même emprise, même nature, mais à 500 m : une autre église.
    const elsewhere = renamed(real, 'EGLISE_AILLEURS', 500, 0);
    expect(findMonumentBuilding(SAINTE_CECILE_ALBI, [...others, elsewhere], ALBI_FRAME)).toBeNull();
    // Au bon endroit mais « Indifférenciée » (un immeuble saisi là par erreur).
    const wrongNature = { ...renamed(real, 'IMMEUBLE'), nature: 'Indifférenciée' };
    expect(findMonumentBuilding(SAINTE_CECILE_ALBI, [...others, wrongNature], ALBI_FRAME)).toBeNull();
    // Une église de 300 m² juste à côté (chapelle) : trop petite.
    const chapel = { ...renamed(real, 'CHAPELLE'), area: 300 };
    expect(findMonumentBuilding(SAINTE_CECILE_ALBI, [...others, chapel], ALBI_FRAME)).toBeNull();
    // Aucun monument sur l'échantillon sans la cathédrale.
    expect(monumentModels({ frame: ALBI_FRAME })(others).size).toBe(0);
  });

  it('un registre vide ne remplace rien', () => {
    expect(monumentModels({ frame: ALBI_FRAME, registry: [] })(albiBuildings()).size).toBe(0);
  });

  it('absorbe le baldaquin saisi à part, mais pas les bâtiments voisins', () => {
    const buildings = albiBuildings();
    const real = cathedrale(buildings);
    const porch = baldaquin(real);
    const neighbour = renamed(porch, 'VOISIN_SUD', 0, -20); // 20 m plus au sud : une maison de la place
    const model = monumentModels({ frame: ALBI_FRAME })([...buildings, porch, neighbour]).get(SAINTE_CECILE_ID) as PlacedMonument;
    expect(model.absorbs).toEqual([SAINTE_CECILE_BALDAQUIN_ID]);

    // Même sans son identifiant, le baldaquin est absorbé car son centre est dans l'emprise du modèle.
    const unknownPorch = renamed(porch, 'PORCHE_INCONNU');
    const again = monumentModels({ frame: ALBI_FRAME })([...buildings, unknownPorch]).get(SAINTE_CECILE_ID)!;
    expect(again.absorbs).toEqual(['PORCHE_INCONNU']);
  });
});
