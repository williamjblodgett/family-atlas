import * as L from './assets/vendor/leaflet/leaflet-src.esm.js';
import { ancestors } from './tree-model.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const clean = value => typeof value === 'string' ? value.trim() : '';

function precisionLabel(value) {
  const precision = clean(value).toLowerCase();
  if (/country|nation/.test(precision)) return 'Country-level pin';
  if (/state|province/.test(precision)) return 'State or province-level pin';
  if (/county|region/.test(precision)) return 'County or region-level pin';
  if (/city|town|village|settlement|locality/.test(precision)) return 'Town or city-level pin';
  return precision ? `${clean(value)} pin` : 'Place reference pin';
}

function sourceLabel(source) {
  if (typeof source === 'string') return source;
  if (Array.isArray(source)) return source.map(sourceLabel).filter(Boolean).join('; ');
  if (!source || typeof source !== 'object') return '';
  return [...new Set([source.label, source.name, source.title, source.credit, source.url].filter(value => typeof value === 'string' && value.trim()))].join(' — ');
}

function hasCoordinates(location) {
  return location && typeof location.lat === 'number' && Number.isFinite(location.lat) && Math.abs(location.lat) <= 85 &&
    typeof location.lon === 'number' && Number.isFinite(location.lon) && Math.abs(location.lon) <= 180;
}

