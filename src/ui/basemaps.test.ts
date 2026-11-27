import { describe, expect, it } from 'vitest';
import { BASEMAPS, OPENSTREETMAP, PHOTOS_IGN, PLAN_IGN, ignWmtsUrl } from './basemaps';

describe('fonds de carte', () => {
  it('construit l’URL WMTS de la Géoplateforme au format Leaflet', () => {
    expect(ignWmtsUrl('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png')).toBe(
      'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0' +
        '&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM' +
        '&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/png',
    );
  });

  it('affiche le Plan IGN par défaut, puis les photos aériennes et OpenStreetMap', () => {
    expect(BASEMAPS).toEqual([PLAN_IGN, PHOTOS_IGN, OPENSTREETMAP]);
    expect(PHOTOS_IGN.url).toContain('LAYER=ORTHOIMAGERY.ORTHOPHOTOS');
    expect(PHOTOS_IGN.url).toContain('FORMAT=image/jpeg');
  });

  it('cite les sources de chaque fond, sans clé d’API', () => {
    for (const basemap of BASEMAPS) {
      expect(basemap.url).toMatch(/^https:\/\//);
      expect(basemap.url).not.toMatch(/apikey|key=|token/i);
      expect(basemap.attribution.length).toBeGreaterThan(0);
    }
    expect(PLAN_IGN.attribution).toContain('IGN');
    expect(OPENSTREETMAP.attribution).toContain('https://www.openstreetmap.org/copyright');
  });
});
