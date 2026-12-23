import { CARD, connectedPeople, parentIds, ancestors, initialExpansion, ancestorCount, treeLayout, relationTo, lifeLabel, birthLabel, searchPeople, yearOf, chronologicalEvents, siblingIds, siblingConnection, auntUncleIds, generationLabel, connectionPath, deathPrecision, mortalitySummary, personMarkers } from './tree-model.js';
import { createRecordReader } from './record-reader.js';
import { personalizeStory, storyConnectionSentence } from './story-perspective.js';

const $ = id => document.getElementById(id);
const views = ['tree', 'people', 'places', 'archive', 'stories'];
if (location.hostname.endsWith('.chatgpt.site')) document.documentElement.dataset.sitesHost = '';
const h = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const asset = value => /^assets\/[a-zA-Z0-9_./-]+$/.test(value || '') && !value.includes('..') ? value : '';
const readSaved = () => { try { return JSON.parse(localStorage.getItem('family-atlas-view') || '{}'); } catch { return {}; } };
const saved = readSaved(), params = new URLSearchParams(location.search);
const state = { viewerId: params.get('person') || saved.viewerId || 'I1', focusId: params.get('focus') || '', view: params.get('view') || 'tree', branch: 'both', generations: Math.max(2, Math.min(12, Number(params.get('depth') || saved.generations) || 10)), treeMode: params.get('mode') === 'chart' ? 'chart' : 'family', includeResearch: params.has('research') ? params.get('research') === '1' : saved.includeResearch === true, familyGeneration: 2, peopleScope: 'all', lifeFilter: 'all', trail: [], profileHistory: [], zoom: 1, expanded: new Set(), mediaFilter: 'all', selectedId: null };
let family, people, sources, media = [], layout, lastProfileTrigger, toastTimer, reader;
let placesView;
const readWholeStory = query => query.get('reading') === 'all' || (!query.has('reading') && !query.has('scene'));
const storyState = { id: params.get('story') || '', page: Math.max(0, Math.floor(Number(params.get('scene')) || 1) - 1), all: readWholeStory(params), branch: 'both', query: '', returnScroll: 0, returnStory: '' };
let identityMatches = [], identityActiveIndex = -1;
let searchMatches = [], searchActiveIndex = -1;
let familySignature = '', checkingFamily = false, lastFamilyCheck = 0;

function canUpdateFamily() {
  return document.visibilityState !== 'hidden' && $('person-panel').hidden && !$('media-dialog').open &&
    !(state.view === 'stories' && storyState.id) && !document.activeElement?.matches('input, textarea, select');
}
async function checkLatestFamily() {
  if (!family || checkingFamily || !canUpdateFamily() || Date.now() - lastFamilyCheck < 60000) return;
  checkingFamily = true; lastFamilyCheck = Date.now();
  try {
    const response = await fetch('./data/family.json', {cache:'no-store'});
    if (!response.ok) return;
    const nextFamily = await response.json();
    const imageResponse = await fetch('./data/media.json', {cache:'no-store'});
    if (!imageResponse.ok) return;
    const nextMedia = (await imageResponse.json()).items;
    if (!Array.isArray(nextFamily.people) || !Array.isArray(nextFamily.sources) || !Array.isArray(nextMedia) || !canUpdateFamily()) return;
    const signature = JSON.stringify([nextFamily,nextMedia]);
    if (signature === familySignature) return;
    const nextPeople = connectedPeople(nextFamily, state.includeResearch);
    if (!nextPeople.has(nextFamily.rootId)) return;
    const top = window.scrollY, left = window.scrollX;
    const treeTop = $('tree-viewport').scrollTop, treeLeft = $('tree-viewport').scrollLeft;
    family = nextFamily; media = nextMedia; people = nextPeople;
    sources = new Map(family.sources.map(source => [source.id, source]));
    if (!people.has(state.viewerId)) state.viewerId = family.rootId;
    if (!people.has(state.focusId)) { state.focusId = state.viewerId; state.expanded = initialExpansion(people, state.focusId); }
    else state.expanded = new Set([...state.expanded].filter(id => people.has(id)));
    state.trail = state.trail.filter(id => people.has(id));
    $('identity-input').value = nameOf(people.get(state.viewerId));
    $('stat-people').textContent = people.size; $('stat-documents').textContent = media.length;
    renderTree(); renderPeople(); renderArchive(); renderStories();
    if (state.view === 'places') void renderPlaces();
    $('tree-viewport').scrollTop = treeTop; $('tree-viewport').scrollLeft = treeLeft;
    window.scrollTo({top,left,behavior:'instant'});
    familySignature = signature;
    toast('New family details added.');
  } catch { /* Keep the current readable family view if the connection is unavailable. */ }
  finally { checkingFamily = false; }
}

const icon = name => ({
  expand: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>',
  minus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h6c2 0 2 1 2 2v14c0-2-2-2-3-2H4zM20 4h-6c-2 0-2 1-2 2v14c0-2 2-2 3-2h5z"/></svg>',
  image: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="2"/><path d="m3 17 6-6 5 5 3-3 4 4"/></svg>',
  veteran: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="m12 1.8 3.1 6.3 6.9 1-5 4.9 1.2 6.9-6.2-3.3-6.2 3.3L7 14 2 9.1l6.9-1z"/></svg>',
  immigrant: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M11 2v12H3zm2 3 7 9h-7zM2 16h20l-3 5H5z"/></svg>',
}[name] || '');

const markerLabels = { veteran: 'Veteran', immigrant: 'Immigrant' };
function markerBadges(markers, labeled = false) {
  if (!markers.length) return '';
  return `<span class="person-markers${labeled ? ' person-markers-labeled' : ''}">${markers.map(marker => `<span class="person-marker person-marker-${marker}" title="${markerLabels[marker]}">${icon(marker)}<span${labeled ? '' : ' class="sr-only"'}>${markerLabels[marker]}</span></span>`).join('')}</span>`;
}

function nameOf(person) { return person?.id === family?.rootId ? 'Will Blodgett' : person?.name || 'Family member'; }
function relationship(id) { const label = relationTo(people, state.viewerId, id); return id !== state.viewerId && (Boolean(people.get(id)?.researchOnly) !== Boolean(people.get(state.viewerId)?.researchOnly)) ? `Possible: ${label.toLowerCase()}` : label; }
function researchBadge(person) { return person?.researchOnly ? '<span class="research-badge">Possible connection</span>' : ''; }
function initials(person) { return [person.givenName?.split(' ')[0], person.surname].filter(Boolean).map(x => x[0]).join('').slice(0, 2).toUpperCase() || '?'; }
function portrait(person) { return media.find(item => item.kind === 'photo' && item.personIds?.includes(person.id)); }
function avatar(person, className = 'person-avatar', describePhoto = false) {
  const photo = portrait(person);
  const description = describePhoto ? (photo?.personIds?.length > 1 ? photo.title : person.name) : '';
  const focus = Number.isFinite(photo?.avatarFocusY) ? ` style="object-position: center ${Math.min(100, Math.max(0, photo.avatarFocusY))}%"` : '';
  return `<span class="${className}${photo ? ' has-photo' : ''}">${photo && asset(photo.src) ? `<img src="${h(asset(photo.src))}" alt="${h(description)}" loading="lazy"${focus}>` : `<span>${h(initials(person))}</span>`}</span>`;
}
function vitalPlace(person, type) {
  if (type === 'birth' && person.living) return '';
  return person[type]?.place?.trim() || '';
}
function cardPlaces(person, compact = false) {
  return [['birth', 'Born'], ['death', 'Died']].map(([type, label]) => {
    const place = vitalPlace(person, type);
    if (!place) return '';
    const text = compact ? place.split(',')[0] : place;
    const evidence = person[type]?.placeEvidence;
    return `<span class="card-place${compact ? ' card-place-compact' : ''}"${compact ? ` title="${h(place)}"` : ''}><strong>${label}</strong> ${h(text)}${!compact && evidence ? ` <span class="place-evidence">(${h(evidence)})</span>` : ''}</span>`;
  }).join('');
}
function profilePlace(person, type) {
  const place = vitalPlace(person, type);
  const evidence = person[type]?.placeEvidence;
  const label = type === 'birth' ? 'Birthplace not recorded' : 'Place of death not recorded';
  return `<span class="vital-place">${h(place || label)}${place && evidence ? ` <span class="place-evidence">(${h(evidence)})</span>` : ''}</span>`;
}
function remember(push = false) {
  try { localStorage.setItem('family-atlas-view', JSON.stringify({ viewerId: state.viewerId, generations: state.generations, includeResearch: state.includeResearch })); } catch {}
  const query = new URLSearchParams();
  query.set('person', state.viewerId);
  if (state.focusId !== state.viewerId) query.set('focus', state.focusId);
  if (state.view !== 'tree') query.set('view', state.view);
  if (state.treeMode === 'chart') {
    query.set('mode', 'chart');
    if (fullChartOnPhone) query.set('chart', 'full');
  }
  if (state.generations !== 10) query.set('depth', state.generations);
  if (state.includeResearch) query.set('research', '1');
  if (state.view === 'stories' && storyState.id) {
    query.set('story', storyState.id);
    if (!storyState.all) {
      query.set('reading', 'pages');
      if (storyState.page > 0) query.set('scene', String(storyState.page + 1));
    }
  }
  const next = `${location.pathname}?${query}`;
  if (next !== `${location.pathname}${location.search}`) history[push ? 'pushState' : 'replaceState']({}, '', next);
}
function toast(message) { clearTimeout(toastTimer); $('toast').textContent = message; $('toast').classList.add('is-visible'); toastTimer = setTimeout(() => $('toast').classList.remove('is-visible'), 3200); }
const phoneTree = matchMedia('(max-width: 760px)');
let chartPath = [];
let fullChartOnPhone = params.get('chart') === 'full';

