export const CARD = { width: 240, height: 156, column: 324, row: 192, padding: 36 };

const serviceEvents = ['Military', 'Military service', 'Enlistment'];
const immigrationEvents = ['Immigration', 'Emigration'];

export function personMarkers(person) {
  const recorded = new Set((person?.events || []).filter(event => event.sourceIds?.length).map(event => event.type));
  const markers = [];
  if (serviceEvents.some(type => recorded.has(type))) markers.push('veteran');
  if (immigrationEvents.some(type => recorded.has(type))) markers.push('immigrant');
  return markers;
}

export function indexPeople(people) {
  return new Map(people.map(person => [person.id, person]));
}

export function connectedPeople(family, includeResearch = false) {
  const people = indexPeople(family.people.filter(person => includeResearch || !person.researchOnly));
  for (const {firstId, secondId, relationship} of family.siblingLinks || []) {
    if (!people.has(firstId) || !people.has(secondId) || firstId === secondId) continue;
    for (const [id, siblingId] of [[firstId, secondId], [secondId, firstId]]) {
      const person = people.get(id);
      const linked = { ...person, recordedSiblingIds: [...new Set([...(person.recordedSiblingIds || []), siblingId])] };
      if (relationship === 'half') linked.recordedHalfSiblingIds = [...new Set([...(person.recordedHalfSiblingIds || []), siblingId])];
      people.set(id, linked);
    }
  }
  if (!includeResearch) return people;
  for (const link of family.researchLinks || []) {
    const child = people.get(link.childId);
    if (!child || !people.has(link.parentId)) continue;
    const role = link.parentRole === 'mother' ? 'motherId' : 'fatherId';
    if (child[role] && child[role] !== link.parentId) continue;
    people.set(child.id, { ...child, [role]: link.parentId, parents: [...new Set([...(child.parents || []), link.parentId])], possibleParentIds: [...(child.possibleParentIds || []), link.parentId] });
    const parent = people.get(link.parentId);
    people.set(parent.id, { ...parent, children: [...new Set([...(parent.children || []), child.id])] });
  }
  return people;
}

export function parentIds(person, people) {
  if (!person) return [];
  const ids = [person.fatherId, person.motherId, ...(person.parents || [])].filter(Boolean);
  return [...new Set(ids)].filter(id => people.has(id));
}

export function ancestors(people, rootId, limit = 6, branch = 'both') {
  const result = new Map();
  if (!people.has(rootId)) return result;
  const queue = [{ id: rootId, depth: 0, side: 'self', path: [] }];
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head];
    if (result.has(node.id) && result.get(node.id).depth <= node.depth) continue;
    result.set(node.id, node);
    if (node.depth >= limit) continue;
    const person = people.get(node.id);
    for (const id of parentIds(person, people)) {
      const side = node.depth === 0 ? (id === person.motherId ? 'maternal' : 'paternal') : node.side;
      if (node.depth === 0 && branch !== 'both' && side !== branch) continue;
      if (!node.path.includes(id)) queue.push({ id, depth: node.depth + 1, side, path: [...node.path, node.id] });
    }
  }
  return result;
}

export function initialExpansion(people, rootId) {
  return new Set([rootId, ...parentIds(people.get(rootId), people)]);
}

export function siblingIds(people, personId) {
  const relative = people.get(personId);
  const parents = new Set(parentIds(relative, people));
  const recorded = new Set(relative?.recordedSiblingIds || []);
  if (!parents.size && !recorded.size) return [];
  return [...people.values()].filter(person =>
    person.id !== personId && (recorded.has(person.id) || parentIds(person, people).some(id => parents.has(id)))
  ).map(person => person.id);
}

