import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Commune } from '../geo/communes';
import { zoneSize } from '../geo/localFrame';
import type { GeoBBox, LonLat } from '../geo/types';
import {
  CORNER_NAMES,
  ZONE_LIMITS,
  bboxCorners,
  constrainZone,
  defaultZone,
  describeZoneSize,
  moveZone,
  oppositeCorner,
  type CornerName,
  type ZoneAdjustment,
  type ZoneLimits,
} from '../geo/zone';
import { onCommuneChange, onZoneChange, selectZone, type AppState, type Store } from '../state';
import { BASEMAPS, MAP_MAX_ZOOM } from './basemaps';
import { ZONE_PANEL_TEXTS as T, zonePanelState } from './zoneMapModel';

export interface ZoneMapOptions {
  /** État de l'application : commune choisie (entrée) et zone validée (sortie). */
  store: Store<AppState>;
  limits?: ZoneLimits;
}

export interface ZoneMapView {
  /** Ouvre la carte pour choisir ou modifier la zone de la commune choisie. */
  open(): void;
  /** Ferme la carte sans rien enregistrer. */
  close(): void;
  readonly isOpen: boolean;
  dispose(): void;
}

const ZONE_STYLE: L.PathOptions = { color: '#d9480f', weight: 3, fillColor: '#ff922b', fillOpacity: 0.15 };
const INVALID_STYLE: L.PathOptions = { color: '#c92a2a', weight: 3, fillColor: '#ff6b6b', fillOpacity: 0.2, dashArray: '8 6' };
const CONTOUR_STYLE: L.PathOptions = { color: '#1c4fa8', weight: 2.5, fill: false, dashArray: '6 4', interactive: false };

const CORNER_LABELS: Record<CornerName, string> = {
  southWest: 'Coin sud-ouest',
  southEast: 'Coin sud-est',
  northEast: 'Coin nord-est',
  northWest: 'Coin nord-ouest',
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, text: string): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  return node;
}

const toLonLat = (latLng: L.LatLng): LonLat => ({ lon: latLng.lng, lat: latLng.lat });
const toLatLng = (p: LonLat): L.LatLng => L.latLng(p.lat, p.lon);
const toBounds = (bbox: GeoBBox): L.LatLngBounds =>
  L.latLngBounds([bbox.south, bbox.west], [bbox.north, bbox.east]);

/**
 * Carte 2D de la commune choisie, où l'on trace la zone rectangulaire à modéliser.
 *
 * S'ouvre d'elle-même quand une nouvelle commune est choisie, avec une zone proposée
 * au centre de la commune. Le cadre se déplace en le faisant glisser et se redimensionne
 * par ses coins ; « Valider la zone » l'enregistre dans `appState.zone` et rend la place
 * à la vue 3D. Un résumé reste affiché, avec un bouton pour rouvrir la carte.
 */
