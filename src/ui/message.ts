/** Affiche un message plein écran dans le conteneur (par exemple quand WebGL manque). */
export function showMessage(container: HTMLElement, text: string): void {
  const box = document.createElement('p');
  box.className = 'app-message';
  box.textContent = text;
  container.replaceChildren(box);
}
