# src/data/terrain

Relief du terrain d'après le RGE ALTI de l'IGN (modèle numérique de terrain, sol nu),
sous forme de grille d'altitudes alignée sur le repère local de la zone.

```ts
import { fetchHeightmap } from './data/terrain';

const map = await fetchHeightmap(zone, { signal }); // zone : GeoBBox
map.heightAt(x, y); // altitude (m) en un point local, interpolation bilinéaire
```

- `rgeAlti.ts` : `fetchHeightmap`, choix du pas (`terrainStepFor`), constantes réglables (`TERRAIN_STEP_M` = 5 m,
  `TERRAIN_TILE_SIZE_PX`, `TERRAIN_TIMEOUT_MS`…).
- `heightmap.ts` : type `Heightmap` (grille de nœuds, ligne 0 au nord, `NaN` = pas de donnée).
- `raster.ts` : grille source Lambert-93, découpage en tuiles, recollage, interpolation.
- `bil.ts` : décodage du BIL flottant 32 bits du service.
- `errors.ts` : `TerrainError` et ses messages en français.

## Source

WMS raster de la Géoplateforme, gratuit et sans clé : `https://data.geopf.fr/wms-r`,
couche `ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES`, `FORMAT=image/x-bil;bits=32`,
`CRS=EPSG:2154`. Constaté en novembre 2026 :

| Point vérifié            | Constat                                               |
| ------------------------ | ----------------------------------------------------- |
| Format                   | flottants 32 bits sans en-tête, une bande             |
| Ordre des octets         | petit-boutiste                                         |
| Ordre des lignes         | du nord vers le sud (recoupé avec le service REST)    |
| Pas de donnée            | −99 999 (mer, hors de France)                         |
| Taille maximale d'image  | 5 010 × 5 010 pixels                                  |
| CORS                     | `Access-Control-Allow-Origin: *`                      |

Une zone de 3 km × 3 km au pas de 5 m tient en une seule image (≈ 610 × 610 pixels,
1,5 Mo, moins d'une seconde). Au-delà de `TERRAIN_TILE_SIZE_PX` pixels de côté, la grille
est découpée en tuiles demandées l'une après l'autre, puis recollée.

## Pas du relief selon la taille de la zone (`terrainStepFor`)

Sans `step` imposé, `fetchHeightmap` prend le plus fin des pas `TERRAIN_STEPS_M`
(5 m, 10 m, 20 m) dont la grille de nœuds tient dans `TERRAIN_MAX_NODES` = 1,5 million de
nœuds (≈ 6 Mo de flottants à télécharger puis à garder dans le cache local) :

| Côté de la zone        | Pas   | Nœuds (zone carrée)       |
| ---------------------- | ----- | ------------------------- |
| jusqu'à ≈ 6,1 km       | 5 m   | jusqu'à 1 203 × 1 203 à 6 km |
| de ≈ 6,1 km à ≈ 12 km  | 10 m  | ≤ 1,5 million             |
| au-delà                | 20 m  | —                         |

Toutes les zones permises aujourd'hui (au plus 6 km, `ZONE_LIMITS`) gardent donc le pas
de 5 m : mesuré à Albi le 27/11/2026, une zone de 6 km × 6 km fait 1 203 × 1 203 nœuds,
une seule tuile, 5,9 Mo, 6,2 s (4 km : 2,6 Mo, 5,4 s ; 5 km : 4,1 Mo, 4,9 s). Le pas plus
large ne sert que si la taille maximale est encore relevée. Le maillage du terrain
(`src/scene/terrain/`) ne dépend pas de ce pas : il échantillonne le relief à son propre
pas fin (5 m), par interpolation.
