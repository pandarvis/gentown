# src/data/osm

Routes, eau et végétation d'une zone, lues dans OpenStreetMap par l'API Overpass
(gratuite, sans clé), rendues dans le repère local en mètres (`src/geo/localFrame.ts`)
et découpées à la limite de la zone.

```ts
import { loadOsmData, OSM_ATTRIBUTION_HTML } from './data/osm';

const osm = await loadOsmData(zone); // zone : GeoBBox
osm.roads;      // OsmRoad[]       catégorie « route »
osm.water;      // OsmWater[]      catégorie « eau » (surfaces et lignes)
osm.vegetation; // OsmVegetation[] catégorie « vegetation » (surfaces et arbres)
osm.warnings;   // anomalies non bloquantes, en français
```

Afficher `OSM_ATTRIBUTION` (ou `OSM_ATTRIBUTION_HTML`) partout où ces données
apparaissent : c'est la condition de la licence ODbL.

## Fichiers

- `overpass.ts` : requête Overpass (`buildOverpassQuery`) et client (`fetchOverpass`),
  erreurs `OsmError` avec message en français.
- `split.ts` : grandes zones : découpage en parties (`splitBBox`), fusion des réponses
  (`mergeOverpassResponses`), requête de toute la zone (`fetchOverpassZone`).
- `tags.ts` : lecture des étiquettes : catégorie, type, largeurs estimées (`ROAD_WIDTHS`).
- `multipolygon.ts` : recoud les anneaux des relations multipolygones.
- `geometry.ts` : aires, découpe des lignes et des surfaces au rectangle de la zone.
- `osmData.ts` : `buildOsmData` (réponse → objets normalisés, pur) et `loadOsmData`.
- `types.ts` : types exportés (`OsmRoad`, `OsmWater`, `OsmVegetation`…).
- `overpass.fixtures.ts` : réponses Overpass enregistrées pour les tests (sans réseau).

## Choix

- **Une requête par zone**, en POST `application/x-www-form-urlencoded` sans
  en-tête personnalisé : requête CORS « simple », sans pré-vol. Instance principale
  `overpass-api.de`, puis une seule tentative sur l'instance de secours
  (`OVERPASS_FALLBACK_URL`, ou `endpoints` en option). Jamais de relance en boucle.
- **Grandes zones** (plus de 3 km de côté, `split.ts`) : on essaie d'abord la zone entière.
  Si elle est trop lourde (réponse tronquée) ou trop longue (délai dépassé), on n'essaie
  pas l'instance de secours avec la même requête (`giveUpOn`) : la zone est découpée en
  parties d'au plus `OVERPASS_PART_MAX_SIDE_M` = 3 km de côté (`splitBBox` ; 6 km → 4
  parties), demandées l'une après l'autre avec une pause de 2 s, chacune avec son
  instance de secours. L'avancement est donné par partie (« partie 2 sur 4 »). Les
  réponses sont fusionnées (`mergeOverpassResponses`) avant la lecture : chaque nœud,
  chemin et relation une seule fois, la copie avec étiquettes l'emporte sur celle de
  `out skel`. Comme chaque partie renvoie les chemins complets des multipolygones qu'elle
  touche, le Tarn reste un seul multipolygone, îlots compris. Une partie en échec fait
  échouer la source (avec toutes les tentatives dans `attempts`) : pas de ville à trous.
  Les autres pannes de la zone entière (serveur surchargé, trop de demandes, réseau) ne
  déclenchent pas de découpage : multiplier les requêtes n'y changerait rien.
  Mesures (Albi, 6 km) : une requête 44 s, quatre parties 127 s, même résultat
  (`src/data/zone/README.md`).
- **Erreurs** : 429 → « trop de demandes, attendez… » (avec le délai `Retry-After` s'il
  est donné) ; 502/503/504 → serveur surchargé ; délai dépassé côté navigateur ;
  réponse tronquée par le serveur (`remark: runtime error`) → zone trop lourde.
- **Géométrie complète** (`out body; >; out skel qt;`) : les chemins membres d'un
  multipolygone sont renvoyés en entier, même hors zone, pour pouvoir refermer les anneaux.
- **Orientation des anneaux** par imbrication, pas par les rôles `outer`/`inner`
  (souvent faux). Exception : un anneau fait uniquement de chemins `inner` qui n'est dans
  aucun extérieur est ignoré (extérieur manquant : l'îlot ne doit pas devenir de l'eau).
- **Découpe** au rectangle `localBounds(frame)` (Weiler-Atherton simplifié, voir
  `geometry.ts`) : pas d'arête de largeur nulle le long du bord, et un objet coupé en
  plusieurs morceaux donne plusieurs objets avec le même `osmId`.
- **Largeurs** : `width` si lisible (« 3,5 », « 4 m », pieds), sinon `lanes` × 3,25 m,
  sinon la table `ROAD_WIDTHS` par type de voie (`WATERWAY_WIDTHS` pour les cours d'eau).
- **Non retenu pour l'instant** : places piétonnes saisies en surface (`highway=*` +
  `area=yes`), ascenseurs, voies en projet ou en chantier.
