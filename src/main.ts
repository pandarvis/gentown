import { bindZoneLoading, createIndexedDbStorage, createZoneCache } from './data/zone';
import { completeCommune, searchCommunes } from './geo/communes';
import { createViewer } from './scene/viewer';
import { appState, selectCommune } from './state';
import { mountCommuneSearch } from './ui/communeSearch';
import { showMessage } from './ui/message';
import { mountZoneLoadPanel } from './ui/zoneLoadPanel';
import { mountZoneMap } from './ui/zoneMap';

const container = document.querySelector<HTMLElement>('#app');
if (!container) {
  throw new Error('Élément #app introuvable dans index.html.');
}

try {
  createViewer(container);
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

// En développement seulement : l'état est lisible depuis la console du navigateur
// (par exemple `gentown.appState.get().zoneData`).
if (import.meta.env.DEV) {
  Object.assign(window, { gentown: { appState, zoneLoading, zoneCache } });
}