export function siblingConnection(people, personId, siblingId) {
  const person = people.get(personId), sibling = people.get(siblingId);
  const first = parentIds(person, people), second = parentIds(sibling, people);
  const shared = first.filter(id => second.includes(id));
  if (personId === siblingId) return null;
  if (person?.recordedHalfSiblingIds?.includes(siblingId)) return { type: 'half', parentIds: shared };
  if (!shared.length) return person?.recordedSiblingIds?.includes(siblingId) ? { type: 'recorded', parentIds: [] } : null;
  const possible = shared.some(id => person.possibleParentIds?.includes(id) || sibling.possibleParentIds?.includes(id));
  const type = possible ? 'possible' : shared.length === 2 ? 'full' : first.length === 2 && second.length === 2 ? 'half' : 'one-recorded-parent';
  return { type, parentIds: shared };
}

export function auntUncleIds(people, personId) {
  const blood = [...new Set(parentIds(people.get(personId), people).flatMap(id => siblingIds(people, id)))];
  return [...new Set([...blood, ...blood.flatMap(id => people.get(id).spouses || [])])].filter(id => people.has(id));
}

export function generationLabel(depth) {
  if (depth === 0) return 'You';
  if (depth === 1) return 'Parents';
  if (depth === 2) return 'Grandparents';
  if (depth === 3) return 'Great-grandparents';
  return `${depth - 2}× great-grandparents`;
}

export function connectionPath(people, fromId, toId) {
  if (!people.has(fromId) || !people.has(toId)) return [];
  const children = new Map();
  for (const person of people.values()) for (const parent of parentIds(person, people)) {
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(person.id);
  }
  const queue = [[fromId]], seen = new Set([fromId]);
  for (let head = 0; head < queue.length; head++) {
    const path = queue[head], id = path.at(-1);
    if (id === toId) return path;
    if (path.length >= 32) continue;
    const person = people.get(id);
    for (const next of [...parentIds(person, people), ...(children.get(id) || []), ...(person.spouses || []), ...(person.recordedSiblingIds || [])]) {
      if (people.has(next) && !seen.has(next)) { seen.add(next); queue.push([...path, next]); }
    }
  }
  return [];
}

export function ancestorCount(people, rootId, limit = 6) {
  return Math.max(0, ancestors(people, rootId, limit).size - 1);
}

export function treeLayout(people, rootId, limit, branch, expanded) {
  const nodes = [], edges = [];
  let leaf = 0, maxDepth = 0;
  function visit(id, depth, path, side, seen) {
    if (!people.has(id) || seen.has(id)) return null;
    const person = people.get(id);
    const node = { key: path, id, person, depth, side, x: CARD.padding + depth * CARD.column, y: 0, expandable: false };
    nodes.push(node);
    maxDepth = Math.max(maxDepth, depth);
    let parents = parentIds(person, people);
    if (depth === 0 && branch !== 'both') parents = parents.filter(pid => branch === 'maternal' ? pid === person.motherId : pid === person.fatherId);
    node.expandable = depth < limit && parents.length > 0;
    const children = [];
    if (node.expandable && expanded.has(id)) {
      for (const [i, pid] of parents.entries()) {
        const nextSide = depth === 0 ? (pid === person.motherId ? 'maternal' : 'paternal') : side;
        const child = visit(pid, depth + 1, `${path}.${i}`, nextSide, new Set([...seen, id]));
        if (child) { children.push(child); edges.push({ from: node, to: child }); }
      }
    }
    node.y = children.length ? (children[0].y + children.at(-1).y) / 2 : CARD.padding + leaf++ * CARD.row;
    return node;
  }
  visit(rootId, 0, 'root', 'self', new Set());
  return {
    nodes, edges,
    width: (maxDepth + 1) * CARD.column - (CARD.column - CARD.width) + CARD.padding * 2,
    height: Math.max(CARD.height + CARD.padding * 2, leaf * CARD.row + CARD.padding * 2),
  };
}

const genderNoun = (person, male, female, fallback) => person?.sex === 'M' ? male : person?.sex === 'F' ? female : fallback;
function ancestorLabel(person, depth) {
  const noun = genderNoun(person, 'father', 'mother', 'parent');
  if (depth === 1) return noun;
  if (depth === 2) return `grand${noun}`;
  return `${depth === 3 ? 'great-' : `${depth - 2}× great-`}grand${noun}`;
}
function descendantLabel(person, depth) {
  const noun = genderNoun(person, 'son', 'daughter', 'child');
  if (depth === 1) return noun;
  if (depth === 2) return `grand${noun}`;
  return `${depth === 3 ? 'great-' : `${depth - 2}× great-`}grand${noun}`;
}

