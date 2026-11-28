import type { NavigationController } from '../scene/navigation/controller';
import type { AppState, Store } from '../state';
import { framingButtonView } from './framingPanelModel';
import {
  buildingDetailView,
  compassView,
  helpLines,
  NAVIGATION_TEXTS as T,
  navigationPanelView,
  readHelpHidden,
  writeBuildingDetail,
  writeHelpHidden,
} from './navigationPanelModel';

export interface NavigationPanelOptions {
  readonly store: Store<AppState>;
  readonly navigation: NavigationController;
  /** Stockage où retenir l'aide masquée et le niveau de détail (par défaut `localStorage`). */
  readonly storage?: Storage | null;
}

export interface NavigationPanelHandle {
  dispose(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, text: string, title?: string): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  if (title) node.title = title;
  return node;
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Rose des vents : une flèche rouge vers le nord et la lettre N. */
function compassIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '-20 -20 40 40');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('nav-compass__rose');
  const ring = document.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('r', '17');
  ring.setAttribute('class', 'nav-compass__ring');
  const north = document.createElementNS(SVG_NS, 'path');
  north.setAttribute('d', 'M0 -14 L5 1 L-5 1 Z');
  north.setAttribute('class', 'nav-compass__north');
  const south = document.createElementNS(SVG_NS, 'path');
  south.setAttribute('d', 'M0 14 L5 1 L-5 1 Z');
  south.setAttribute('class', 'nav-compass__south');
  const letter = document.createElementNS(SVG_NS, 'text');
  letter.setAttribute('x', '0');
  letter.setAttribute('y', '-15.5');
  letter.setAttribute('class', 'nav-compass__letter');
  letter.textContent = 'N';
  svg.append(ring, south, north, letter);
  return svg;
}

/**
 * Panneau de navigation, en bas au centre de la vue 3D : « Vue du ciel » / « Vue piéton »,
 * « Recentrer », « Plus vite » (vue piéton), indicateur du nord (cliquable : regarder
 * vers le nord) et aide des commandes en français, masquable (retenu d'une visite à
 * l'autre). Un message bref s'affiche quand on ne peut pas se poser à l'endroit visé.
 */
