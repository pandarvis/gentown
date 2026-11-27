# src/data/zone

Chargement des données d'une zone validée : bâtiments (IGN BD TOPO), routes, eau et
végétation (OpenStreetMap), relief (IGN RGE ALTI). Les trois sources partent en
parallèle, sont gardées dans un cache local (IndexedDB) et donnent un seul `ZoneData`,
prêt pour la génération 3D.

```ts
import { loadZoneData, retryZoneSource, createZoneCache, createIndexedDbStorage } from './data/zone';

const cache = createZoneCache({ storage: createIndexedDbStorage() });
const data = await loadZoneData(zone, { signal, cache, onProgress });
data.buildings;    // BuildingsResult | null
data.osm;          // OsmData | null
data.terrain;      // Heightmap | null
data.errors.osm;   // { message (français), kind } si la source a échoué
data.attributions; // IGN, OpenStreetMap : à afficher avec les données
const fixed = await retryZoneSource(data, 'osm', { cache }); // relance une seule source
```

Dans l'application, `bindZoneLoading` (`zoneLoading.ts`) fait tout cela tout seul :
dès que `appState.zone` change, le chargement en cours est annulé, `appState.zoneData`
est remis à `null`, puis la nouvelle zone est chargée. L'avancement est dans
`appState.zoneLoad`, le résultat dans `appState.zoneData`. En développement, la console
du navigateur donne accès à `gentown.appState`, `gentown.zoneLoading` (`reload()`,
`retry(source)`) et `gentown.zoneCache` (`clear()`).

## Fichiers

- `types.ts` : `ZoneData`, `ZoneSource` (`batiments`, `osm`, `relief`), `SourceProgress`,
  `ZoneLoadState`, `DataAttribution`.
- `loadZoneData.ts` : orchestration (`loadZoneData`, `retryZoneSource`), chargeurs réels
  (`DEFAULT_ZONE_LOADERS`), traduction des erreurs (`toSourceError`).
- `cache.ts` : cache par source (`createZoneCache`), clé (`zoneCacheKey`), arrondi de
  l'emprise (`normalizeZone`), durée de validité.
- `storage.ts` : stockage clé → valeur : IndexedDB (`createIndexedDbStorage`) ou mémoire
  (`createMemoryStorage`, pour les tests).
- `serialize.ts` : forme clonable des données (`serializeSource`, `restoreSource`,
  `serializeZoneData`, `restoreZoneData`), version du format.
- `attributions.ts` : textes et liens des attributions IGN et OpenStreetMap.
- `zoneLoading.ts` : branchement sur `appState` (`bindZoneLoading`).
- `zone.fixtures.ts` : chargeurs factices pour les tests (réponses enregistrées à Albi).

## Choix

- **Un seul signal** pour les trois sources. Une annulation rompt la promesse avec une
  `AbortError` (`isAbortError`) sans attendre les chargeurs, et plus rien n'est signalé.
- **Échec partiel** : une source en échec vaut `null` et son erreur (message en français
  du module de la source, ou message de repli `UNEXPECTED_ERROR_MESSAGES`) est gardée dans
  `errors`. Les autres sources restent utilisables. `retryZoneSource` (bouton
  « Réessayer ») ne relance que cette source et reprend les autres telles quelles.
- **Emprise arrondie** au millionième de degré (≈ 10 cm) avant tout chargement : le repère
  local, les chargeurs et la clé du cache utilisent la même emprise. `ZoneData.zone` peut
  donc différer de `appState.zone` au-delà de la 6e décimale.
- **Cache par source**, clé `zone:<source>:v<version>:<ouest>,<sud>,<est>,<nord>`
  (6 décimales). Une source en échec n'est pas mise en cache. Validité de 30 jours
  (`ZONE_CACHE_MAX_AGE_MS`, option `maxAgeMs`) : une entrée plus ancienne, d'une autre
  version ou illisible est ignorée et effacée à la lecture. « Recharger les données »
  (`refresh: true`) ignore le cache puis le met à jour. Une panne d'IndexedDB (navigation
  privée, quota) n'empêche jamais le chargement : elle est seulement signalée en console.