export function relationTo(people, viewerId, targetId, includeMarriage = true) {
  if (viewerId === targetId) return 'You';
  const viewer = people.get(viewerId), target = people.get(targetId);
  if (!viewer || !target) return 'Family member';
  const mine = ancestors(people, viewerId, 20);
  if (mine.has(targetId)) {
    const route = mine.get(targetId);
    const label = ancestorLabel(target, route.depth);
    return `Your ${route.depth === 2 ? `${route.side} ` : ''}${label}`;
  }
  const theirs = ancestors(people, targetId, 20);
  if (theirs.has(viewerId)) return `Your ${descendantLabel(target, theirs.get(viewerId).depth)}`;
  if ((viewer.spouses || []).includes(targetId)) return 'Your spouse';
  const recordedRoutes = (target.recordedSiblingIds || []).map(id => mine.get(id)).filter(Boolean);
  if (recordedRoutes.length) {
    const depth = Math.min(...recordedRoutes.map(route => route.depth));
    if (!depth) return `Your ${genderNoun(target, 'brother', 'sister', 'sibling')}`;
    const prefix = depth === 2 ? 'great-' : depth > 2 ? `${depth - 1}× great-` : '';
    return `Your ${prefix}${genderNoun(target, 'uncle', 'aunt', 'parent’s sibling')}`;
  }
  const siblingDescendantRoutes = (viewer.recordedSiblingIds || []).map(id => theirs.get(id)).filter(Boolean);
  if (siblingDescendantRoutes.length) {
    const depth = Math.min(...siblingDescendantRoutes.map(route => route.depth));
    const prefix = depth === 2 ? 'great-' : depth > 2 ? `${depth - 1}× great-` : '';
    return `Your ${prefix}${genderNoun(target, 'nephew', 'niece', 'sibling’s child')}`;
  }
  const common = [...mine.values()].filter(node => theirs.has(node.id)).sort((a, b) =>
    (a.depth + theirs.get(a.id).depth) - (b.depth + theirs.get(b.id).depth));
  if (!common.length) {
    if (includeMarriage) for (const spouseId of target.spouses || []) {
      const through = relationTo(people, viewerId, spouseId, false);
      if (/^Your (?:.*)(?:aunt|uncle)$/.test(through)) {
        const prefix = through.replace(/^Your /, '').replace(/(?:aunt|uncle)$/, '');
        return `Your ${prefix}${genderNoun(target, 'uncle', 'aunt', 'aunt or uncle')} by marriage`;
      }
      if (/^Your (brother|sister|sibling)$/.test(through)) return `Your ${genderNoun(target, 'brother-in-law', 'sister-in-law', 'sibling-in-law')}`;
      if (through.startsWith('Your ') && through !== 'Your spouse') return `Spouse of ${through.toLowerCase()}`;
    }
    return 'Connected through family';
  }
  const a = common[0].depth, b = theirs.get(common[0].id).depth;
  if (a === 1 && b === 1) return `Your ${genderNoun(target, 'brother', 'sister', 'sibling')}`;
  if (b === 1) return `Your ${a === 3 ? 'great-' : a > 3 ? `${a - 2}× great-` : ''}${genderNoun(target, 'uncle', 'aunt', 'parent’s sibling')}`;
  if (a === 1) return `Your ${b === 3 ? 'great-' : b > 3 ? `${b - 2}× great-` : ''}${genderNoun(target, 'nephew', 'niece', 'sibling’s child')}`;
  const degree = Math.min(a, b) - 1, removed = Math.abs(a - b);
  const ordinal = degree === 1 ? '1st' : degree === 2 ? '2nd' : degree === 3 ? '3rd' : `${degree}th`;
  return `Your ${ordinal} cousin${removed ? `, ${removed === 1 ? 'once' : removed === 2 ? 'twice' : `${removed} times`} removed` : ''}`;
}

