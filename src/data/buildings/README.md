# src/data/buildings

Bâtiments de la BD TOPO de l'IGN, avec leurs hauteurs réelles, dans le repère local
de la zone (mètres, `x` vers l'est vrai, `y` vers le nord vrai : voir `src/geo/localFrame.ts`).

```ts
import { loadBuildings } from './data/buildings';

const { buildings, frame, stats } = await loadBuildings(zone, { signal, onProgress });
```

Module pur (ni DOM, ni three.js). Dans l'application, il est appelé par le chargement de
la zone (`src/data/zone/`), qui gère aussi le cache local.

## Fichiers

- `wfsClient.ts` : client WFS de la Géoplateforme (pagination, délai maximal, erreurs).
- `parse.ts` : objet GeoJSON IGN → `Building`.
- `geometry.ts` : anneaux, trous, multipolygones, intersection avec la zone.
- `height.ts` : hauteur et valeur de repli.
- `category.ts` : catégorie préliminaire.
- `loadBuildings.ts` : chargement complet d'une zone (`loadBuildings`, `buildingsFromFeatures`).
- `types.ts` : `Building`, `FootprintPolygon`, `BuildingCategory`…
- `batiment.fixtures.ts` : réponses WFS enregistrées au centre d'Albi, pour les tests.

## Source

Service WFS 2.0.0 gratuit et sans clé : `https://data.geopf.fr/wfs/ows`,
couche `BDTOPO_V3:batiment` (géométrie `geometrie`, MultiPolygon 3D).

- Réponse GeoJSON (`OUTPUTFORMAT=application/json`) en Lambert-93 (`SRSNAME=EPSG:2154`).
- Emprise : `BBOX=minX,minY,maxX,maxY,EPSG:2154`, calculée par `bboxToLambert93(zone)`.
- Pagination : au plus 5 000 objets par requête (`CountDefault` du service). On demande
  `COUNT=5000&STARTINDEX=0, 5000…` avec `SORTBY=cleabs` pour que les pages restent
  stables. Le total (`numberMatched`) vient avec la première page.
- `PROPERTYNAME` : seulement les attributs utiles (réponse environ 2 fois plus légère).
- Délai maximal de 30 s par page. Une réponse 429 ou 503 (débit limité) est retentée
  deux fois. Au-delà de 60 000 bâtiments, la zone est refusée (`trop-de-batiments`) :
  une zone de 6 km × 6 km à Albi en a 36 000 (mesures : `src/data/zone/README.md`).
- Erreurs : `BuildingsError` avec `kind` (`reseau`, `delai-depasse`, `service-indisponible`,
  `reponse-invalide`, `trop-de-batiments`) et un message en français ; le détail
  technique (dont le texte d'exception OGC) est dans `cause`. Une annulation par `signal`
  donne une `AbortError` (`isAbortError`).
- CORS : le service répond `Access-Control-Allow-Origin: *`. L'appel marche donc directement
  depuis le navigateur, sans proxy. Si cela changeait un jour, il suffirait d'ajouter un
  proxy `server.proxy` dans `vite.config.ts` (par exemple `/ign` → `https://data.geopf.fr`)
  et de passer `baseUrl: '/ign/wfs/ows'`.

## Normalisation

- **Identifiant** : `cleabs` IGN (« BATIMENT0000000339387174 »), sinon l'`id` de l'objet WFS.
- **Emprise** : liste plate de polygones `{ outer, holes }` en coordonnées locales. Un
  MultiPolygon donne plusieurs polygones dans **un seul** bâtiment. L'altitude des sommets
  est ignorée (la BD TOPO y met l'altitude du toit, ou -1000). Le point de fermeture est
  retiré, les doublons sont fusionnés, les anneaux dégénérés sont abandonnés. Les contours
  sont dans le sens trigonométrique et les trous dans le sens horaire.
- **Zone** : le service renvoie tout ce qui touche l'emprise Lambert-93 (un peu plus grande
  que la zone, qui est légèrement tournée dans ce repère). On garde ensuite les bâtiments
  dont l'emprise **touche** la zone. Un bâtiment à cheval sur la limite est gardé entier,
  sans être découpé.
- **États** : les bâtiments « En projet » sont écartés. Les bâtiments en service, en
  construction ou en ruine sont gardés.
- **Altitudes** (`altitudes`) : sol min/max et toit min/max IGN, `null` si absentes.
  La `hauteur` IGN va du sol à la gouttière, soit environ `roofMin − groundMin`.

## Hauteur (`height.ts`)

1. `hauteur` IGN si elle est connue et > 0 → `heightSource: 'bdtopo'`.
2. Sinon, nombre d'étages × 3 m (`FLOOR_HEIGHT_M`) → `'etages'`.
3. Sinon, 6 m (`DEFAULT_HEIGHT_M`, environ un R+1) → `'defaut'`.

`heightEstimated` vaut `true` dans les cas 2 et 3 (environ 1 % des bâtiments à Albi).

## Catégorie préliminaire (`category.ts`)

La première règle qui s'applique l'emporte (natures comparées sans accents ni casse) :

1. `nature` Eglise, Chapelle, Château, Monument, Tour, donjon, Arc de triomphe, Arène ou
   théâtre antique, Moulin à vent → **monument** ;
2. `nature` Serre, Silo, Tribune, Fort, blockhaus, casemate, ou construction légère
   → **autre** ;
3. au plus 2 étages (ou, si les étages sont inconnus, au plus 7 m de haut), avec un usage
   principal résidentiel, annexe, indifférencié ou inconnu → **maison** ;
4. sinon → **immeuble**.

Cette règle sera affinée plus tard (surface au sol, mitoyenneté, données OpenStreetMap).

## Mesures réelles (27/11/2026, depuis le navigateur)

- Centre d'Albi, 1 km × 1 km (2.1364, 43.924 → 2.1488, 43.933) : 2 189 objets reçus en
  une page (0,5 s). 2 105 bâtiments gardés : 786 maisons, 1 082 immeubles, 12 monuments
  et 225 « autre ». 34 bâtiments ont une cour intérieure. 19 hauteurs sont estimées.
- Zone de 3 km × 3 km : 17 176 objets en 4 pages (4,8 s). 16 627 bâtiments gardés.
- Cathédrale Sainte-Cécile (`BATIMENT0000000339387174`, nature « Eglise ») : **38,3 m**,
  114 m × 36 m au sol, 3 408 m². La BD TOPO décrit la cathédrale par une seule emprise,
  avec une seule hauteur (sol → gouttière de la nef). Le clocher (~78 m) n'y est pas
  distingué, et `altitude_maximale_toit` est vide. Il faudra une correction (données OSM
  `building:part` / `height`, ou une table de monuments) pour retrouver sa silhouette.
- Aucun MultiPolygon à plusieurs parties dans ces zones. Les fixtures en contiennent un,
  assemblé à partir de deux emprises réelles voisines.
