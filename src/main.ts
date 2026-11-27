import { completeCommune, searchCommunes } from './geo/communes';
import { createViewer } from './scene/viewer';
import { appState } from './state';
import { mountCommuneSearch } from './ui/communeSearch';
import { showMessage } from './ui/message';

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
    appState.set({ commune: await completeCommune(commune, { signal }) });
  },
});