- **Version du format** (`ZONE_DATA_FORMAT_VERSION`) : à augmenter dès que la forme ou le
  calcul des bâtiments, des données OSM ou du relief change.
- **Relief** : les altitudes sont stockées en `Float32Array` (l'algorithme de clonage
  d'IndexedDB le conserve, `NaN` compris). La restauration recrée la `Heightmap` avec
  `createHeightmap` (`heightAt`, altitudes extrêmes) et accepte aussi un `ArrayBuffer`, une
  autre vue binaire ou un tableau (`null` → `NaN`).
- **Bâtiments** : le repère local n'est pas stocké (il contient des fonctions) ; il est
  recréé à partir de l'emprise.

## Mesures réelles (27/11/2026, Chrome, depuis `npm run dev`)

| Zone                                                    | 1er chargement | 2e (cache) | Requêtes au 2e |
| ------------------------------------------------------- | -------------- | ---------- | -------------- |
| Zone proposée au centre d'Albi (1 km × 1 km)            | 12,0 s         | 28 ms      | 0              |
| Centre historique (2.1364, 43.924 → 2.1488, 43.933)     | 9,2 s          | 23 ms      | 0              |
| Même zone, après rechargement de la page                | —              | 23 ms      | 0              |

Bâtiments et relief arrivent en environ 1 s ; le reste du temps est celui d'Overpass
(l'instance principale a répondu 502, l'instance de secours a répondu ensuite). Centre
historique : 2 105 bâtiments, 1 028 objets OSM, relief de 201 × 202 nœuds.

## Grandes zones : mesures de 3 à 6 km de côté (27/11/2026)

Mesures faites pour relever la taille maximale d'une zone de 3 km à **6 km** de côté
(`ZONE_LIMITS`, `src/geo/zone.ts`). Chrome 158, `npm run dev`, NVIDIA RTX 2080, fenêtre
1400 × 850. Zones carrées centrées sur le centre d'Albi (2.1426, 43.9285), sans cache, les
trois sources demandées l'une après l'autre (pour mesurer chacune ; dans l'application,
elles partent en parallèle, la durée totale est donc celle de la plus lente).

### Chargement par source (sans cache)

| Côté | Bâtiments (BD TOPO, WFS) | Relief (RGE ALTI, WMS) | Routes, eau, végétation (Overpass) |
| ---- | ------------------------ | ---------------------- | ---------------------------------- |
| 3 km | 17 215 reçus, 16 672 gardés ; 4 pages, 13,5 Mo ; 3,0 s | 603 × 603 nœuds au pas de 5 m ; 1 tuile, 1,5 Mo ; 1,9 s | 3 448 objets ; 1 requête, 1,8 Mo ; 40,5 s |
| 4 km | 24 234 reçus, 23 602 gardés ; 5 pages, 18,9 Mo ; 5,0 s | 803 × 803 ; 1 tuile, 2,6 Mo ; 5,4 s | 5 330 objets ; 1 requête, 2,9 Mo ; 45,8 s |
| 5 km | 31 487 reçus, 30 882 gardés ; 7 pages, 24,5 Mo ; 6,7 s | 1 003 × 1 003 ; 1 tuile, 4,1 Mo ; 4,9 s | 6 959 objets ; 2 requêtes (502 puis secours), 4,0 Mo ; 14,4 s |
| 6 km | 36 089 reçus, 35 610 gardés ; 8 pages, 28,1 Mo ; 8,1 s | 1 203 × 1 203 ; 1 tuile, 5,9 Mo ; 6,2 s | 8 212 objets ; 1 requête, 4,9 Mo ; 43,7 s |

- **Overpass** décide de la durée : 15 à 45 s quelle que soit la taille (attente et
  traitement côté serveur), avec des 502 / 504 passagers. Au premier essai à 4 km, les deux
  instances ont répondu 502 et 504 en moins d'une seconde ; le même essai a réussi une
  minute plus tard. Aucune requête n'a été refusée pour sa taille, jusqu'à 6 km.
- **Découpage Overpass** (`src/data/osm/split.ts`), essayé en vrai à 6 km en simulant un
  refus de la zone entière : 4 parties de 3 km l'une après l'autre, 5,2 Mo, **127 s**
  (une partie a eu un 502, l'instance de secours a répondu). Le résultat est identique à
  celui de la requête unique : 6 290 routes, 84 objets d'eau (relation du Tarn entière,
  îlots compris), 1 838 objets de végétation, aucun objet en plus ni en moins. Le
  découpage est donc gardé en secours : seulement quand la zone entière est trop lourde
  ou trop longue.
- **WFS** : pages de 5 000 objets d'environ 1 s chacune, bien sous le délai de 30 s par
  page ; l'avancement « 12 000 trouvés sur 36 089 » reste lisible. La limite de
  60 000 bâtiments (`DEFAULT_MAX_FEATURES`) est gardée : 6 km à Albi en utilisent 59 %.
- **RGE ALTI** : 6 km au pas de 5 m tiennent toujours en une seule tuile ; le pas de 5 m
  est gardé jusqu'à 6 km (`terrainStepFor`, `src/data/terrain/README.md`).

### Cache local (IndexedDB) et 3D (depuis le cache)

| Côté | Cache IndexedDB | Triangles | Construction | Images / s (vue du ciel, rotation comprise) |
| ---- | --------------- | --------- | ------------ | ------------------------------------------- |
| 3 km | — | 471 762 (734 000 dessinés avec les ombres) | 750 ms | 60 |
| 4 km | 7,5 Mo | 720 523 (1,09 million dessinés) | 1,15 s | 60 |
| 5 km | 10,4 Mo | 1 021 894 (1,50 million dessinés) | 1,67 s | 60 |
| 6 km | 13,2 Mo | 1 339 596 (1,89 million dessinés) | 2,10 s | 60 |

Cache : hausse de `navigator.storage.estimate()` après l'écriture des trois sources
(Chrome compresse ; formes sérialisées à 6 km : bâtiments 17,6 Mo, OSM 2,7 Mo, relief
5,8 Mo). À 6 km, les triangles se répartissent ainsi : maisons 337 000, relief 309 000,
routes 261 000, végétation 259 000, immeubles 162 000.

60 images / s est la limite de l'écran : la carte graphique n'est pas le facteur limitant
jusqu'à 6 km, le maillage n'a donc pas été simplifié pour les grandes zones.

### Essai complet par l'interface, à la taille maximale

Zone tracée sur la carte jusqu'au blocage : 6 000 m × 5 944 m au nord-est du centre
(2.126073, 43.9245 → 2.20082, 43.977993). Premier chargement sans erreur en 11,3 s
(Overpass rapide ce jour-là), 37,5 s avec « Recharger les données » ; 28 457 bâtiments,
6 358 objets OSM, relief de 1,43 million de nœuds. Ville : 1 572 953 triangles (dont
638 000 de végétation, les bois au nord), construite en 4,0 s dans l'application ; 60
images / s en vue du ciel (rotation) comme en vue piéton (en marchant).

### Choix de la limite : 6 km

Rien ne casse à 6 km : chargement fiable (les pannes vues sont des pannes passagères
d'Overpass, déjà rattrapées par l'instance de secours), 13 Mo de cache, construction en
2 à 4 s, 60 images / s. 5 km n'aurait rien apporté en fiabilité : la durée d'Overpass ne
dépend presque pas de la taille. 6 km donne quatre fois la surface de 3 km.