function bringTreeToView(target = document.querySelector('.tree-controls')) {
  if (!target || state.view !== 'tree') return;
  const header = document.querySelector('.topbar').getBoundingClientRect().height;
  const controls = document.querySelector('.tree-controls');
  const isTreeStart = target === controls;
  const anchor = isTreeStart ? $('tree-start') : target;
  const stickyControls = getComputedStyle(controls).position === 'sticky' ? controls.getBoundingClientRect().height : 0;
  const offset = header + (isTreeStart ? 8 : stickyControls + 12);
  window.scrollTo({top: Math.max(0, window.scrollY + anchor.getBoundingClientRect().top - offset), behavior:'instant'});
}

function syncIdentityPlacement() {
  const identity = $('identity-picker');
  const id = state.view === 'people' ? 'people-identity' : state.view === 'tree' && phoneTree.matches ? 'tree-identity' : 'atlas-tools';
  if (identity.parentElement !== $(id)) $(id).append(identity);
}

function setView(view, { push = true } = {}) {
  const previousView = state.view;
  state.view = views.includes(view) ? view : 'tree';
  document.body.dataset.view = state.view;
  syncIdentityPlacement();
  setMastheadSearch(false);
  if (!$('person-panel').hidden) closePerson();
  for (const section of views) $('view-' + section).hidden = section !== state.view;
  document.querySelectorAll('[data-view]').forEach(button => { const active = button.dataset.view === state.view; button.classList.toggle('is-active', active); button.setAttribute('aria-current', active ? 'page' : 'false'); });
  if (state.view === 'tree') renderTree({ center: true });
  if (state.view === 'people') renderPeople();
  if (state.view === 'places') void renderPlaces();
  if (state.view === 'archive') renderArchive();
  if (state.view === 'stories') renderStories();
  if (state.view !== previousView) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  remember(push);
  void checkLatestFamily();
}

function focusPerson(id, openDetail = false, view = 'tree', { returnToFamily = false, back = false } = {}) {
  if (!people.has(id)) return;
  if (!back && id !== state.focusId && state.focusId) state.trail = [...state.trail, state.focusId].slice(-5);
  if (id === state.viewerId) state.trail = [];
  state.focusId = id;
  state.expanded = initialExpansion(people, id);
  state.zoom = 1;
  state.branch = 'both';
  state.familyGeneration = 2;
  chartPath = [];
  updateBranchControls();
  setView(view);
  if (openDetail) showPerson(id);
  else closePerson();
  if (returnToFamily && phoneTree.matches && state.treeMode === 'family') {
    bringTreeToView($('family-focus'));
    $('family-focus').querySelector('h3')?.focus({preventScroll:true});
  } else bringTreeToView();
  remember();
}

function updateBranchControls() {
  document.querySelectorAll('[data-branch]').forEach(button => { const active = button.dataset.branch === state.branch; button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active)); });
}

function chartParents() {
  const current = people.get(chartPath.at(-1));
  if (!current || chartPath.length - 1 >= state.generations) return [];
  const side = state.branch === 'paternal' ? current.fatherId : current.motherId;
  return parentIds(current, people).filter(id =>
    !chartPath.includes(id) && (chartPath.length > 1 || state.branch === 'both' || id === side));
}

function renderBranchChart({ focus = false } = {}) {
  if (chartPath[0] !== state.focusId) chartPath = [state.focusId];
  chartPath = chartPath.slice(0, state.generations + 1);
  const missing = chartPath.findIndex(id => !people.has(id));
  if (missing > 0) chartPath = chartPath.slice(0, missing);
  const depth = chartPath.length - 1;
  const person = people.get(chartPath[depth]);
  const parents = chartParents();
  const previous = people.get(chartPath[depth - 1]);
  const options = parents.map(id => {
    const parent = people.get(id);
    const role = id === person.motherId ? 'Mother' : 'Father';
    return `<button type="button" class="branch-parent" data-chart-parent="${h(id)}"><span>${role}</span><strong>${h(nameOf(parent))}</strong><small>${h(lifeLabel(parent))}</small>${researchBadge(parent)}</button>`;
  }).join('');
  $('chart-branch').innerHTML = `
    ${previous ? `<div class="branch-history"><button type="button" data-chart-step="back">Back to ${h(nameOf(previous))}</button><button type="button" data-chart-step="start">Start over</button></div>` : ''}
    <div class="branch-current"><p>${depth === 0 ? 'Starting person' : h(relationship(person.id))}</p><h3 id="branch-current-name" tabindex="-1">${h(nameOf(person))}</h3><p>${h(lifeLabel(person))}</p><button class="button button-secondary" type="button" data-person="${h(person.id)}">View profile</button></div>
    <h4>Follow a parent</h4>
    ${options ? `<div class="branch-parents">${options}</div>` : `<p class="branch-end">${depth >= state.generations ? 'You reached the selected generation limit. Choose more generations above to continue.' : 'No parents are recorded on this branch.'}</p>`}`;
  if (focus) $('branch-current-name').focus({preventScroll:true});
}

function renderTree({ center = false } = {}) {
  if (!family || state.view !== 'tree') return;
  const focus = people.get(state.focusId);
  layout = treeLayout(people, state.focusId, state.generations, state.branch, state.expanded);
  const total = Math.max(0, ancestors(people, state.focusId, state.generations, state.branch).size - 1);
  $('tree-title').textContent = state.focusId === state.viewerId ? 'Your family tree' : `${focus.givenName || focus.name}’s family tree`;
  $('tree-subtitle').textContent = state.treeMode === 'family' ? 'Choose a person to see their family.' : 'Select a branch to expand it. Drag or scroll to move around the chart.';
  const known = ancestors(people, state.focusId, state.generations, state.branch);
  const reached = Math.max(...[...known.values()].map(node => node.depth));
  const researchCount = [...known.values()].filter(row => row.depth > 0 && people.get(row.id).researchOnly).length;
  $('tree-summary').textContent = `${total} connected ${total === 1 ? 'ancestor' : 'ancestors'}${researchCount ? ` (${researchCount} through a possible link)` : ''} · records reach ${reached} of ${state.generations} selected generations`;
  $('tree-breadcrumb').innerHTML = `<button type="button" data-home-view>${h(nameOf(people.get(state.viewerId)))}</button>${state.focusId !== state.viewerId ? `<span class="breadcrumb-divider">/</span><span>${h(nameOf(focus))}</span><span class="breadcrumb-relation">${h(relationship(state.focusId))}</span>` : '<span class="breadcrumb-relation">You</span>'}`;
  document.querySelectorAll('[data-tree-mode]').forEach(button => { const active = button.dataset.treeMode === state.treeMode; button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active)); });
  $('family-generations').hidden = state.treeMode !== 'family';
  $('family-browser').hidden = state.treeMode !== 'family';
  $('family-shortcuts').hidden = state.treeMode !== 'family' || !phoneTree.matches;
  const phoneChart = state.treeMode === 'chart' && phoneTree.matches;
  const branchChart = phoneChart && !fullChartOnPhone;
  $('chart-presentation').hidden = !phoneChart;
  $('chart-branch').hidden = !branchChart;
  $('chart-area').hidden = state.treeMode !== 'chart' || branchChart;
  document.querySelectorAll('[data-chart-display]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.chartDisplay === (fullChartOnPhone ? 'full' : 'branch')));
  });
  if ($('browse-generations')) $('browse-generations').hidden = state.treeMode !== 'family';
  renderFamily(known);
  if (branchChart) renderBranchChart();
  $('tree-empty').hidden = total > 0;
  if (!total) $('tree-empty').textContent = 'This is where this branch begins for now. Explore the profile or choose another person to keep going.';
  $('tree-nodes').innerHTML = layout.nodes.map(node => {
    const person = node.person;
    const markers = personMarkers(person);
    const markerNames = markers.length ? `. ${markers.map(marker => markerLabels[marker]).join(', ')}` : '';
    const expanded = state.expanded.has(node.id);
    const count = ancestorCount(people, node.id, state.generations - node.depth);
    return `<div class="tree-node" style="left:${node.x}px;top:${node.y}px;width:${CARD.width}px;height:${CARD.height}px" data-node-key="${node.key}">
      <button type="button" class="person-card branch-${node.side}${node.depth === 0 ? ' is-focus' : ''}${state.selectedId === node.id ? ' is-selected' : ''}" data-person="${h(node.id)}" aria-label="${h(nameOf(person))}, ${h(relationship(node.id))}${markerNames}. Open profile${vitalPlace(person, 'birth') ? `. Born ${h(vitalPlace(person, 'birth'))}` : ''}${vitalPlace(person, 'death') ? `. Died ${h(vitalPlace(person, 'death'))}` : ''}">
        ${avatar(person)}<span class="person-info"><span class="person-relation"><span class="person-relation-label">${node.depth === 0 ? 'Tree focus' : h(relationship(node.id))}</span>${markerBadges(markers)}</span><span class="person-name">${h(nameOf(person))}</span><span class="person-dates">${h(lifeLabel(person))}</span>${cardPlaces(person, true)}</span>
      </button>${node.expandable ? `<button type="button" class="node-expand${expanded ? ' is-expanded' : ''}" data-expand="${h(node.id)}" aria-expanded="${expanded}" aria-label="${expanded ? 'Collapse' : 'Show'} parents of ${h(nameOf(person))}" title="${expanded ? 'Collapse branch' : `${count} earlier family members`}">${icon(expanded ? 'minus' : 'expand')}<span>${expanded ? '' : count}</span></button>` : ''}
    </div>`;
  }).join('');
  $('tree-lines').setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
  $('tree-lines').innerHTML = layout.edges.map(({ from, to }) => {
    const x1 = from.x + CARD.width, y1 = from.y + CARD.height / 2, x2 = to.x, y2 = to.y + CARD.height / 2, middle = (x1 + x2) / 2;
    return `<path class="tree-connection branch-${to.side}${to.person.researchOnly ? ' is-possible' : ''}" d="M${x1},${y1} H${middle - 8} Q${middle},${y1} ${middle},${y1 + Math.sign(y2-y1)*8} V${y2 - Math.sign(y2-y1)*8} Q${middle},${y2} ${middle + 8},${y2} H${x2}"/>`;
  }).join('');
  applyZoom();
  if (center && !$('chart-area').hidden) centerChart(phoneChart ? chartPath.at(-1) : state.focusId);
  const expandButton = $('expand-all');
  if (expandButton) {
    const allShown = layout.nodes.every(node => !node.expandable || state.expanded.has(node.id));
    expandButton.textContent = allShown && total > 2 ? 'Show overview' : 'Expand all';
    expandButton.dataset.expanded = String(allShown);
  }
}