export function yearOf(value) { return String(value || '').match(/\b(1[0-9]{3}|20[0-9]{2})\b/)?.[0] || ''; }
const months = ['january','february','march','april','may','june','july','august','september','october','november','december'];
export function chronologicalEvents(events = []) {
  const order = value => {
    const text = String(value || ''), year = Number(yearOf(text));
    if (!year) return Infinity;
    const named = text.match(/\b(?:(\d{1,2})(?:\s+and\s+\d{1,2})?\s+)?(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})\b/i);
    return year * 10000 + (named ? (months.indexOf(named[2].toLowerCase()) + 1) * 100 + Number(named[1] || 0) : 0);
  };
  // Nominal dates only: preserve qualified text and stable order for ties.
  return events.filter(event => event.date || event.place).slice().sort((a,b) => order(a.date) - order(b.date));
}
const boundedDate = /\b(before|after|between|about|circa|by|bef|aft|abt|bet|estimated|calculated|earlier|later|uncertain)\b|\d{4}\s*(or|[–\/-])\s*\d{1,4}/i;
const qualifiedDate = new RegExp(`${boundedDate.source}|\\breported\\b`, 'i');
const dayAndMonth = new RegExp(`\\b(?:\\d{1,2}(?:\\s+(?:or|and)\\s+\\d{1,2})?\\s+)?(?:${months.join('|')})(?:\\s+\\d{1,2},)?\\s+(?=\\d{4}\\b)`, 'gi');
function yearOnlyDate(value) {
  return value.replace(dayAndMonth, '').replace(/\b(\d{4})-\d{2}-\d{2}\b/g, '$1').trim();
}
export function birthLabel(person) {
  const date = yearOnlyDate((person.birth?.date || '').split('(')[0]);
  const year = String(person.birth?.year || yearOf(date));
  return year && boundedDate.test(date) ? date : year;
}
export function deathPrecision(person) {
  if (!person.death?.year && !yearOf(person.death?.date)) return 'missing';
  return boundedDate.test(person.death?.date || '') ? 'bounded' : 'dated';
}
export function mortalitySummary(people) {
  const list = people instanceof Map ? [...people.values()] : people;
  const dead = list.filter(person => person.lifeStatus === 'deceased');
  return {deceased:dead.length,dated:dead.filter(person=>deathPrecision(person)==='dated').length,bounded:dead.filter(person=>deathPrecision(person)==='bounded').length,missing:dead.filter(person=>deathPrecision(person)==='missing').length,living:list.filter(person=>person.living).length,unknown:list.filter(person=>person.lifeStatus==='unknown').length};
}
export function lifeLabel(person) {
  if (person.living) return person.birth?.year ? `${person.birth.year}–Living` : 'Living';
  const birth = birthLabel(person), death = person.death?.year || yearOf(person.death?.date);
  const deathText = person.death?.date || '';
  if (death && qualifiedDate.test(deathText)) return `${birth ? birth + ' · ' : ''}Died ${yearOnlyDate(deathText)}`;
  if (birth && death) return boundedDate.test(birth) ? `Born ${birth} · Died ${death}` : `${birth}–${death}`;
  if (death) return `Died ${death}`;
  if (person.lifeStatus === 'deceased') return `${birth ? birth + ' · ' : 'Deceased · '}${person.deathResearch?.status === 'conflicting' ? 'death year uncertain' : 'death year not found'}`;
  if (birth) return `Born ${birth}`;
  return 'Dates unknown';
}

export function searchPeople(people, query) {
  const normalize = value => String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase();
  const needle = normalize(query).trim();
  const terms = needle.split(/\s+/).filter(Boolean);
  return [...people.values()].filter(person => terms.every(term => normalize([
    person.name, person.givenName, person.surname, ...(person.aliases || []), person.birth?.place, person.death?.place,
  ].join(' ')).includes(term)));
}