export function mountNavigationPanel(parent: HTMLElement, options: NavigationPanelOptions): NavigationPanelHandle {
  const { store, navigation } = options;
  const storage = options.storage === undefined ? defaultStorage() : options.storage;

  const bar = el('nav', 'nav-bar');
  bar.setAttribute('aria-label', T.panel);
  // Le clavier reste à la navigation quand le focus est sur un de ces boutons.
  bar.dataset.navigationKeys = '';

  const modes = el('div', 'nav-bar__modes');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', T.modes);
  const sky = button('nav-bar__mode', T.sky, T.skyTitle);
  const walk = button('nav-bar__mode', T.walk, T.walkTitle);
  modes.append(sky, walk);

  const recenter = button('nav-bar__button', T.recenter, T.recenterTitle);
  // Mode « Cadrer » (`framingPanel.ts`) : ouvre et ferme le cadre de la pièce.
  const framing = button('nav-bar__button nav-bar__frame', '');
  const fastLabel = el('label', 'nav-bar__fast');
  fastLabel.title = T.fastTitle;
  const fast = el('input', 'nav-bar__fast-input');
  fast.type = 'checkbox';
  fastLabel.append(fast, ` ${T.fast}`);

  const compass = button('nav-compass', '', T.northTitle);
  const rose = compassIcon();
  compass.append(rose);

  const helpToggle = button('nav-bar__button nav-bar__help-toggle', '?');
  helpToggle.setAttribute('aria-controls', 'nav-help');

  // Quarts de tour (option de la navigation, désactivée par défaut) : deux boutons.
  const turns = el('div', 'nav-bar__turns');
  turns.setAttribute('role', 'group');
  turns.setAttribute('aria-label', T.turns);
  const turnLeft = button('nav-bar__button nav-bar__turn', T.turnLeft, T.turnLeftTitle);
  const turnRight = button('nav-bar__button nav-bar__turn', T.turnRight, T.turnRightTitle);
  turnLeft.setAttribute('aria-label', T.turnLeftTitle);
  turnRight.setAttribute('aria-label', T.turnRightTitle);
  turns.append(turnLeft, turnRight);

  // Niveau de détail des bâtiments (`appState.buildingDetail`) : la ville est reconstruite.
  const detail = el('div', 'nav-bar__modes nav-bar__detail');
  detail.setAttribute('role', 'group');
  detail.setAttribute('aria-label', T.detailGroup);
  detail.title = T.detailGroup;
  const detailLabel = el('span', 'nav-bar__detail-label', T.detail);
  detailLabel.setAttribute('aria-hidden', 'true');
  const simple = button('nav-bar__mode', T.detailSimple, T.detailSimpleTitle);
  const detailed = button('nav-bar__mode', T.detailDetailed, T.detailDetailedTitle);
  detail.append(detailLabel, simple, detailed);

  bar.append(modes, recenter, framing, fastLabel, ...(navigation.quarterTurns ? [turns] : []), detail, compass, helpToggle);

  const help = el('aside', 'nav-help');
  help.id = 'nav-help';
  help.dataset.navigationKeys = '';
  const helpHeader = el('div', 'nav-help__header');
  const helpTitle = el('h2', 'nav-help__title');
  const helpClose = button('nav-help__close', '×', T.helpHide);
  helpClose.setAttribute('aria-label', T.helpHide);
  helpHeader.append(helpTitle, helpClose);
  const helpList = el('dl', 'nav-help__list');
  help.append(helpHeader, helpList);

  const noticeLine = el('p', 'nav-notice');
  noticeLine.setAttribute('role', 'status');
  noticeLine.setAttribute('aria-live', 'polite');
  noticeLine.hidden = true;

  parent.append(help, noticeLine, bar);

  let helpHidden = readHelpHidden(storage);
  let shownMode: string | null = null;

  const render = (): void => {
    const view = navigationPanelView(store.get().navigation, navigation.quarterTurns);
    turns.hidden = !view.showQuarterTurns;
    turnLeft.disabled = view.busy;
    turnRight.disabled = view.busy;
    sky.setAttribute('aria-pressed', String(view.skyPressed));
    walk.setAttribute('aria-pressed', String(view.walkPressed));
    walk.disabled = view.walkDisabled || view.busy;
    walk.title = view.walkTitle;
    sky.disabled = view.busy;
    recenter.disabled = view.busy;
    fastLabel.hidden = !view.showFast;
    const frameView = framingButtonView(store.get());
    framing.textContent = frameView.label;
    framing.title = frameView.title;
    framing.disabled = frameView.disabled;
    framing.setAttribute('aria-pressed', String(frameView.pressed));
    fast.checked = view.fast;
    const detailView = buildingDetailView(store.get().buildingDetail);
    simple.setAttribute('aria-pressed', String(detailView.simplePressed));
    detailed.setAttribute('aria-pressed', String(detailView.detailedPressed));
    help.hidden = helpHidden;
    helpToggle.setAttribute('aria-expanded', String(!helpHidden));
    helpToggle.title = helpHidden ? T.helpShow : T.helpHide;
    helpToggle.setAttribute('aria-label', helpToggle.title);
    const mode = store.get().navigation.mode;
    if (mode !== shownMode) {
      shownMode = mode;
      helpTitle.textContent = view.helpTitle;
      helpList.replaceChildren(
        ...helpLines(mode, navigation.quarterTurns).flatMap((line) => [el('dt', 'nav-help__action', line.action), el('dd', 'nav-help__how', line.how)]),
      );
    }
  };

  sky.addEventListener('click', () => navigation.toSky());
  walk.addEventListener('click', () => navigation.toPedestrian());
  recenter.addEventListener('click', () => navigation.recenter());
  framing.addEventListener('click', () => {
    const current = store.get().framing;
    store.set({ framing: { ...current, active: !current.active } });
  });
  fast.addEventListener('change', () => navigation.setFast(fast.checked));
  const setDetail = (value: 'simple' | 'detaille'): void => {
    writeBuildingDetail(storage, value);
    store.set({ buildingDetail: value });
  };
  simple.addEventListener('click', () => setDetail('simple'));
  detailed.addEventListener('click', () => setDetail('detaille'));
  compass.addEventListener('click', () => navigation.faceNorth());
  turnLeft.addEventListener('click', () => navigation.turnQuarter('gauche'));
  turnRight.addEventListener('click', () => navigation.turnQuarter('droite'));
  const setHelpHidden = (hidden: boolean): void => {
    helpHidden = hidden;
    writeHelpHidden(storage, hidden);
    render();
  };
  helpToggle.addEventListener('click', () => setHelpHidden(!helpHidden));
  helpClose.addEventListener('click', () => setHelpHidden(true));

  // Message bref (« Impossible de se poser ici… »), effacé après quelques secondes.
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribeNotice = navigation.onNotice((message) => {
    noticeLine.textContent = message;
    noticeLine.hidden = false;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeLine.hidden = true;
    }, 4000);
  });

  // Flèche du nord : suit la caméra, image par image.
  let heading = NaN;
  let frame = 0;
  const followNorth = (): void => {
    const current = navigation.heading();
    if (!(Math.abs(current - heading) < 0.2)) {
      heading = current;
      const view = compassView(current);
      rose.style.transform = view.rotation;
      compass.setAttribute('aria-label', `${view.label} ${T.northAction}`);
    }
    frame = requestAnimationFrame(followNorth);
  };
  frame = requestAnimationFrame(followNorth);

  const unsubscribe = store.subscribe((state, previous) => {
    if (
      state.navigation !== previous.navigation ||
      state.framing !== previous.framing ||
      state.zone !== previous.zone ||
      state.city !== previous.city ||
      state.buildingDetail !== previous.buildingDetail
    ) {
      render();
    }
  });
  render();

  return {
    dispose() {
      unsubscribe();
      unsubscribeNotice();
      cancelAnimationFrame(frame);
      if (noticeTimer) clearTimeout(noticeTimer);
      bar.remove();
      help.remove();
      noticeLine.remove();
    },
  };
}
