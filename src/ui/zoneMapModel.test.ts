import { describe, expect, it } from 'vitest';
import { zoneAround } from '../geo/zone';
import type { GeoBBox } from '../geo/types';
import { ZONE_PANEL_TEXTS, limitsText, zonePanelState } from './zoneMapModel';

const NBSP = String.fromCharCode(0x00a0);
const CATHEDRALE = { lon: 2.142778, lat: 43.928611 };

describe('zonePanelState', () => {
  it('affiche les dimensions d’une zone valide et rappelle les limites', () => {
    const state = zonePanelState(zoneAround(CATHEDRALE, 1_000, 800));
    expect(state.dimensions).toEqual({
      width: `1${NBSP}000${NBSP}m`,
      height: `800${NBSP}m`,
      area: `800${NBSP}000${NBSP}m² (80${NBSP}ha)`,
    });
    expect(state.canValidate).toBe(true);
    expect(state.messageKind).toBe('info');
    expect(state.message).toBe(limitsText());
    expect(limitsText()).toBe(`Taille permise : de 100${NBSP}m à 3${NBSP}km de côté.`);
  });

  it('signale une zone corrigée par les limites, qui reste valable', () => {
    const state = zonePanelState(zoneAround(CATHEDRALE, 3_000, 3_000), 'reduite');
    expect(state.canValidate).toBe(true);
    expect(state.messageKind).toBe('warning');
    expect(state.message).toContain('Taille maximale atteinte');
  });

  it('empêche de valider une zone trop grande, en montrant quand même ses dimensions', () => {
    const state = zonePanelState(zoneAround(CATHEDRALE, 4_000, 1_000));
    expect(state.canValidate).toBe(false);
    expect(state.messageKind).toBe('error');
    expect(state.message).toContain('trop grande');
    expect(state.dimensions?.width).toBe(`4${NBSP}000${NBSP}m`);
  });

  it('empêche de valider une zone hors de France métropolitaine', () => {
    const reunion: GeoBBox = { west: 55.44, south: -20.89, east: 55.46, north: -20.87 };
    const state = zonePanelState(reunion);
    expect(state.canValidate).toBe(false);
    expect(state.dimensions).toBeNull();
    expect(state.message).toContain('France métropolitaine');
  });

  it('invite à tracer une zone quand il n’y en a pas', () => {
    const state = zonePanelState(null);
    expect(state).toEqual({ dimensions: null, message: ZONE_PANEL_TEXTS.noZone, messageKind: 'info', canValidate: false });
  });
});
