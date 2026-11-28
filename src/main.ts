import { bindZoneLoading, createIndexedDbStorage, createZoneCache } from './data/zone';
import { completeCommune, searchCommunes } from './geo/communes';
import { bindCityView } from './scene/city';
import { createViewer, type Viewer } from './scene/viewer';
import { appState, selectCommune } from './state';
import { mountCommuneSearch } from './ui/communeSearch';
import { mountFramingPanel } from './ui/framingPanel';
import { showMessage } from './ui/message';
import { mountNavigationPanel } from './ui/navigationPanel';
import { readBuildingDetail } from './ui/navigationPanelModel';
import { mountZoneLoadPanel } from './ui/zoneLoadPanel';
import { mountZoneMap } from './ui/zoneMap';

function storageOrNull(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const container = document.querySelector<HTMLElement>('#app');
if (!container) {
  throw new Error('Élément #app introuvable dans index.html.');
}

let viewer: Viewer | null = null;
try {
  viewer = createViewer(container);
} catch (error) {
  console.error(error);
  showMessage(
    container,
    "Impossible d'afficher la vue 3D : ce navigateur ne prend peut-être pas en charge WebGL.",
  );
}

// Recherche de commune, par-dessus la vue (hors de #app, que showMessage remplace).
mountCommuneSearch(document.body, {
  store: appState,
  search: (query, signal) => searchCommunes(query, { signal }),
  choose: async (commune, signal) => {
    // On récupère le contour officiel ; à défaut, la commune reste utilisable sans lui.
    // Une autre commune efface la zone choisie pour la précédente.
    selectCommune(appState, await completeCommune(commune, { signal }));
  },
});

// Carte 2D : s'ouvre quand une commune est choisie, pour tracer la zone à modéliser.
mountZoneMap(document.body, { store: appState });

// Données de la zone : chargées dès qu'une zone est validée (cache local IndexedDB
// d'abord, 30 jours), résultat dans `appState.zoneData`, progression dans `appState.zoneLoad`.
const zoneCache =
  typeof indexedDB === 'undefined' ? null : createZoneCache({ storage: createIndexedDbStorage() });
const zoneLoading = bindZoneLoading({ store: appState, cache: zoneCache });
mountZoneLoadPanel(document.body, {
  store: appState,
  onRetry: (source) => zoneLoading.retry(source),
  onReload: () => zoneLoading.reload(),
});

// Ville 3D : construite dès que les données de la zone arrivent (« Construction de la
// ville… » dans le panneau), affichée et cadrée dans la vue ; remplacée (mémoire libérée)
// quand la zone ou la commune change.
// Niveau de détail des bâtiments (« Simple » / « Détaillé », panneau de navigation) : retenu
// dans `localStorage` ; en changer reconstruit la ville sans recharger les données.
appState.set({ buildingDetail: readBuildingDetail(storageOrNull()) });
const cityView = bindCityView({ store: appState, display: viewer });

// Navigation : vue du ciel et vue piéton. L'état courant est recopié dans
// `appState.navigation` ; le panneau (en bas au centre) pilote la navigation de la vue.
if (viewer) {
  const navigation = viewer.navigation;
  appState.set({ navigation: navigation.state() });
  navigation.subscribe((navigationState) => appState.set({ navigation: navigationState }));
  mountNavigationPanel(document.body, { store: appState, navigation });
  // Mode « Cadrer » : cadre de la pièce, format, projection, validation (`appState.exportFrame`),
  // vues enregistrées (`localStorage`, par zone).
  mountFramingPanel(document.body, { store: appState, viewer });
}

// En développement seulement : l'état est lisible depuis la console du navigateur
// (par exemple `gentown.appState.get().zoneData`, `gentown.viewer.renderInfo()`).
if (import.meta.env.DEV) {
  Object.assign(window, { gentown: { appState, zoneLoading, zoneCache, viewer, cityView } });
}