function siblingContext(personId, siblingId) {
  const connection = siblingConnection(people, personId, siblingId);
  if (!connection) return '';
  if (connection.type === 'full') return 'Same parents';
  if (connection.type === 'recorded') return 'Sibling named in records';
  if (connection.type === 'half' && !connection.parentIds.length) return 'Half sibling named in records';
  const parent = nameOf(people.get(connection.parentIds[0]));
  if (connection.type === 'half') return 'Half sibling through ' + parent;
  if (connection.type === 'possible') return 'Possible shared parent: ' + parent;
  return 'One shared parent recorded: ' + parent;
}

function familyTile(person, context = '') {
  return `<div class="family-relative">${personButton(person, 'family-person', context)}<button type="button" class="family-center" data-family-focus="${h(person.id)}" aria-label="Explore the family of ${h(nameOf(person))}">Their family</button></div>`;
}
function renderFamily(known) {
  const focus = people.get(state.focusId);
  const tiles = ids => ids.map(id => people.get(id)).filter(Boolean).map(person => familyTile(person)).join('');
  const parents = parentIds(focus, people).filter(id => state.branch === 'both' || (state.branch === 'maternal' ? id === focus.motherId : id === focus.fatherId));
  const siblings = siblingIds(people, focus.id), bloodAunts = [...new Set(parents.flatMap(id => siblingIds(people, id)))], aunts = [...new Set([...bloodAunts, ...bloodAunts.flatMap(id => people.get(id).spouses || [])])];
  const previous = people.get(state.trail.at(-1));
  $('family-focus').innerHTML = `${previous ? `<button type="button" class="button button-secondary family-previous" data-family-back>Back to ${h(nameOf(previous))}</button>` : ''}<div class="family-focus-card">${avatar(focus, 'profile-avatar')}<div><p class="eyebrow">${h(relationship(focus.id))}</p><h3 class="name-with-markers" tabindex="-1"><span>${h(nameOf(focus))}</span>${markerBadges(personMarkers(focus))}</h3><p>${h(lifeLabel(focus))}</p>${cardPlaces(focus)}</div><button type="button" class="secondary-button" data-person="${h(focus.id)}">View profile</button></div>`;
  $('family-parents').innerHTML = `<h3>Parents</h3><div class="family-grid">${parents.length ? tiles(parents) : '<p class="muted">No earlier parents are connected yet. The profile shows the sources we have.</p>'}</div>`;
  const siblingTiles = siblings.map(id => familyTile(people.get(id), siblingContext(focus.id, id))).join('');
  $('family-siblings').innerHTML = `<h3>Siblings</h3><div class="family-grid">${siblingTiles || `<p class="muted">${h(focus.siblingResearch?.note || 'No siblings recorded.')}</p>`}</div><h3>Aunts &amp; uncles</h3><div class="family-grid">${aunts.length ? tiles(aunts) : '<p class="muted">No aunts or uncles are recorded here yet. Open a parent or grandparent’s family to explore further.</p>'}</div>`;
  $('family-children').innerHTML = `<h3>Children in this tree</h3><div class="family-grid">${focus.children?.length ? tiles(focus.children) : '<p class="muted">No children recorded.</p>'}</div>${focus.spouses?.length ? `<h3>Spouse${focus.spouses.length > 1 ? 's' : ''}</h3><div class="family-grid">${tiles(focus.spouses)}</div>` : ''}`;
  $('family-trail').innerHTML = state.trail.length ? `<span>Recently explored</span>${[...new Set(state.trail)].map(id => `<button type="button" data-family-focus="${h(id)}">${h(nameOf(people.get(id)))}</button>`).join('')}` : '';
  state.familyGeneration = Math.min(state.generations, Math.max(2, state.familyGeneration));
  const rows = [...known.values()].filter(node => node.depth === state.familyGeneration);
  const ancestorTiles = rows.map(({id}) => {
    const count = siblingIds(people, id).length;
    const label = count ? `${count} ${count === 1 ? 'sibling' : 'siblings'} recorded` : '';
    return familyTile(people.get(id), label);
  }).join('');
  const generationButtons = Array.from({length: state.generations - 1}, (_, i) => i + 2).map(depth => `<button type="button" data-generation-level="${depth}" aria-controls="family-older" aria-pressed="${depth === state.familyGeneration}"><strong>${depth}</strong><span>${h(generationLabel(depth))}</span><small>${[...known.values()].filter(node => node.depth === depth).length} known</small></button>`);
  $('family-generation-levels').innerHTML = generationButtons.slice(0, 4).join('');
  $('family-earlier-levels').innerHTML = generationButtons.slice(4).join('');
  const earlier = $('earlier-generations');
  earlier.hidden = generationButtons.length <= 4;
  if (state.familyGeneration >= 6) earlier.open = true;
  $('family-older').innerHTML = `<h3 id="family-level-title" tabindex="-1">${h(generationLabel(state.familyGeneration))}</h3><div class="family-grid">${rows.length ? ancestorTiles : '<p class="muted">No connected ancestors have been established at this level yet. Earlier names mentioned in surname research are kept separate until the family connection can be supported.</p>'}</div>`;
  const oldest = [...known.values()].filter(row => row.depth > 0).map(row => people.get(row.id)).filter(p => p.birth?.year).sort((a,b) => a.birth.year - b.birth.year)[0];
  const possible = [...known.values()].filter(row => row.depth > 0 && people.get(row.id).researchOnly).length;
  $('family-upcoming').innerHTML = `<p><strong>${known.size - 1} connected ancestors${possible ? `, including ${possible} through a possible connection` : ''}</strong> within ${state.generations} generations of ${h(nameOf(focus))}.${oldest ? ` Earliest recorded birth in this view: ${h(nameOf(oldest))}, ${h(birthLabel(oldest))}.` : ''} Empty levels show where the connected records end.</p>`;
  if ($('research-toggle')) $('research-toggle').checked = state.includeResearch;
  if ($('research-control')) $('research-control').hidden = !(family.researchLinks || []).length;
  if ($('research-status')) $('research-status').textContent = state.includeResearch ? 'Possible connections are visible. The earlier Blodgett branch depends on probable parent links; its people and profiles are labeled.' : 'Showing established family connections. Turn this on to explore the probable earlier Blodgett branch separately.';
}

function applyZoom() {
  if (!layout) return;
  const stage = $('tree-stage'), viewport = $('tree-viewport');
  stage.style.width = `${Math.max(viewport.clientWidth, layout.width * state.zoom)}px`;
  stage.style.height = `${Math.max(viewport.clientHeight - 2, layout.height * state.zoom)}px`;
  for (const id of ['tree-nodes', 'tree-lines']) {
    $(id).style.width = `${layout.width}px`; $(id).style.height = `${layout.height}px`;
    $(id).style.transform = `scale(${state.zoom})`; $(id).style.transformOrigin = '0 0';
  }
  $('zoom-out').disabled = state.zoom <= 0.18;
  $('zoom-in').disabled = state.zoom >= 1.6;
  $('fit-tree').title = `Fit whole tree · current zoom ${Math.round(state.zoom * 100)}%`;
}
function centerChart(id = state.focusId) {
  const node = layout?.nodes.find(candidate => candidate.id === id) || layout?.nodes[0];
  if (!node) return;
  const viewport = $('tree-viewport');
  viewport.scrollLeft = Math.max(0, (node.x + CARD.width / 2) * state.zoom - viewport.clientWidth / 2);
  viewport.scrollTop = Math.max(0, (node.y + CARD.height / 2) * state.zoom - viewport.clientHeight / 2);
}
function zoomBy(multiplier) {
  const viewport = $('tree-viewport'), previous = state.zoom;
  const cx = (viewport.scrollLeft + viewport.clientWidth / 2) / previous;
  const cy = (viewport.scrollTop + viewport.clientHeight / 2) / previous;
  state.zoom = Math.max(Math.min(previous, 0.18), Math.min(1.6, previous * multiplier));
  applyZoom(); viewport.scrollLeft = cx * state.zoom - viewport.clientWidth / 2; viewport.scrollTop = cy * state.zoom - viewport.clientHeight / 2;
}
function fitTree() {
  if (!layout) return;
  const viewport = $('tree-viewport');
  state.zoom = Math.max(0.001, Math.min(1, (viewport.clientWidth - 36) / layout.width, (viewport.clientHeight - 30) / layout.height));
  applyZoom(); viewport.scrollTop = 0; viewport.scrollLeft = 0;
}

