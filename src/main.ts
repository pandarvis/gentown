import { createViewer } from './scene/viewer';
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