/** A local, source-linked atlas. Rendering never changes family or reference data. */
export function createPlacesView(section, {nameOf = person => person?.name || 'Family member', relationship = () => ''} = {}) {
  if (!section) throw new Error('The Places view needs a section.');
  section.classList.add('places-view');
  section.innerHTML = `
    <div class="atlas-hero atlas-hero-places"><h2 id="places-title">Places</h2></div>
    <div class="atlas-search"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><label class="sr-only" for="place-filter">Find a place</label><input id="place-filter" type="search" placeholder="Find a place" autocomplete="off"></div>
    <details class="atlas-options places-options"><summary>Map filters</summary><div class="places-controls">
      <fieldset class="places-segmented"><legend>Life event</legend><button type="button" data-place-type="birth" aria-pressed="true">Birthplaces</button><button type="button" data-place-type="death" aria-pressed="false">Places of death</button></fieldset>
      <fieldset class="places-segmented"><legend>Family members</legend><button type="button" data-place-scope="ancestors" aria-pressed="true">Your ancestors</button><button type="button" data-place-scope="everyone" aria-pressed="false">Everyone</button></fieldset>
    </div><p class="places-summary" role="status" aria-live="polite"></p></details>
    <p class="places-notice" hidden></p>
    <div class="places-layout">
      <div class="places-map-wrap"><div class="places-map" role="region" aria-label="Map of recorded family places"></div><button type="button" class="places-fit secondary-button" data-places-fit>Fit places</button><p class="places-map-status" role="status">Loading the local map…</p></div>
      <aside class="places-list-panel" aria-label="Explore recorded places">
        <div class="places-detail" role="region" aria-label="Selected place"></div>
        <h3 class="places-list-heading">All recorded places</h3><ol class="places-list"></ol>
      </aside>
    </div>
    <details class="places-credits"><summary>Map sources and credits</summary><p>Pins identify towns or broader areas. The record wording is kept beside each person.</p><p>Land, lakes and boundaries from Natural Earth (naturalearthdata.com). Place coordinates from GeoNames (https://www.geonames.org/), licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Family Atlas uses representative points from the GeoNames gazetteer. Map controls are provided by Leaflet.</p><p>Living relatives’ birthplaces are not included. Places of death include only relatives recorded as deceased.</p><div class="places-coordinate-credits"></div></details>`;

  const find = selector => section.querySelector(selector);
  const summary = find('.places-summary');
  const notice = find('.places-notice');
  const mapElement = find('.places-map');
  const mapStatus = find('.places-map-status');
  const list = find('.places-list');
  const detail = find('.places-detail');
  const fitButton = find('[data-places-fit]');
  const credits = find('.places-coordinate-credits');
  const search = find('#place-filter');
  let context = null, eventType = 'birth', scope = 'ancestors', selectedId = '', groups = [], inspectedId = '', initialMapView = true;
  let coordinateData = null, landData = null, boundaryData = null;
  let loadPromise = null, loaded = false, loadErrors = [], destroyed = false, controller = null;
  let map = null, landLayer = null, boundaryLayer = null, markerLayer = null, markerById = new Map();
  let referenceVersion = 0, displayedReferenceVersion = -1, markerSignature = '', fitPending = true, frame = 0;
  const shown = () => section.isConnected && !section.closest('[hidden]');
  const safeName = person => nameOf(person) || person.name || 'Family member';
  const safeRelationship = id => relationship(id) || 'Family member';

  async function fetchJson(path, signal) {
    const response = await fetch(new URL(path, import.meta.url), {signal});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  function loadReferences() {
    if (destroyed || loadPromise) return loadPromise;
    controller = new AbortController();
    loadErrors = [];
    loaded = false;
    loadPromise = Promise.allSettled([
      fetchJson('./data/place-coordinates.json', controller.signal),
      fetchJson('./data/map-land.json', controller.signal),
      fetchJson('./data/map-boundaries.json', controller.signal)
    ]).then(results => {
      if (destroyed) return;
      const [coordinates, land, boundaries] = results;
      if (coordinates.status === 'fulfilled' && coordinates.value?.locations && coordinates.value?.matches) coordinateData = coordinates.value;
      else loadErrors.push('Place pins could not be loaded.');
      if (land.status === 'fulfilled') landData = land.value;
      else loadErrors.push('The land and lake layer could not be loaded.');
      if (boundaries.status === 'fulfilled') boundaryData = boundaries.value;
      else loadErrors.push('The boundary layer could not be loaded.');
      loaded = true;
      referenceVersion++;
      fitPending = true;
      refresh();
    }).catch(() => {
      if (!destroyed) { loaded = true; loadErrors = ['The local map could not be loaded.']; refresh(); }
    }).finally(() => { loadPromise = null; });
    return loadPromise;
  }

  function collectRecords() {
    const people = context.people;
    const limit = Math.max(1, Math.min(20, Math.floor(Number(context.generations) || 12)));
    const included = scope === 'ancestors' ? ancestors(people, context.viewerId, limit) : people;
    const collected = new Map();
    let missing = 0, eligible = 0, withoutPin = 0;
    for (const person of people.values()) {
      if (!included.has(person.id) || (scope === 'ancestors' && person.id === context.viewerId)) continue;
      if (eventType === 'birth' && (person.living || person.lifeStatus === 'living')) continue;
      if (eventType === 'death' && person.lifeStatus !== 'deceased') continue;
      eligible++;
      const vital = person[eventType] || {};
      const rawPlace = clean(vital.place);
      if (!rawPlace) { missing++; continue; }
      const locationId = coordinateData?.matches?.[rawPlace];
      const location = locationId ? coordinateData.locations[locationId] : null;
      const located = hasCoordinates(location);
      const id = location ? `location:${locationId}` : `unmapped:${rawPlace}`;
      if (!collected.has(id)) collected.set(id, {id, label: clean(location?.label) || rawPlace, location, located, records: []});
      const matchingEvents = (person.events || []).filter(event => String(event.type).toLowerCase() === eventType && clean(event.place) === rawPlace);
      const sourceIds = [...new Set([...(vital.sourceIds || []), ...matchingEvents.flatMap(event => event.sourceIds || [])])];
      collected.get(id).records.push({person, rawPlace, evidence: clean(vital.placeEvidence), sourceIds});
      if (!located) withoutPin++;
    }
    const places = [...collected.values()].sort((a, b) => Number(b.located) - Number(a.located) || b.records.length - a.records.length || a.label.localeCompare(b.label));
    for (const group of places) group.records.sort((a, b) => safeName(a.person).localeCompare(safeName(b.person)));
    return {places, eligible, missing, withoutPin, limit};
  }

  function renderDetail() {
    const group = groups.find(item => item.id === selectedId);
    if (!group) {
      detail.innerHTML = '<div class="places-empty"><h3>No recorded places to show</h3><p>Try Everyone or a different life event. Missing place details stay open for future discoveries.</p></div>';
      return;
    }
    const typeLabel = eventType === 'birth' ? 'birthplace' : 'place of death';
    const open = inspectedId === selectedId;
    detail.innerHTML = `<h3 tabindex="-1">${escapeHtml(group.label)}</h3><p class="places-place-meta">${group.located ? escapeHtml(precisionLabel(group.location.precision)) : 'Location recorded without a map pin'} · ${plural(group.records.length, 'family record')}</p><button type="button" class="primary-button places-family-toggle" data-place-family aria-expanded="${open}" aria-controls="place-family-records">${open ? 'Hide family records' : 'See family here'}</button><ul id="place-family-records" class="places-records"${open ? '' : ' hidden'}>${group.records.map(record => `<li><article><button type="button" class="places-person" data-person="${escapeHtml(record.person.id)}"><strong>${escapeHtml(safeName(record.person))}</strong><span>${escapeHtml(safeRelationship(record.person.id))}</span></button><p class="places-record-text">Recorded ${typeLabel}: ${escapeHtml(record.rawPlace)}</p>${record.evidence ? `<p class="places-evidence">${escapeHtml(record.evidence)}</p>` : ''}${record.sourceIds.length ? `<div class="places-record-sources">${record.sourceIds.map((id, index) => `<button type="button" class="text-button" data-source="${escapeHtml(id)}">${record.sourceIds.length === 1 ? 'Read family source' : `Source ${index + 1}`}</button>`).join('')}</div>` : ''}</article></li>`).join('')}</ul>`;
  }

  function renderList() {
    list.innerHTML = groups.map(group => `<li class="places-list-item"><button type="button" class="places-place${group.id === selectedId ? ' is-active' : ''}" data-place-id="${escapeHtml(group.id)}" aria-pressed="${group.id === selectedId}"><span class="places-place-name">${escapeHtml(group.label)}</span><span class="places-place-meta">${plural(group.records.length, 'relative')} · ${group.located ? escapeHtml(precisionLabel(group.location.precision)) : 'No pin'}</span></button></li>`).join('') || '<li class="places-empty">No recorded places in this selection.</li>';
    const coordinateSources = [...new Set(groups.filter(group => group.located).map(group => sourceLabel(group.location.source)).filter(Boolean))];
    credits.innerHTML = coordinateSources.length ? `<h3>Coordinate references for this selection</h3><ul>${coordinateSources.map(source => `<li>${escapeHtml(source)}</li>`).join('')}</ul>` : '<p>No coordinate references are available for this selection.</p>';
    renderDetail();
  }

  function markerIcon(group) {
    const selected = group.id === selectedId;
    return L.divIcon({className: `places-marker${selected ? ' is-active' : ''}`, html: `<span class="places-marker-count" aria-hidden="true">${group.records.length}</span>`, iconSize: [44, 44], iconAnchor: [22, 22]});
  }

  function updateSelectedMarkers() {
    for (const group of groups) {
      const marker = markerById.get(group.id);
      if (!marker) continue;
      marker.setIcon(markerIcon(group));
      marker.setZIndexOffset(group.id === selectedId ? 1000 : 0);
      marker.getElement()?.setAttribute('aria-label', `${group.label}, ${plural(group.records.length, 'relative')}, ${precisionLabel(group.location.precision)}. Show family records.`);
    }
  }

  function selectPlace(id, fromMap = false) {
    const group = groups.find(item => item.id === id);
    if (!group) return;
    selectedId = id;
    list.querySelectorAll('[data-place-id]').forEach(button => { const active = button.dataset.placeId === id; button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active)); });
    renderDetail();
    updateSelectedMarkers();
    if (map && group.located && !fromMap) {
      const precision = clean(group.location.precision).toLowerCase();
      const zoom = /country|nation/.test(precision) ? 4 : /state|province/.test(precision) ? 5 : /county|region/.test(precision) ? 6 : 9;
      map.setView([group.location.lat, group.location.lon], zoom, {animate: false});
    }
    if (fromMap) detail.querySelector('h3')?.focus({preventScroll: true});
  }

  function fitPlaces() {
    if (!map || !shown()) return;
    map.invalidateSize({pan: false, animate: false});
    initialMapView = false;
    const points = groups.filter(group => group.located).map(group => [group.location.lat, group.location.lon]);
    if (points.length) map.fitBounds(L.latLngBounds(points), {padding: [36, 36], maxZoom: 8, animate: false});
    else map.setView([25, -30], 2, {animate: false});
    fitPending = false;
  }

  function updateBaseLayers() {
    if (!map || displayedReferenceVersion === referenceVersion) return;
    if (landLayer) landLayer.remove();
    if (boundaryLayer) boundaryLayer.remove();
    const palette = getComputedStyle(section);
    const water = palette.getPropertyValue('--map-water').trim() || '#b6d6e8';
    const land = '#e3e9cc';
    try {
      landLayer = landData ? L.geoJSON(landData, {interactive: false, style: feature => ({color: '#b9c7bb', weight: 0.6, fillColor: feature.properties?.kind === 'water' ? water : land, fillOpacity: 1})}).addTo(map) : null;
      boundaryLayer = boundaryData ? L.geoJSON(boundaryData, {interactive: false, style: feature => ({color: '#819385', weight: feature.properties?.kind === 'country' ? 1 : 0.65, opacity: 0.7, fill: false, dashArray: feature.properties?.kind === 'disputed' ? '4 4' : undefined})}).addTo(map) : null;
    } catch {
      loadErrors = [...new Set([...loadErrors, 'A map layer could not be displayed.'])];
    }
    displayedReferenceVersion = referenceVersion;
  }

  function updateMap() {
    if (!map || !shown()) return;
    updateBaseLayers();
    const located = groups.filter(group => group.located);
    const nextSignature = located.map(group => `${group.id}:${group.location.lat},${group.location.lon}:${group.records.map(record => record.person.id).join(',')}`).join('|');
    if (nextSignature !== markerSignature) {
      markerLayer.clearLayers();
      markerById = new Map();
      for (const group of located) {
        const marker = L.marker([group.location.lat, group.location.lon], {icon: markerIcon(group), keyboard: true, title: `${group.label} · ${plural(group.records.length, 'relative')}`, riseOnHover: true}).addTo(markerLayer);
        const tooltip = document.createElement('span');
        tooltip.textContent = `${group.label} · ${plural(group.records.length, 'relative')}`;
        marker.bindTooltip(tooltip, {direction: 'top', offset: [0, -18]});
        marker.on('click', () => selectPlace(group.id, true));
        markerById.set(group.id, marker);
      }
      markerSignature = nextSignature;
      fitPending = true;
    }
    updateSelectedMarkers();
    fitButton.disabled = !located.length;
    mapStatus.hidden = Boolean(located.length || (loaded && landData));
    mapStatus.textContent = loaded ? 'No map pins for this selection. Explore the recorded places in the list.' : 'Loading the local map…';
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (destroyed || !shown() || !map) return;
      map.invalidateSize({pan: false, animate: false});
      const active = groups.find(group => group.id === selectedId);
      if (initialMapView && !loaded) return;
      if (initialMapView && active?.located) {
        map.setView([active.location.lat, active.location.lon], 8, {animate: false});
        initialMapView = false;
        fitPending = false;
      } else if (fitPending) fitPlaces();
    });
  }

  function ensureMap() {
    if (map || !shown()) return;
    try {
      map = L.map(mapElement, {center: [25, -30], zoom: 2, minZoom: 1, maxZoom: 10, zoomSnap: 0.5, zoomControl: false, attributionControl: false, preferCanvas: true, scrollWheelZoom: false, maxBounds: [[-85, -180], [85, 180]], maxBoundsViscosity: 0.5});
      const zoom = L.control.zoom({position:'topright'}).addTo(map);
      markerLayer = L.layerGroup().addTo(map);
      zoom.getContainer().setAttribute('aria-label', 'Map zoom controls');
      mapElement.setAttribute('tabindex', '0');
    } catch {
      mapStatus.hidden = false;
      mapStatus.textContent = 'The map is unavailable. Explore every recorded place in the list.';
      loadErrors = [...new Set([...loadErrors, 'The map could not be opened.'])];
    }
  }

  function refresh() {
    if (destroyed || !context) return;
    const result = collectRecords();
    const query = search.value.trim().toLocaleLowerCase();
    groups = result.places.filter(group => [group.label, ...group.records.map(record => record.rawPlace)].some(value => value.toLocaleLowerCase().includes(query)));
    if (!groups.some(group => group.id === selectedId)) {
      const featured = !query && groups.find(group => /^Waldoboro\b/i.test(group.label));
      selectedId = (featured || groups[0])?.id || '';
    }
    section.querySelectorAll('[data-place-type]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.placeType === eventType)));
    section.querySelectorAll('[data-place-scope]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.placeScope === scope)));
    const records = result.eligible - result.missing;
    const viewer = context.people.get(context.viewerId);
    const selection = scope === 'ancestors' ? `${safeName(viewer || {})}’s ancestors, up to ${result.limit} generations back` : 'everyone in this family view';
    summary.textContent = `${eventType === 'birth' ? 'Birthplaces' : 'Places of death'} for ${selection}: ${plural(records, 'record')} across ${plural(groups.length, 'place')}.${loaded ? ` ${plural(result.withoutPin, 'record')} without a pin.` : ' Loading place references…'}${result.missing ? ` ${plural(result.missing, 'relative')} with no recorded ${eventType === 'birth' ? 'birthplace' : 'place of death'}.` : ''}`;
    notice.hidden = !loadErrors.length;
    notice.innerHTML = loadErrors.length ? `${escapeHtml(loadErrors.join(' '))} The recorded places and family profiles remain available. <button type="button" class="text-button" data-places-retry>Try again</button>` : '';
    renderList();
    ensureMap();
    updateMap();
  }

  function onClick(event) {
    const button = event.target.closest('button');
    if (!button || !section.contains(button)) return;
    if (button.dataset.placeType && button.dataset.placeType !== eventType) { eventType = button.dataset.placeType; selectedId = ''; fitPending = true; refresh(); }
    else if (button.dataset.placeScope && button.dataset.placeScope !== scope) { scope = button.dataset.placeScope; selectedId = ''; fitPending = true; refresh(); }
    else if (button.dataset.placeId) selectPlace(button.dataset.placeId);
    else if (button.hasAttribute('data-place-family')) {
      inspectedId = inspectedId === selectedId ? '' : selectedId;
      renderDetail();
      detail.querySelector('[data-place-family]')?.focus({preventScroll: true});
    }
    else if (button.hasAttribute('data-places-fit')) fitPlaces();
    else if (button.hasAttribute('data-places-retry')) { loadReferences(); refresh(); }
  }
  section.addEventListener('click', onClick);
  search.addEventListener('input', () => { selectedId = ''; inspectedId = ''; refresh(); });
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter' && groups.length) {
      event.preventDefault();
      selectPlace(groups[0].id);
    }
  });
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (map && shown()) map.invalidateSize({pan: false, animate: false}); }) : null;
  resizeObserver?.observe(mapElement);

  return {
    render(nextContext) {
      if (destroyed || !nextContext) return;
      const people = nextContext.people instanceof Map ? nextContext.people : new Map((nextContext.people || []).map(person => [person.id, person]));
      context = {...nextContext, people};
      if (!loaded && !loadPromise) loadReferences();
      refresh();
    },
    destroy() {
      destroyed = true;
      controller?.abort();
      if (frame) cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      section.removeEventListener('click', onClick);
      map?.remove();
      map = null;
    }
  };
}