function personButton(person, className = 'directory-card', context = '') {
  return `<button type="button" class="${className}" data-person="${h(person.id)}">${avatar(person, 'directory-avatar')}<span class="directory-info"><strong class="name-with-markers"><span>${h(nameOf(person))}</span>${markerBadges(personMarkers(person))}</strong><span>${h(relationship(person.id))}</span>${context ? `<span class="sibling-context">${h(context)}</span>` : ''}<span class="directory-dates">${h(lifeLabel(person))}</span>${cardPlaces(person)}${researchBadge(person)}</span></button>`;
}
function renderPeople() {
  const direct = ancestors(people, state.viewerId, 20);
  const found = searchPeople(people, $('people-filter').value).filter(person => state.peopleScope === 'all' || (state.peopleScope === 'ancestors' ? person.id !== state.viewerId && direct.has(person.id) : !direct.has(person.id))).filter(person => state.lifeFilter === 'all' || (state.lifeFilter === 'living' ? person.living : state.lifeFilter === 'unknown' ? person.lifeStatus === 'unknown' : state.lifeFilter === 'deceased' ? person.lifeStatus === 'deceased' : person.lifeStatus === 'deceased' && deathPrecision(person) === state.lifeFilter));
  $('people-list-title').textContent = $('people-filter').value.trim() ? 'Matching relatives' : 'Family members';
  const viewerIndex = found.findIndex(person => person.id === state.viewerId);
  if (viewerIndex > 0) found.unshift(...found.splice(viewerIndex, 1));
  const coverage = mortalitySummary(people);
  $('death-coverage').textContent = `${coverage.deceased} deceased relatives: ${coverage.dated} have a recorded death year or date, ${coverage.bounded} have a range or bound, and ${coverage.missing} still need a death year.`;
  document.querySelectorAll('[data-people-scope]').forEach(button => { const active = button.dataset.peopleScope === state.peopleScope; button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active)); });
  if ($('people-count')) $('people-count').textContent = `${found.length} ${found.length === 1 ? 'person' : 'people'}`;
  $('people-list').innerHTML = found.length ? found.map(person => personButton(person)).join('') : `<div class="empty-state"><h3>No family members match these filters</h3><p>Try a first name, surname or place, or search everyone.</p><button type="button" class="secondary-button" data-reset-people>Search everyone</button></div>`;
}

