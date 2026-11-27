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