export function mountZoneMap(parent: HTMLElement, options: ZoneMapOptions): ZoneMapView {
  const { store } = options;
  const limits = options.limits ?? ZONE_LIMITS;

  // --- Structure ------------------------------------------------------------------

  const overlay = el('section', 'zone-map');
  overlay.setAttribute('aria-label', T.title);
  overlay.hidden = true;

  const mapElement = el('div', 'zone-map__map');
  mapElement.setAttribute('role', 'application');
  mapElement.setAttribute('aria-label', T.mapLabel);

  const panel = el('div', 'zone-map__panel');
  const title = el('h2', 'zone-map__title', T.title);
  const commune = el('p', 'zone-map__commune');
  const help = el('p', 'zone-map__help', T.help);

  const dimensions = el('dl', 'zone-map__dimensions');
  const widthValue = el('dd', 'zone-map__value');
  const heightValue = el('dd', 'zone-map__value');
  const areaValue = el('dd', 'zone-map__value');
  dimensions.append(
    el('dt', 'zone-map__term', T.width),
    widthValue,
    el('dt', 'zone-map__term', T.height),
    heightValue,
    el('dt', 'zone-map__term', T.area),
    areaValue,
  );

  const message = el('p', 'zone-map__message');
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');

  // Grande zone (plus de 3 km de côté) : le premier chargement sera plus long.
  const notice = el('p', 'zone-map__notice');
  notice.setAttribute('role', 'note');
  notice.hidden = true;

  const validateButton = button('zone-map__button zone-map__button--primary', T.validate);
  const drawButton = button('zone-map__button', T.draw);
  const resetButton = button('zone-map__button', T.reset);
  const closeButton = button('zone-map__button zone-map__button--quiet', T.close);
  const actions = el('div', 'zone-map__actions');
  actions.append(validateButton, drawButton, resetButton, closeButton);

  panel.append(title, commune, help, dimensions, message, notice, actions);
  overlay.append(mapElement, panel);

  const summary = el('section', 'zone-summary');
  summary.setAttribute('aria-label', T.summaryLabel);
  summary.hidden = true;
  const summaryLabel = el('span', 'zone-summary__label', T.summaryLabel);
  const summaryValue = el('strong', 'zone-summary__value');
  const summaryButton = button('zone-map__button zone-map__button--primary', T.edit);
  summary.append(summaryLabel, summaryValue, summaryButton);

  parent.append(overlay, summary);

  // --- État -----------------------------------------------------------------------

  /** Zone en cours de tracé, pas encore validée. */
  let draft: GeoBBox | null = null;
  let adjustment: ZoneAdjustment = null;
  let isOpen = false;
  let drawing = false;

  // --- Carte Leaflet (créée à la première ouverture, quand le conteneur a une taille) ---

  let map: L.Map | null = null;
  let contourLayer: L.GeoJSON | null = null;
  let zoneLayer: L.Rectangle | null = null;
  const handles = new Map<CornerName, L.Marker>();
  let moveHandle: L.Marker | null = null;
  /** Poignée en train d'être tirée : on ne la replace pas sous la souris. */
  let draggedHandle: L.Marker | null = null;
  /** Zone proposée pour la commune choisie (`null` hors de France métropolitaine). */
  let proposed: GeoBBox | null = null;

  const ensureMap = (): L.Map => {
    if (map) return map;
    const created = L.map(mapElement, {
      zoomControl: false,
      attributionControl: false,
      maxZoom: MAP_MAX_ZOOM,
      zoomSnap: 0.5,
      boxZoom: false,
    });
    L.control.zoom({ position: 'topright', zoomInTitle: 'Zoomer', zoomOutTitle: 'Dézoomer' }).addTo(created);
    L.control.scale({ position: 'bottomright', imperial: false }).addTo(created);
    L.control
      .attribution({ position: 'bottomright', prefix: '<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>' })
      .addTo(created);

    const layers: Record<string, L.TileLayer> = {};
    BASEMAPS.forEach((basemap, index) => {
      const layer = L.tileLayer(basemap.url, {
        attribution: basemap.attribution,
        maxNativeZoom: basemap.maxNativeZoom,
        maxZoom: MAP_MAX_ZOOM,
        tileSize: 256,
      });
      layers[basemap.label] = layer;
      if (index === 0) layer.addTo(created);
    });
    L.control.layers(layers, undefined, { position: 'topright', collapsed: true }).addTo(created);

    created.on('mousedown', onDrawStart);
    created.on('mousemove', onDrawMove);
    created.on('mouseup', onDrawEnd);
    map = created;
    return created;
  };

  // --- Rendu ----------------------------------------------------------------------

  const renderPanel = (state = zonePanelState(draft, adjustment, limits)): void => {
    widthValue.textContent = state.dimensions?.width ?? '—';
    heightValue.textContent = state.dimensions?.height ?? '—';
    areaValue.textContent = state.dimensions?.area ?? '—';
    message.textContent = drawing ? T.drawing : (state.message ?? '');
    message.dataset.kind = drawing ? 'info' : state.messageKind;
    notice.textContent = state.notice ?? '';
    notice.hidden = state.notice === null;
    validateButton.disabled = drawing || !state.canValidate;
    drawButton.textContent = drawing ? T.cancelDraw : T.draw;
    drawButton.setAttribute('aria-pressed', String(drawing));
    const current = store.get();
    resetButton.disabled = drawing || !proposed;
    // Fermer sans valider n'a de sens que si une zone est déjà enregistrée.
    closeButton.hidden = current.zone === null;
    commune.textContent = current.commune ? current.commune.nom : '';
    mapElement.classList.toggle('is-drawing', drawing);
  };

  const renderZone = (valid = zonePanelState(draft, null, limits).canValidate): void => {
    if (!map) return;
    if (!draft) {
      zoneLayer?.remove();
      zoneLayer = null;
      handles.forEach((handle) => handle.remove());
      handles.clear();
      moveHandle?.remove();
      moveHandle = null;
      return;
    }
    const bounds = toBounds(draft);
    if (!zoneLayer) {
      zoneLayer = L.rectangle(bounds, { ...ZONE_STYLE, className: 'zone-map__zone' }).addTo(map);
      bindMoveByBody(zoneLayer);
    } else {
      zoneLayer.setBounds(bounds);
    }
    zoneLayer.setStyle(valid ? ZONE_STYLE : INVALID_STYLE);

    const corners = bboxCorners(draft);
    for (const name of CORNER_NAMES) {
      let handle = handles.get(name);
      if (!handle) {
        handle = createCornerHandle(name);
        handles.set(name, handle);
      }
      if (handle !== draggedHandle) handle.setLatLng(toLatLng(corners[name]));
    }
    const centre = toLatLng({ lon: (draft.west + draft.east) / 2, lat: (draft.south + draft.north) / 2 });
    if (!moveHandle) moveHandle = createMoveHandle(centre);
    else if (moveHandle !== draggedHandle) moveHandle.setLatLng(centre);
  };

  const setDraft = (bbox: GeoBBox | null, newAdjustment: ZoneAdjustment = null): void => {
    draft = bbox;
    adjustment = newAdjustment;
    const state = zonePanelState(draft, adjustment, limits);
    renderZone(state.canValidate);
    renderPanel(state);
  };

  const renderSummary = (): void => {
    const { commune: current, zone } = store.get();
    summary.hidden = isOpen || current === null;
    if (zone) {
      summaryLabel.textContent = `${T.summaryLabel} · ${current?.nom ?? ''}`;
      summaryValue.textContent = describeZoneSize(zoneSize(zone));
      summaryButton.textContent = T.edit;
    } else {
      summaryLabel.textContent = current ? `${T.summaryLabel} · ${current.nom}` : T.summaryLabel;
      summaryValue.textContent = T.summaryMissing;
      summaryButton.textContent = T.choose;
    }
  };

  // --- Poignées : coins (taille) et centre (déplacement) ---------------------------

  function createCornerHandle(name: CornerName): L.Marker {
    const handle = L.marker([0, 0], {
      draggable: true,
      keyboard: false,
      title: `${CORNER_LABELS[name]} : faites glisser pour changer la taille`,
      icon: L.divIcon({
        className: `zone-map__handle zone-map__handle--${name}`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      }),
    });
    let anchor: LonLat | null = null;
    handle.on('dragstart', () => {
      draggedHandle = handle;
      anchor = draft ? bboxCorners(draft)[oppositeCorner(name)] : null;
    });
    handle.on('drag', () => {
      if (!anchor) return;
      const result = constrainZone(anchor, toLonLat(handle.getLatLng()), limits);
      setDraft(result.bbox, result.adjustment);
    });
    handle.on('dragend', () => {
      draggedHandle = null;
      anchor = null;
      renderZone(); // ramène la poignée sur le coin, si le cadre a été bloqué
    });
    return handle.addTo(map!);
  }

  function createMoveHandle(position: L.LatLng): L.Marker {
    const handle = L.marker(position, {
      draggable: true,
      keyboard: false,
      title: 'Faites glisser pour déplacer la zone',
      icon: L.divIcon({ className: 'zone-map__handle zone-map__handle--move', iconSize: [26, 26], iconAnchor: [13, 13] }),
    });
    let start: GeoBBox | null = null;
    handle.on('dragstart', () => {
      draggedHandle = handle;
      start = draft;
    });
    handle.on('drag', () => {
      if (start) setDraft(moveZone(start, toLonLat(handle.getLatLng())));
    });
    handle.on('dragend', () => {
      draggedHandle = null;
      start = null;
      renderZone();
    });
    return handle.addTo(map!);
  }

  /** Déplacement en faisant glisser l'intérieur du cadre (souris). */
  function bindMoveByBody(layer: L.Rectangle): void {
    const path = layer.getElement();
    if (!path) return;
    path.addEventListener('mousedown', (event) => {
      const mouse = event as MouseEvent;
      if (drawing || mouse.button !== 0 || !map || !draft) return;
      // Avant que la carte ne commence à glisser elle-même.
      L.DomEvent.stop(mouse);
      const startBox = draft;
      const startPoint = toLonLat(map.mouseEventToLatLng(mouse));
      const startCentre: LonLat = { lon: (startBox.west + startBox.east) / 2, lat: (startBox.south + startBox.north) / 2 };
      mapElement.classList.add('is-moving');
      const onMove = (moveEvent: MouseEvent): void => {
        if (!map) return;
        const point = toLonLat(map.mouseEventToLatLng(moveEvent));
        setDraft(
          moveZone(startBox, {
            lon: startCentre.lon + point.lon - startPoint.lon,
            lat: startCentre.lat + point.lat - startPoint.lat,
          }),
        );
      };
      const onUp = (): void => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        mapElement.classList.remove('is-moving');
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  // --- Tracé d'une nouvelle zone au glisser ----------------------------------------

  let drawAnchor: LonLat | null = null;

  const setDrawing = (value: boolean): void => {
    drawing = value;
    drawAnchor = null;
    if (map) {
      if (value) map.dragging.disable();
      else map.dragging.enable();
    }
    renderPanel();
  };

  function onDrawStart(event: L.LeafletMouseEvent): void {
    if (!drawing || event.originalEvent.button !== 0) return;
    drawAnchor = toLonLat(event.latlng);
    const result = constrainZone(drawAnchor, drawAnchor, limits);
    setDraft(result.bbox, result.adjustment);
  }

  function onDrawMove(event: L.LeafletMouseEvent): void {
    if (!drawing || !drawAnchor) return;
    const result = constrainZone(drawAnchor, toLonLat(event.latlng), limits);
    setDraft(result.bbox, result.adjustment);
  }

  function onDrawEnd(): void {
    if (!drawing || !drawAnchor) return;
    setDrawing(false);
  }

  // Bouton relâché hors de la carte : le tracé s'arrête aussi.
  const onDocumentMouseUp = (): void => onDrawEnd();
  document.addEventListener('mouseup', onDocumentMouseUp);

  // --- Ouverture, fermeture, validation ---------------------------------------------

  const showCommune = (current: Commune | null): void => {
    if (!map) return;
    contourLayer?.remove();
    contourLayer = null;
    if (current?.contour) {
      contourLayer = L.geoJSON(current.contour, { style: CONTOUR_STYLE, interactive: false }).addTo(map);
    }
  };

  const open = (): void => {
    const current = store.get().commune;
    if (!current) return;
    const wasOpen = isOpen;
    isOpen = true;
    overlay.hidden = false;
    renderSummary();
    const created = !map;
    const leaflet = ensureMap();
    if (!created) leaflet.invalidateSize();
    if (!wasOpen) {
      showCommune(current);
      const saved = store.get().zone;
      proposed = defaultZone(current.centre, limits);
      draft = saved ?? proposed;
      adjustment = null;
      // Zone déjà validée : on la montre de près. Sinon : toute la commune.
      const { emprise } = current;
      const communeBounds = L.latLngBounds([emprise.minLat, emprise.minLon], [emprise.maxLat, emprise.maxLon]);
      const target = saved ? toBounds(saved).pad(0.6) : draft ? communeBounds.extend(toBounds(draft)) : communeBounds;
      if (target.getNorthEast().equals(target.getSouthWest())) {
        leaflet.setView(target.getCenter(), 14);
      } else {
        leaflet.fitBounds(target, { padding: [24, 24], maxZoom: 17 });
      }
    }
    setDrawing(false);
    setDraft(draft, adjustment);
    validateButton.focus({ preventScroll: true });
  };

  const close = (): void => {
    if (!isOpen) return;
    isOpen = false;
    setDrawing(false);
    overlay.hidden = true;
    renderSummary();
  };

  const validate = (): void => {
    if (!draft || !zonePanelState(draft, null, limits).canValidate) return;
    selectZone(store, draft);
    close();
  };

  validateButton.addEventListener('click', validate);
  drawButton.addEventListener('click', () => setDrawing(!drawing));
  resetButton.addEventListener('click', () => {
    if (!proposed) return;
    setDraft(proposed);
    if (map) map.fitBounds(toBounds(proposed).pad(0.6), { maxZoom: 17 });
  });
  closeButton.addEventListener('click', close);
  summaryButton.addEventListener('click', open);

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!isOpen || event.key !== 'Escape') return;
    if (drawing) {
      setDrawing(false);
      event.preventDefault();
    }
  };
  document.addEventListener('keydown', onKeyDown);

  // --- Liens avec l'état de l'application -------------------------------------------

  const unsubscribeCommune = onCommuneChange(store, (current) => {
    if (!current) {
      draft = null;
      close();
      renderSummary();
      return;
    }
    if (store.get().zone === null) {
      // Nouvelle commune : la carte s'ouvre sur elle, avec une zone proposée.
      isOpen = false;
      open();
    } else {
      // Même commune choisie de nouveau : on garde la zone, on met le contour à jour.
      showCommune(current);
      renderSummary();
    }
  });
  const unsubscribeZone = onZoneChange(store, () => {
    renderSummary();
    if (isOpen) renderPanel();
  });

  renderSummary();

  return {
    open,
    close,
    get isOpen() {
      return isOpen;
    },
    dispose(): void {
      unsubscribeCommune();
      unsubscribeZone();
      document.removeEventListener('mouseup', onDocumentMouseUp);
      document.removeEventListener('keydown', onKeyDown);
      map?.remove();
      map = null;
      overlay.remove();
      summary.remove();
    },
  };
}
