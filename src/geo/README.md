# src/geo

Géographie : géocodage des villes, choix de la zone, conversion des coordonnées
(WGS84 / Lambert 93) vers le repère de la scène, lecture des données IGN et OpenStreetMap.

- `communes.ts` : recherche de communes (geo.api.gouv.fr).
- `localFrame.ts` : repère local en mètres, Lambert-93, dimensions réelles d'une zone.
- `zone.ts` : zone à modéliser (logique pure, sans DOM) : limites de taille (`ZONE_LIMITS`),
  zone proposée, conversions rectangle ↔ `GeoBBox`, blocage aux limites, textes.