async function renderPlaces() {
  try {
    placesView ||= import('./places.js').then(({createPlacesView}) => createPlacesView($('view-places'), {nameOf, relationship}));
    const mapView = await placesView;
    if (state.view === 'places') await mapView.render({people, viewerId:state.viewerId, generations:state.generations});
  } catch (error) {
    const message = $('places-loading');
    if (message) {
      placesView = null;
      message.textContent = 'The map could not load. Reopen Places to try again.';
    }
    console.error(error);
  }
}
function mediaCard(item) {
  return `<button type="button" class="media-card" data-media="${h(item.id)}"><span class="media-image">${asset(item.src) ? `<img src="${h(asset(item.src))}" loading="lazy" alt="">` : icon('book')}<span class="media-kind">${h(item.kind === 'photo' ? 'Photograph' : item.kind === 'place' ? 'Place' : 'Document')}</span></span><span class="media-card-body"><span class="media-year">${h(item.dateLabel || item.year || 'Family archive')}</span><strong>${h(item.title)}</strong><span>${h(item.caption || item.description || '')}</span></span></button>`;
}
function renderArchive() {
  const items = media.filter(item => state.mediaFilter === 'all' || item.kind === state.mediaFilter);
  document.querySelectorAll('[data-media-filter]').forEach(button => { const active = state.mediaFilter === button.dataset.mediaFilter; button.classList.toggle('is-active', active); button.setAttribute('aria-pressed', String(active)); });
  $('archive-grid').innerHTML = items.length ? items.map(mediaCard).join('') : '<div class="empty-state"><h3>A little more to discover</h3><p>There are no items in this part of the archive yet.</p></div>';
}
function sourceMarkup(ids) {
  return [...new Set(ids || [])].map(id => sources.get(id)).filter(Boolean).map(source => `<li class="source-item"><button type="button" class="text-button source-link" data-source="${h(source.id)}">${h(source.title)}</button><small>${h(source.type || 'Family source')}${source.detail ? ` · ${h(source.detail)}` : ''}</small></li>`).join('');
}
function availableStories() { return (family.stories || []).filter(story => state.includeResearch || !story.researchOnly); }
function storyConnection(id) {
  const person = people.get(id);
  return person ? storyConnectionSentence(nameOf(person), relationship(id)) : '';
}
function storyScenes(story) {
  return story.scenes?.length ? story.scenes : [{id: story.id + '-overview', text: story.body, textTemplate: story.bodyTemplate, personIds: story.personIds, sourceIds: story.sourceIds}];
}
function storyPicture(scene) {
  const item = media.find(item => item.id === scene.mediaId);
  if (item && asset(item.src)) return {src:item.src, alt:item.title, caption:scene.image?.caption || item.caption || item.title, action:`data-media="${h(item.id)}"`, label:'Read this image and its notes', photograph:item.kind === 'photo'};
  const image = scene.image;
  if (image && asset(image.src)) {
    const source = (scene.sourceIds || []).map(id=>sources.get(id)).find(source=>source?.reading?.images?.some(page=>page.src === image.src)) || sources.get(scene.sourceIds?.[0]);
    return {src:image.src,alt:image.alt || scene.title,caption:image.caption || '',action:source ? `data-source="${h(source.id)}" data-source-image="${h(image.src)}"` : '',label:'Read the original source and saved pages'};
  }
  return null;
}
function storyPeopleMarkup(ids, className = 'story-family') {
  return `<div class="${className}">${[...new Set(ids || [])].map(id=>people.get(id)).filter(Boolean).map(person=>`<button type="button" class="text-button story-person" data-person="${h(person.id)}"><strong>${h(nameOf(person))}</strong><span>${h(relationship(person.id))}</span></button>`).join('')}</div>`;
}
function storyDistance(story) {
  return Math.min(...(story.personIds || []).filter(id=>people.has(id)).map(id=>connectionPath(people,state.viewerId,id).length || Infinity));
}
function storyInBranch(story, branch) {
  if (branch === 'both') return true;
  const parent = people.get(state.viewerId)?.[branch === 'paternal' ? 'fatherId' : 'motherId'];
  return Boolean(parent && story.personIds?.some(id=>connectionPath(people,state.viewerId,id)[1] === parent));
}
function renderStories() {
  const stories = availableStories(), opened = stories.find(story=>story.id === storyState.id);
  if (!opened) storyState.id = '';
  $('story-hero').hidden = Boolean(opened);
  $('stories-browse').hidden = Boolean(opened);
  $('story-reader').hidden = !opened;
  if (opened) { renderStoryReader(opened); return; }
  const needle = storyState.query.trim().toLocaleLowerCase();
  const found = stories.filter(story => {
    if (!storyInBranch(story, storyState.branch)) return false;
    if (!needle) return true;
    const names = (story.personIds || []).map(id => people.get(id)?.name);
    const pages = (story.scenes || []).flatMap(scene => [scene.title, personalizeStory(scene.textTemplate || scene.text, storyConnection)]);
    return [story.title, story.subtitle, story.excerpt, personalizeStory(story.bodyTemplate || story.body, storyConnection), ...names, ...pages]
      .join(' ').toLocaleLowerCase().includes(needle);
  }).sort((a,b)=>storyDistance(a)-storyDistance(b));
  if (!needle && storyState.branch === 'both') {
    const feature = found.findIndex(story => story.id === 'carol-bill-family');
    if (feature > 0) found.unshift(...found.splice(feature, 1));
  }
  $('story-filter').value = storyState.query;
  $('story-viewer').textContent = `Showing stories closest to ${nameOf(people.get(state.viewerId))} first.`;
  $('story-count').textContent = `${found.length} ${found.length === 1 ? 'story' : 'stories'}`;
  document.querySelectorAll('[data-story-branch]').forEach(button=>{const active=button.dataset.storyBranch===storyState.branch;button.classList.toggle('is-active',active);button.setAttribute('aria-pressed',String(active));});
  $('stories-grid').innerHTML = found.map(story=>{
    const scenes = storyScenes(story);
    const pictures = scenes.map(storyPicture).filter(Boolean);
    const illustration = pictures.find(picture => picture.photograph) || pictures[0];
    const primary = (story.personIds || []).map(id=>people.get(id)).find(Boolean);
    const fallback = !illustration && primary && media.find(item=>item.personIds?.includes(primary.id) && story.sourceIds?.includes(item.sourceId) && asset(item.src));
    const picture = story.id === 'carol-bill-family'
      ? {src:'assets/atlas-waldoboro-postcard.jpg',alt:'Friendship Street, Waldoboro, circa 1920. Public-domain postcard via Wikimedia Commons.'}
      : illustration || (fallback ? {src:fallback.src,alt:fallback.title} : null);
    const copy = personalizeStory(story.bodyTemplate || story.body, storyConnection);
    const excerpt = story.excerpt || copy;
    const topic = story.subtitle;
    return `<article class="story-card${picture ? ' has-illustration' : ''}">${picture ? `<button type="button" class="story-image" data-story="${h(story.id)}" aria-label="Read story: ${h(story.title)}"><img src="${h(asset(picture.src))}" alt="${h(picture.alt)}" loading="lazy"></button>` : ''}<div class="story-body">${topic ? `<p class="eyebrow">${h(topic)}</p>` : ''}<h3>${h(story.title)}</h3>${story.researchOnly ? '<span class="research-badge">Possible connection</span>' : ''}<p>${h(excerpt)}</p><button type="button" class="primary-button story-read-button" data-story="${h(story.id)}">Read story</button></div></article>`;
  }).join('') || '<div class="empty-state"><h3>No stories match this search</h3><p>Try another name or include both sides of the family.</p><button type="button" class="secondary-button" data-reset-stories>Show all stories</button></div>';
}
function storySceneMarkup(scene, index) {
  const picture = storyPicture(scene);
  const paragraphs = personalizeStory(scene.textTemplate || scene.text, storyConnection).split(/\n\s*\n/).filter(Boolean);
  const image = picture ? `<figure class="story-scene-figure">${picture.action ? `<button type="button" class="story-scene-image" ${picture.action} aria-label="${h(picture.label)}: ${h(picture.alt)}">` : '<div class="story-scene-image">'}<img src="${h(asset(picture.src))}" alt="${h(picture.alt)}" loading="lazy">${picture.action ? '<span>Read original and notes</span></button>' : '</div>'}${picture.caption ? `<figcaption>${h(picture.caption)}</figcaption>` : ''}</figure>` : '';
  const headingId = scene.title ? `story-scene-${index}-title` : 'story-reader-title';
  const hasPeople = scene.personIds?.length;
  const hasSources = scene.sourceIds?.length;
  const notes = hasPeople || hasSources ? `<details class="story-sources story-scene-notes"><summary>${hasPeople && hasSources ? 'People and sources' : hasPeople ? 'People in this section' : 'Sources'}</summary>${hasPeople ? storyPeopleMarkup(scene.personIds) : ''}${hasSources ? `<ul class="source-list">${sourceMarkup(scene.sourceIds)}</ul>` : ''}</details>` : '';
  return `<article class="story-scene" aria-labelledby="${headingId}"><div class="story-scene-copy">${scene.title ? `<h4 id="${headingId}" tabindex="-1">${h(scene.title)}</h4>` : ''}<div class="story-narrative">${paragraphs.map(text=>`<p>${h(text)}</p>`).join('')}</div></div>${image}${notes}</article>`;
}
function renderStoryReader(story) {
  const scenes = storyScenes(story);
  storyState.page = Math.min(Math.max(0,storyState.page),scenes.length-1);
  const primary = (story.personIds || []).map(id=>people.get(id)).find(Boolean);
  const connection = primary ? storyConnection(primary.id) : '';
  const related = (storyState.all || storyState.page === scenes.length - 1) &&
    availableStories().filter(other => story.relatedStoryIds?.includes(other.id));
  $('story-reader').innerHTML = `
    <div class="story-reader-navigation"><button type="button" class="secondary-button" data-close-story>Back to stories</button><button type="button" class="text-button" data-home-view>My family tree</button></div>
    <header class="story-reader-heading">${story.subtitle ? `<p class="eyebrow">${h(story.subtitle)}</p>` : ''}<h3 id="story-reader-title" tabindex="-1">${h(story.title)}</h3>${connection ? `<p>${h(connection)}</p>` : ''}${story.researchOnly ? '<p class="story-research-note">Possible connection: this story follows the optional research branch.</p>' : ''}</header>
    ${scenes.length > 1 ? `<div class="story-reading-controls"><div class="story-reading-mode" role="group" aria-label="How to read this story"><button type="button" data-story-mode="all" aria-pressed="${storyState.all}">Full story</button><button type="button" data-story-mode="pages" aria-pressed="${!storyState.all}">Page by page</button></div>${storyState.all ? '' : `<span id="story-progress" role="status">Page ${storyState.page+1} of ${scenes.length}</span>`}</div>` : ''}
    <div id="story-scenes" class="story-scenes${storyState.all ? ' is-continuous' : ''}">${storyState.all ? scenes.map(storySceneMarkup).join('') : storySceneMarkup(scenes[storyState.page],storyState.page)}</div>
    ${scenes.length > 1 && !storyState.all ? `<nav class="story-page-navigation" aria-label="Story pages"><button id="story-previous" type="button" class="secondary-button" data-story-step="-1" ${storyState.page===0?'disabled':''}>Previous page</button><span>Page ${storyState.page+1} of ${scenes.length}</span><button id="story-next" type="button" class="primary-button" data-story-step="1" ${storyState.page===scenes.length-1?'disabled':''}>Next page</button></nav>` : ''}
    ${related?.length ? `<section class="story-related"><h4>Read next</h4>${related.map(next => `<button type="button" class="secondary-button" data-story="${h(next.id)}">${h(next.title)}</button>`).join('')}</section>` : ''}
    <footer class="story-reader-footer"><button type="button" class="secondary-button" data-close-story>Back to stories</button><details class="story-sources"><summary>All sources for this story</summary><ul class="source-list">${sourceMarkup(story.sourceIds)}</ul></details></footer>`;
}
function focusStory() {
  const title = $('story-reader-title');
  title?.focus({preventScroll:true});
  if (title) { const header=document.querySelector('.topbar').getBoundingClientRect().height; window.scrollTo({top:Math.max(0,window.scrollY+$('story-reader').getBoundingClientRect().top-header-12),behavior:'instant'}); }
}
function openStory(id) {
  if (!availableStories().some(story=>story.id===id)) return;
  if (!storyState.id || state.view !== 'stories') {
    storyState.returnStory = id;
    storyState.returnScroll = state.view === 'stories' ? window.scrollY : 0;
  }
  if (state.view !== 'stories') { storyState.branch = 'both'; storyState.query = ''; }
  storyState.id = id; storyState.page = 0; storyState.all = true;
  setView('stories'); focusStory();
}
function closeStory() {
  const id = storyState.returnStory || storyState.id;
  storyState.id = ''; storyState.page = 0; storyState.all = false;
  storyState.returnStory = '';
  renderStories(); remember(true);
  document.querySelector(`#stories-grid [data-story="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
  window.scrollTo({top:storyState.returnScroll,left:0,behavior:'instant'});
}

function showPerson(id, trigger, previousProfile) {
  const person = people.get(id);
  if (!person) return;
  const panel = $('person-panel');
  if (panel.hidden) {
    state.profileHistory = [];
    lastProfileTrigger = trigger || document.activeElement;
  } else if (!previousProfile && state.selectedId !== id) {
    const personButtons = [...panel.querySelectorAll('[data-person]')];
    state.profileHistory.push({ id: state.selectedId, scrollTop: panel.scrollTop, triggerIndex: personButtons.indexOf(trigger) });
  }
  state.selectedId = id;
  const relatedMedia = media.filter(item => item.personIds?.includes(id));
  const relatedStories = availableStories().filter(story=>story.personIds?.includes(id) || story.scenes?.some(scene=>scene.personIds?.includes(id)));
  const parents = parentIds(person, people).map(pid => people.get(pid));
  const children = (person.children || []).map(pid => people.get(pid)).filter(Boolean);
  const spouses = (person.spouses || []).map(pid => people.get(pid)).filter(Boolean);
  const siblings = siblingIds(people, id).map(pid => people.get(pid));
  const siblingResearch = person.siblingResearch;
  const siblingSection = siblings.length
    ? siblings.map(sibling => personButton(sibling, 'related-person', siblingContext(id, sibling.id))).join('')
    : siblingResearch
      ? `<p class="profile-note">${h(siblingResearch.note)}</p><ul class="source-list">${sourceMarkup(siblingResearch.sourceIds)}</ul>`
      : '<p class="muted">No siblings are recorded for this person yet.</p>';
  const aunts = auntUncleIds(people, id).map(pid => people.get(pid));
  const events = chronologicalEvents(person.events);
  const researchLink = (family.researchLinks || []).find(link => link.childId === id || link.parentId === id);
  const path = connectionPath(people, state.viewerId, id);
  $('person-content').innerHTML = `<div class="profile-hero">${avatar(person, 'profile-avatar', true)}<p class="eyebrow">${h(relationship(id))}</p><h2 id="profile-name">${h(nameOf(person))}</h2><p class="profile-meta">${h(lifeLabel(person))}</p>${markerBadges(personMarkers(person), true)}${researchBadge(person)}</div>
    ${person.researchOnly || researchLink ? `<section class="connection-note"><h3>Earlier family research</h3>${researchLink?.notes ? `<p>${h(researchLink.notes)}</p>` : ''}${researchLink?.sourceIds?.length ? `<ul class="source-list">${sourceMarkup(researchLink.sourceIds)}</ul>` : ''}</section>` : ''}
    <div class="profile-actions"><button type="button" class="primary-button" data-focus="${h(id)}">Explore this branch</button><button type="button" class="secondary-button" data-copy-profile="${h(id)}">Copy profile link</button></div>
    <nav class="profile-shortcuts" aria-label="In this family profile"><button type="button" data-profile-jump="profile-family">Family</button><button type="button" data-profile-jump="profile-siblings">Siblings</button>${relatedStories.length ? '<button type="button" data-profile-jump="profile-stories">Stories</button>' : ''}<button type="button" data-profile-jump="profile-sources">Records</button></nav>
    <section class="detail-section"><h3>Life details</h3><dl class="profile-vitals"><div><dt>Born</dt><dd>${h(person.living ? person.birth?.year || 'Private' : person.birth?.date || person.birth?.year || 'Date not recorded')}${person.living ? '' : profilePlace(person, 'birth')}</dd></div><div><dt>${person.lifeStatus === 'deceased' ? 'Died' : 'Life status'}</dt><dd>${h(person.lifeStatus === 'deceased' ? person.death?.date || person.death?.year || 'Date not recorded' : person.living ? 'Living' : 'Not yet confirmed')}${person.lifeStatus === 'deceased' ? profilePlace(person, 'death') : ''}</dd></div></dl>${person.aliases?.length ? `<p class="profile-note">Also recorded as: ${h(person.aliases.join('; '))}.</p>` : ''}${person.deathResearch?.note ? `<p class="profile-note">${h(person.deathResearch.note)}</p>${person.deathResearch.sourceIds?.length ? `<ul class="source-list">${sourceMarkup(person.deathResearch.sourceIds)}</ul>` : ''}` : ''}</section>
    <section class="detail-section"><h3>About ${h(person.givenName || nameOf(person))}</h3><p>${h(person.summary || '')}</p>${(person.notes || []).filter(note => !note.toLowerCase().includes('exact birth dates')).map(note => `<p class="profile-note">${h(note)}</p>`).join('')}</section>
    ${relatedStories.length ? `<section id="profile-stories" class="detail-section profile-stories profile-jump-target"><h3 tabindex="-1">Stories about this person</h3>${relatedStories.map(story=>`<button type="button" class="profile-story-button" data-story="${h(story.id)}"><strong>${h(story.title)}</strong><span>Read story${story.scenes?.length>1 ? ` · ${story.scenes.length} pages` : ''}</span></button>`).join('')}</section>` : ''}
    ${path.length > 1 ? `<section class="detail-section"><h3>How you connect</h3><ol class="connection-path">${path.map(pid => `<li><button type="button" class="text-button" data-person="${h(pid)}">${h(nameOf(people.get(pid)))}</button><small>${h(relationship(pid))}</small></li>`).join('')}</ol></section>` : ''}
    ${events.length ? `<section class="detail-section"><h3>Life & milestones</h3><ol class="timeline">${events.map(event => `<li class="timeline-event"><span class="timeline-dot"></span><span class="timeline-date">${h(event.date || 'Date to discover')}</span><strong>${h(event.type)}</strong>${event.place ? `<p>${h(event.place)}</p>` : ''}${event.description ? `<p class="timeline-description">${h(event.description)}</p>` : ''}</li>`).join('')}</ol></section>` : ''}
    <section id="profile-family" class="detail-section profile-jump-target"><h3 tabindex="-1">Family connections</h3>${parents.length ? `<h4>Parents</h4>${parents.map(p => personButton(p, 'related-person')).join('')}` : '<p class="muted">Earlier parents have not yet been added to this branch.</p>'}${aunts.length ? `<h4>Aunts &amp; uncles</h4>${aunts.map(p => personButton(p, 'related-person')).join('')}` : ''}${spouses.length ? `<h4>Spouse${spouses.length > 1 ? 's' : ''}</h4>${spouses.map(p => personButton(p, 'related-person')).join('')}` : ''}${children.length ? `<h4>Children in this tree</h4>${children.map(p => personButton(p, 'related-person')).join('')}` : ''}</section>
    <section id="profile-siblings" class="detail-section profile-jump-target"><h3 tabindex="-1">Siblings of ${h(nameOf(person))}</h3>${siblingSection}</section>
    ${relatedMedia.length ? `<section class="detail-section"><h3>From the family archive</h3><div class="gallery-grid">${relatedMedia.map(item => `<button type="button" class="gallery-tile" data-media="${h(item.id)}"><img src="${h(asset(item.src))}" alt="" loading="lazy"><span>${h(item.title)}</span></button>`).join('')}</div></section>` : ''}
    <section id="profile-sources" class="detail-section profile-jump-target"><h3 tabindex="-1">Records & sources</h3><ul class="source-list">${sourceMarkup(person.sourceIds)}</ul></section>`;
  panel.hidden = false; panel.setAttribute('aria-labelledby', 'profile-name');
  panel.scrollTo({top:previousProfile?.scrollTop || 0,behavior:'instant'});
  $('profile-back').setAttribute('aria-label', state.profileHistory.length ? 'Back to the previous profile' : 'Back to where you were');
  if ($('panel-backdrop')) $('panel-backdrop').hidden = false;
  document.querySelector('.app-shell').inert = true;
  document.body.classList.add('profile-open');
  document.querySelectorAll('.person-card').forEach(button => button.classList.toggle('is-selected', button.dataset.person === id));
  const previousTrigger = previousProfile?.triggerIndex >= 0 && panel.querySelectorAll('[data-person]')[previousProfile.triggerIndex];
  (previousTrigger || $('profile-back')).focus({ preventScroll: true });
}
function closePerson() {
  if ($('person-panel').hidden) return;
  $('person-panel').hidden = true; document.body.classList.remove('profile-open'); state.selectedId = null;
  state.profileHistory = [];
  if ($('panel-backdrop')) $('panel-backdrop').hidden = true;
  document.querySelector('.app-shell').inert = false;
  document.querySelectorAll('.person-card.is-selected').forEach(button => button.classList.remove('is-selected'));
  if (lastProfileTrigger?.isConnected && lastProfileTrigger.getClientRects().length) lastProfileTrigger.focus({ preventScroll: true });
  else $('global-search').focus({ preventScroll: true });
  void checkLatestFamily();
}
function showMedia(id) { reader.openMedia(id); }
function renderIdentity(query = $('identity-input').value) {
  const needle = query.trim().toLocaleLowerCase();
  const score = person => nameOf(person).toLocaleLowerCase() === needle ? 2 : nameOf(person).toLocaleLowerCase().startsWith(needle) ? 1 : 0;
  identityMatches = searchPeople(people, query).sort((a, b) => (needle ? score(b) - score(a) : Number(b.id === state.viewerId) - Number(a.id === state.viewerId)) || Number(b.living) - Number(a.living) || a.name.localeCompare(b.name));
  identityActiveIndex = needle && identityMatches.length ? 0 : -1;
  $('identity-suggestions').innerHTML = identityMatches.map(person => `<button type="button" role="option" tabindex="-1" id="identity-option-${h(person.id)}" aria-selected="${person.id === state.viewerId}" class="identity-suggestion${person.id === state.viewerId ? ' is-current' : ''}" data-identity="${h(person.id)}">${avatar(person, 'directory-avatar')}<span class="identity-suggestion-copy"><strong>${h(nameOf(person))}</strong><small>${h(lifeLabel(person))}</small></span>${person.id === state.viewerId ? '<span class="identity-selected">Viewing</span>' : ''}</button>`).join('') || '<p class="identity-empty">No matching name yet. Try a different spelling or another family member.</p>';
  $('identity-suggestions').hidden = false;
  $('identity-input').setAttribute('aria-expanded', 'true');
  $('identity-status').textContent = `${identityMatches.length} matching family ${identityMatches.length === 1 ? 'member' : 'members'}.`;
  highlightIdentity();
}
function highlightIdentity(scroll = false) {
  const options = $('identity-suggestions').querySelectorAll('[role="option"]');
  options.forEach((option, index) => option.classList.toggle('is-highlighted', index === identityActiveIndex));
  const active = options[identityActiveIndex];
  if (active) {
    $('identity-input').setAttribute('aria-activedescendant', active.id);
    if (scroll) active.scrollIntoView({ block: 'nearest' });
  } else $('identity-input').removeAttribute('aria-activedescendant');
}
function closeIdentity() {
  $('identity-suggestions').hidden = true;
  $('identity-input').setAttribute('aria-expanded', 'false');
  $('identity-input').removeAttribute('aria-activedescendant');
  $('identity-input').value = nameOf(people.get(state.viewerId));
  identityActiveIndex = -1;
}
function chooseViewer(id) {
  if (!people.has(id)) return;
  state.viewerId = id;
  storyState.branch = 'both';
  closeIdentity();
  const view = ['stories', 'places'].includes(state.view) ? state.view : 'tree';
  focusPerson(id, false, view);
  renderPeople();
  $('identity-status').textContent = `Viewing the family as ${nameOf(people.get(id))}.`;
  toast(`Now viewing the family as ${nameOf(people.get(id))}.`);
}

function renderSearch(query) {
  const input = $('global-search'), list = $('search-results');
  list.hidden = !query.trim(); input.setAttribute('aria-expanded', String(!list.hidden));
  searchMatches = query.trim() ? searchPeople(people, query).slice(0, 12) : [];
  searchActiveIndex = -1;
  input.removeAttribute('aria-activedescendant');
  if (list.hidden) return;
  list.innerHTML = searchMatches.length ? searchMatches.map(person => `<button type="button" class="search-result" id="search-option-${h(person.id)}" role="option" aria-selected="false" data-search-person="${h(person.id)}">${avatar(person, 'search-avatar')}<span><strong>${h(nameOf(person))}</strong><small>${h(relationship(person.id))} · ${h(lifeLabel(person))}</small></span></button>`).join('') : '<p class="search-no-results">No matching family member. Try a surname or place.</p>';
}
function closeSearch() {
  $('search-results').hidden = true; $('global-search').setAttribute('aria-expanded', 'false'); $('global-search').removeAttribute('aria-activedescendant');
}

function setMastheadSearch(open) {
  const button = document.querySelector('.masthead-search');
  button.setAttribute('aria-expanded', String(open));
  $('atlas-tools').classList.toggle('search-open', open);
  if (open) $('global-search').focus();
  else closeSearch();
}

function bindEvents() {
  document.querySelectorAll('[data-home-view]').forEach(link => link.addEventListener('click', event => {
    event.preventDefault();
    focusPerson(state.viewerId);
  }));
  document.querySelector('.masthead-search').addEventListener('click', event => {
    setMastheadSearch(event.currentTarget.getAttribute('aria-expanded') !== 'true');
  });
  document.addEventListener('click', async event => {
    const button = event.target.closest('button, a[data-home-view]');
    if (!button) return;
    if (button.dataset.profileJump) {
      const target = $(button.dataset.profileJump);
      if (target && $('person-content').contains(target)) {
        target.scrollIntoView({ block: 'start', behavior: 'instant' });
        target.querySelector('h3')?.focus({ preventScroll: true });
      }
      return;
    }
    if (button.dataset.view) { if (button.dataset.view === 'stories') { storyState.id='';storyState.page=0;storyState.all=false; } return setView(button.dataset.view); }
    if (button.dataset.treeMode) { state.treeMode = button.dataset.treeMode; renderTree({ center: true }); bringTreeToView(); remember(true); return; }
    if (button.dataset.familyFocus) return focusPerson(button.dataset.familyFocus, false, 'tree', {returnToFamily:true});
    if (button.hasAttribute('data-family-back')) return focusPerson(state.trail.pop(), false, 'tree', {returnToFamily:true,back:true});
    if (button.dataset.familyJump) {
      const section = $(button.dataset.familyJump);
      bringTreeToView(section);
      const heading = section.querySelector('h3');
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
      return;
    }
    if (button.dataset.chartDisplay) {
      fullChartOnPhone = button.dataset.chartDisplay === 'full';
      if (fullChartOnPhone) chartPath.slice(0,-1).forEach(id => state.expanded.add(id));
      renderTree({center:true});
      bringTreeToView($('chart-presentation'));
      remember(true);
      return;
    }
    if (button.dataset.chartStep || button.dataset.chartParent) {
      if (button.dataset.chartStep === 'start') chartPath = [state.focusId];
      else if (button.dataset.chartStep === 'back') chartPath.pop();
      else if (chartParents().includes(button.dataset.chartParent)) chartPath.push(button.dataset.chartParent);
      renderBranchChart({focus:true});
      bringTreeToView($('chart-presentation'));
      return;
    }
    if (button.dataset.generationLevel) {
      state.familyGeneration = Number(button.dataset.generationLevel);
      renderTree();
      const results = $('family-older');
      if (phoneTree.matches) {
        bringTreeToView(results);
        $('family-level-title').focus({preventScroll:true});
      } else document.querySelector(`[data-generation-level="${state.familyGeneration}"]`)?.focus({preventScroll:true});
      return;
    }
    if (button.dataset.peopleScope) { state.peopleScope = button.dataset.peopleScope; renderPeople(); return; }
    if (button.hasAttribute('data-reset-people')) {
      state.peopleScope = 'all';
      state.lifeFilter = 'all';
      $('people-filter').value = '';
      $('people-life-filter').value = 'all';
      renderPeople();
      return;
    }
    if (button.dataset.story) return openStory(button.dataset.story);
    if (button.hasAttribute('data-close-story')) return closeStory();
    if (button.dataset.storyBranch) { storyState.branch=button.dataset.storyBranch;renderStories();return; }
    if (button.hasAttribute('data-reset-stories')) { storyState.branch='both';storyState.query='';renderStories();return; }
    if (button.dataset.storyStep) {
      const story = availableStories().find(story => story.id === storyState.id);
      if (!story) return;
      storyState.page = Math.max(0, Math.min(storyScenes(story).length - 1, storyState.page + Number(button.dataset.storyStep)));
      renderStoryReader(story);
      remember();
      const title = $(`story-scene-${storyState.page}-title`);
      title?.focus({preventScroll:true});
      title?.closest('.story-scene').scrollIntoView({block:'start',behavior:'instant'});
      return;
    }
    if (button.dataset.storyMode) { const story=availableStories().find(story=>story.id===storyState.id);if(!story)return;storyState.all=button.dataset.storyMode==='all';renderStoryReader(story);remember();document.querySelector(`[data-story-mode="${storyState.all?'all':'pages'}"]`)?.focus({preventScroll:true});return; }
    if (button.dataset.person) return showPerson(button.dataset.person, button);
    if (button.dataset.focus) return focusPerson(button.dataset.focus);
    if (button.dataset.expand) {
      const id = button.dataset.expand;
      const key = button.closest('.tree-node').dataset.nodeKey;
      const before = layout.nodes.find(node => node.key === key);
      const viewport = $('tree-viewport');
      const {scrollLeft,scrollTop} = viewport;
      state.expanded.has(id) ? state.expanded.delete(id) : state.expanded.add(id);
      renderTree();
      const after = layout.nodes.find(node => node.key === key);
      if (before && after) {
        viewport.scrollLeft = scrollLeft + (after.x - before.x) * state.zoom;
        viewport.scrollTop = scrollTop + (after.y - before.y) * state.zoom;
        $('tree-nodes').querySelector(`[data-node-key="${CSS.escape(key)}"] .node-expand`)?.focus({preventScroll:true});
      }
      return;
    }
    if (button.dataset.branch) {
      if (state.branch === button.dataset.branch) return;
      const shouldFit = !phoneTree.matches && $('expand-all').dataset.expanded === 'true';
      state.branch = button.dataset.branch; state.zoom = 1; chartPath = [];
      updateBranchControls(); renderTree({center:true});
      if (shouldFit && state.treeMode === 'chart') fitTree();
      bringTreeToView();
      return;
    }
    if (button.hasAttribute('data-home-view')) return focusPerson(state.viewerId);
    if (button.dataset.media) return showMedia(button.dataset.media);
    if (button.dataset.source) return reader.openSource(button.dataset.source, button.dataset.sourceImage);
    if (button.dataset.mediaFilter) { state.mediaFilter = button.dataset.mediaFilter; return renderArchive(); }
    if (button.dataset.mediaPerson) { $('media-dialog').close(); return showPerson(button.dataset.mediaPerson); }
    if (button.dataset.identity) return chooseViewer(button.dataset.identity);
    if (button.dataset.searchPerson) { closeSearch(); $('global-search').value = ''; focusPerson(button.dataset.searchPerson, true); return; }
    if (button.dataset.copyProfile) {
      const link = new URL(location.href); link.searchParams.set('person', state.viewerId); link.searchParams.set('focus', button.dataset.copyProfile); link.searchParams.set('view', 'tree');
      try { await navigator.clipboard.writeText(link.href); toast('Profile link copied.'); }
      catch { let input = $('profile-link-copy'); if (!input) { input = document.createElement('input'); input.id = 'profile-link-copy'; input.readOnly = true; input.setAttribute('aria-label', 'Profile link to copy'); input.style.cssText = 'width:100%;margin-top:12px;padding:10px;border:1px solid #ccd4cb;border-radius:7px'; document.querySelector('.profile-actions').append(input); } input.value = link.href; input.focus(); input.select(); toast('Select and copy the profile link shown below the buttons.'); }
    }
  });
  $('story-filter').addEventListener('input',event=>{storyState.query=event.target.value;renderStories();});
  $('identity-input').addEventListener('focus', event => { event.target.select(); renderIdentity(''); });
  $('identity-input').addEventListener('click', () => { if ($('identity-suggestions').hidden) renderIdentity(''); });
  $('identity-input').addEventListener('input', event => renderIdentity(event.target.value));
  $('identity-suggestions').addEventListener('mousedown', event => event.preventDefault());
  $('identity-input').addEventListener('blur', event => { if (!$('identity-picker').contains(event.relatedTarget)) closeIdentity(); });
  $('identity-input').addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if ($('identity-suggestions').hidden) renderIdentity('');
      if (!identityMatches.length) return;
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      identityActiveIndex = identityActiveIndex < 0 ? (direction > 0 ? 0 : identityMatches.length - 1) : (identityActiveIndex + direction + identityMatches.length) % identityMatches.length;
      highlightIdentity(true);
    } else if (event.key === 'Enter' && !$('identity-suggestions').hidden) {
      event.preventDefault();
      const selected = identityMatches[identityActiveIndex < 0 ? 0 : identityActiveIndex];
      if (selected) chooseViewer(selected.id);
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); closeIdentity();
    } else if (event.key === 'Tab') closeIdentity();
  });
  $('panel-close').addEventListener('click', closePerson);
  $('panel-backdrop')?.addEventListener('click', closePerson);
  $('profile-back').addEventListener('click', () => {
    const previous = state.profileHistory.pop();
    if (previous) showPerson(previous.id, null, previous);
    else closePerson();
  });
  $('people-filter').addEventListener('input', renderPeople);
  $('people-life-filter').addEventListener('change', event => {state.lifeFilter=event.target.value;renderPeople();});
  $('browse-generations')?.addEventListener('click', () => bringTreeToView($('family-generations')));
  $('research-toggle')?.addEventListener('change', event => {
    state.includeResearch = event.target.checked;
    people = connectedPeople(family, state.includeResearch);
    if (!people.has(state.viewerId)) state.viewerId = family.rootId;
    if (!people.has(state.focusId)) state.focusId = state.viewerId;
    state.trail = state.trail.filter(id => people.has(id));
    $('identity-input').value = nameOf(people.get(state.viewerId));
    $('stat-people').textContent = people.size;
    state.expanded = initialExpansion(people, state.focusId);
    renderTree({ center: true }); renderPeople(); renderStories(); remember();
  });
  $('generation-select').addEventListener('change', event => { state.generations = Math.max(2, Math.min(12, Number(event.target.value))); state.zoom = 1; renderTree({ center: true }); bringTreeToView(); remember(); });
  $('tree-reset').addEventListener('click', () => focusPerson(state.viewerId));
  $('zoom-in').addEventListener('click', () => zoomBy(1.2)); $('zoom-out').addEventListener('click', () => zoomBy(1 / 1.2)); $('fit-tree').addEventListener('click', fitTree);
  $('center-chart').addEventListener('click', () => { state.zoom = 1; applyZoom(); centerChart(); });
  $('expand-all')?.addEventListener('click', () => {
    const allShown = $('expand-all').dataset.expanded === 'true';
    state.expanded = allShown ? initialExpansion(people, state.focusId) : new Set(ancestors(people, state.focusId, state.generations, state.branch).keys());
    if (allShown || phoneTree.matches) state.zoom = 1;
    renderTree({center:allShown || phoneTree.matches});
    if (!allShown && !phoneTree.matches) fitTree();
  });
  $('global-search').setAttribute('role', 'combobox'); $('global-search').setAttribute('aria-autocomplete', 'list'); $('global-search').setAttribute('aria-expanded', 'false');
  $('search-results').setAttribute('role', 'listbox'); $('search-results').setAttribute('aria-label', 'Family search results');
  $('global-search').addEventListener('input', event => renderSearch(event.target.value));
  $('global-search').addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (['ArrowDown', 'ArrowUp'].includes(event.key) && searchMatches.length && !$('search-results').hidden) {
      event.preventDefault(); searchActiveIndex = searchActiveIndex < 0 ? (event.key === 'ArrowDown' ? 0 : searchMatches.length - 1) : (searchActiveIndex + (event.key === 'ArrowDown' ? 1 : -1) + searchMatches.length) % searchMatches.length;
      $('search-results').querySelectorAll('[role="option"]').forEach((option, index) => { const active = index === searchActiveIndex; option.classList.toggle('is-highlighted', active); option.setAttribute('aria-selected', String(active)); if (active) { $('global-search').setAttribute('aria-activedescendant', option.id); option.scrollIntoView({block:'nearest'}); } });
    } else if (event.key === 'Enter' && !$('search-results').hidden && searchMatches.length) {
      event.preventDefault(); const person = searchMatches[Math.max(0, searchActiveIndex)]; closeSearch(); $('global-search').value = ''; focusPerson(person.id, true);
    } else if (event.key === 'Escape') { event.stopPropagation(); closeSearch(); }
  });
  document.addEventListener('click', event => { if (!event.target.closest('#global-search, #search-results')) closeSearch(); if (!event.target.closest('#identity-picker') && !$('identity-suggestions').hidden) closeIdentity(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') { closeSearch(); if (!$('media-dialog').open && !$('person-panel').hidden) closePerson(); }
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
      event.preventDefault();
      setMastheadSearch(true);
    }
    if (event.key === 'Tab' && !$('person-panel').hidden && !$('media-dialog').open) {
      const buttons = [...$('person-panel').querySelectorAll('button, a[href], input, summary')].filter(el => !el.hidden && el.getClientRects().length && !el.disabled);
      const first = buttons[0], last = buttons.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  });
  let drag;
  $('tree-viewport').addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch' || event.button !== 0 || event.target.closest('button, a, input, select')) return;
    const viewport = $('tree-viewport'); drag = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
    viewport.setPointerCapture(event.pointerId); viewport.classList.add('is-dragging');
  });
  $('tree-viewport').addEventListener('pointermove', event => { if (!drag) return; $('tree-viewport').scrollLeft = drag.left - event.clientX + drag.x; $('tree-viewport').scrollTop = drag.top - event.clientY + drag.y; });
  const stopDrag = () => { drag = null; $('tree-viewport').classList.remove('is-dragging'); };
  $('tree-viewport').addEventListener('pointerup', stopDrag); $('tree-viewport').addEventListener('pointercancel', stopDrag);
  $('tree-viewport').addEventListener('lostpointercapture', stopDrag);
  phoneTree.addEventListener('change', () => { syncIdentityPlacement(); renderTree({center:true}); });
  window.addEventListener('resize', () => { if (state.view === 'tree') applyZoom(); });
  window.addEventListener('focus', () => { void checkLatestFamily(); });
  document.addEventListener('visibilitychange', () => { void checkLatestFamily(); });
  $('media-dialog').addEventListener('close', () => { void checkLatestFamily(); });
  window.setInterval(() => { void checkLatestFamily(); }, 300000);
  window.addEventListener('popstate', () => {
    const previous = new URLSearchParams(location.search);
    storyState.id = previous.get('story') || ''; storyState.page = Math.max(0,Math.floor(Number(previous.get('scene')) || 1)-1); storyState.all = readWholeStory(previous);
    if ($('media-dialog').open) $('media-dialog').close();
    state.branch = 'both'; updateBranchControls();
    state.includeResearch = previous.get('research') === '1';
    people = connectedPeople(family, state.includeResearch);
    state.viewerId = people.has(previous.get('person')) ? previous.get('person') : family.rootId;
    state.focusId = people.has(previous.get('focus')) ? previous.get('focus') : state.viewerId;
    state.treeMode = previous.get('mode') === 'chart' ? 'chart' : 'family';
    fullChartOnPhone = previous.get('chart') === 'full';
    chartPath = [];
    state.generations = Math.max(2, Math.min(12, Number(previous.get('depth')) || 10));
    state.expanded = initialExpansion(people, state.focusId); state.zoom = 1; state.trail = [];
    $('identity-input').value = nameOf(people.get(state.viewerId)); $('generation-select').value = String(state.generations); $('stat-people').textContent = people.size;
    renderPeople(); renderStories(); setView(previous.get('view') || 'tree', {push:false});
  });
}

async function start() {
  try {
    const response = await fetch('./data/family.json', {cache:'no-store'}); if (!response.ok) throw new Error('The family data could not be loaded.'); family = await response.json();
    try { const images = await fetch('./data/media.json', {cache:'no-store'}); if (images.ok) media = (await images.json()).items || []; } catch {}
    familySignature = JSON.stringify([family,media]); lastFamilyCheck = Date.now();
    people = connectedPeople(family, state.includeResearch); sources = new Map(family.sources.map(source => [source.id, source]));
    reader = createRecordReader({dialog:$('media-dialog'), content:$('media-content'), sources:()=>sources, media:()=>media, people:()=>people, nameOf, relationship, onPerson:id=>showPerson(id), onToast:toast});
    if (!people.has(state.viewerId)) state.viewerId = family.rootId;
    if (!people.has(state.focusId)) state.focusId = state.viewerId;
    state.expanded = initialExpansion(people, state.focusId);
    $('identity-input').value = nameOf(people.get(state.viewerId)); $('generation-select').value = String(state.generations);
    $('stat-people').textContent = people.size; $('stat-generations').textContent = '12'; $('stat-documents').textContent = media.length;
    document.body.classList.add('is-ready'); bindEvents(); updateBranchControls(); renderPeople(); renderArchive(); renderStories(); setView(state.view, {push:false});
    if (params.has('focus') && state.view !== 'places') showPerson(state.focusId);
  } catch (error) {
    $('tree-empty').hidden = true;
    $('tree-nodes').innerHTML = `<div class="empty-state load-error"><h2>The family archive could not load</h2><p>Please refresh the page. Your saved family view has been kept.</p></div>`;
    $('tree-summary').textContent = 'Please refresh to try again.'; console.error(error);
  }
}
start();
