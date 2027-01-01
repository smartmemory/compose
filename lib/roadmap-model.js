// One write profile over the existing feature schema. Indexes are disposable and always workspace-scoped.
import { fileURLToPath } from 'node:url';
import { loadSchema } from '../server/schema-validator.js';
import { executionIndex, qualified } from './roadmap-execution.js';
import { membership } from './roadmap-portfolio.js';
import { circleRefusal, waitingPath } from './roadmap-reader/waiting-circle.js';

const { schema, ajv } = loadSchema(fileURLToPath(new URL('../contracts/feature-json.schema.json', import.meta.url)));
const validate = ajv.getSchema(schema.$id + '#/definitions/roadmap');
const validItem = ajv.getSchema(schema.$id + '#/definitions/roadmapItem');
const validRoot = ajv.getSchema(schema.$id);
const IN_CIRCLE = ' is in a circle of items that all wait for each other. Remove one of their links.';
const validFactors = ajv.getSchema(schema.$id + '#/definitions/planningFactors');
export function checkFactors(value) {
  if (!validFactors(value)) throw Error('Invalid planning factors: ' + ajv.errorsText(validFactors.errors));
  if (value.start && value.end && value.end < value.start) throw Error('Planning window ends before it starts');
  const people = value.people ?? [];
  if (new Set(people.map(p => p.normalize().toLowerCase())).size !== people.length)
    throw Error('Duplicate person in planning factors');
  for (const name of value.files ?? []) {
    if (/[\\:]/.test(name) || name.split('/').some(part => !part || part === '.' || part === '..'))
      throw Error('Expected product-relative file paths');
  }
  return value;
}

/** The keys of a record the contract refuses. A record with a level keeps the strict profile, any other the permissive root. */
export function recordFaults(record, check = record.level ? validItem : validRoot) {
  if (check(record)) return [];
  return [...new Set(check.errors.map((e) => e.instancePath.split('/')[1] ?? e.params.missingProperty ?? ''))];
}

const KEYS = { code: 'its short name', level: 'its level', description: 'its name', status: 'its status', priority: 'its priority', links: 'its links',
  parent: 'the item it belongs to', aliases: 'its other names', planningFactors: 'its planning numbers', commitment: 'its place in the active plan' };

/** What a person reads about a record that does not fit, and what to do. `editable`: an edit of the item puts a misplaced name right. */
export function recordFaultText(record, editable) {
  const faults = recordFaults(record, validItem);
  const name = '"' + (record.title || record.description || record.code) + '"';
  if (editable && faults.length === 1 && faults[0] === 'title')
    return 'The name of ' + name + ' is stored in the wrong place. Open the item, change its title, description or status and save: that puts it right.';
  const what = [...new Set(faults.map((key) => KEYS[key] ?? 'an entry that does not belong there'))];
  return 'The record of ' + name + ' does not fit the roadmap: ' + (what.join(', ') || 'its planning numbers') + '. Correct its record in the project, then retry.';
}

/** What the index keeps of a record that does not fit: its place and its links, so the items around it stay where they are. */
function standIn(item) {
  const probe = { code: 'AA', level: 'feature', description: 'x', status: 'PLANNED', links: [] };
  const fits = (key, value) => recordFaults({ ...probe, [key]: value }, validItem).length === 0;
  return {
    ...probe,
    code: item.code,
    description: [item.title, item.description].find((value) => typeof value === 'string' && value.trim()) ?? item.code,
    ...Object.fromEntries(['level', 'status', 'parent'].filter((key) => item[key] !== undefined && fits(key, item[key])).map((key) => [key, item[key]])),
    links: (Array.isArray(item.links) ? item.links : []).filter((link) => fits('links', [link])),
  };
}

function fits(item) {
  if (!validItem(item)) return false;
  try {
    if (item.planningFactors !== undefined) checkFactors(item.planningFactors);
    return true;
  } catch {
    return false;
  }
}

const parents = { initiative: [], feature: ['initiative'], phase: ['feature'], task: ['feature', 'phase'] };
export { qualified } from './roadmap-execution.js';

// Read projections keep broken declarations visible. The write index below
// still refuses them. A legacy sibling has no authority over a typed parent.
export function unresolvedParents(items) {
  const byCode = new Map(items.map((item) => [item.code, item]));
  const unresolved = new Map();
  for (const original of items) {
    if (!original.level) continue;
    let item = original;
    const seen = new Set();
    while (item.parent && !seen.has(item.code)) {
      seen.add(item.code);
      const parent = byCode.get(item.parent);
      if (!parent || !parents[item.level]?.includes(parent.level)) break;
      item = parent;
    }
    if (item.parent || ['phase', 'task'].includes(item.level)) unresolved.set(original.code, original.parent || null);
  }
  return unresolved;
}

// `faults` (a Map, id -> sentences) is what a read passes: a broken link is then written there and the rest is indexed.
// Without it the first broken link is refused. A write goes through checkChange.
// `broken` (a Set of ids) is the same for a record that does not fit the contract. Only a read for the page passes it: every write stays strict.

// Standalone plans use the same validation and expose local codes to existing callers.
export function roadmapIndex(plan, faults, broken) {
  const index = indexPlans([plan], undefined, faults, broken);
  const key = (id) => qualified(plan.project, id);
  return {
    resolve: (id) => index.resolve(key(id)),
    unlocks: (id) => index.unlocks(key(id))?.map((s) => s.slice(plan.project.length + 1)),
    misfits: (id) => index.misfits(key(id)),
  };
}

// Resolve only against the exact set of projects loaded by this workspace.
export function portfolioIndex(workspace, config, plans, faults, broken) {
  const registry = membership(config);
  const remaining = new Set(registry.projects.keys());
  for (const plan of plans)
    if (plan.workspace !== workspace || !remaining.delete(plan.project)) throw new Error('Invalid project scope');
  if (remaining.size) throw new Error('Missing projects: ' + [...remaining].join(', '));
  const index = { ...registry, ...indexPlans(plans, registry, faults, broken) };
  return { ...index, execution: executionIndex(index, config.execution) };
}

/** What a write leaves behind: it adds no broken link, and one that was there already does not hold other work, nor its own repair. */
export function checkChange(workspace, config, before, after) {
  const known = new Map(),
    left = new Map();
  portfolioIndex(workspace, config, before, known);
  const index = portfolioIndex(workspace, config, after, left);
  for (const [id, texts] of left)
    for (const text of texts) {
      if (known.get(id)?.includes(text)) continue;
      // Compared without the path: a circle that was there already may change its path and still holds no other work.
      const path = text.endsWith(IN_CIRCLE) && waitingPath(id, id, index.prerequisites);
      throw new Error(path ? circleRefusal(path) : text);
    }
}

// Alias lookup is exact. Folding is only a collision check for case-insensitive file systems.
function indexPlans(plans, registry, faults, broken) {
  if (broken)
    plans = plans.map((plan) => ({
      ...plan,
      items: plan.items.map((item) => {
        if (fits(item)) return item;
        broken.add(qualified(plan.project, item.code));
        return standIn(item);
      }),
    }));
  const byId = new Map(),
    lookup = new Map(),
    names = new Map(),
    next = new Map();
  const hard = new Map(),
    soft = new Map();
  for (const plan of plans) {
    if (!validate(broken ? { ...plan, items: [] } : plan)) throw new Error(ajv.errorsText(validate.errors));
    for (const item of plan.items) {
      if (item.planningFactors !== undefined) checkFactors(item.planningFactors);
      const id = qualified(plan.project, item.code);
      for (const name of [item.code, ...(item.aliases ?? [])]) {
        const key = qualified(plan.project, name);
        if (lookup.has(key) || (names.has(key.toUpperCase()) && names.get(key.toUpperCase()) !== id))
          throw new Error('Ambiguous roadmap ID: ' + key);
        names.set(key.toUpperCase(), id);
        lookup.set(key, id);
      }
      byId.set(id, item);
      next.set(id, []);
      hard.set(id, []);
      soft.set(id, []);
    }
  }
  const misfits = new Map();
  /** `links`: the links of the item that make the fault. Taking one away is what the text asks for. */
  const report = (id, text, links = []) => {
    if (!faults) throw new Error(text);
    faults.set(id, [...(faults.get(id) ?? []), text]);
    misfits.set(id, [...(misfits.get(id) ?? []), ...links]);
  };
  for (const { project, items } of plans) {
    for (const item of items) {
      checkRelations(project, item, { byId, hard, soft, next, report, plain: !registry });
      for (const { product, project: target } of item.build_requirements ?? [])
        if (!registry?.products.has(product) || (target && registry.projects.get(target)?.product !== product))
          report(qualified(project, item.code), item.code + ' is to be built in a project that is not in this roadmap. Correct its build requirements.');
    }
  }
  checkOrder(hard, next, faults && report, (id, among) => byId.get(id).links.filter((link) =>
    link.kind === 'depends_on' && link.strength !== 'soft' && among.has(qualified(link.to_project ?? id.slice(0, id.indexOf(':')), link.to_code))));
  return {
    resolve: (id) => byId.get(lookup.get(id)),
    unlocks: (id) => next.get(lookup.get(id)),
    prerequisites: (id) => hard.get(lookup.get(id)),
    suggestions: (id) => soft.get(lookup.get(id)),
    misfits: (id) => misfits.get(lookup.get(id)) ?? [],
  };
}

// Hierarchy stays local. An advisory link never contributes to execution order or a hard cycle.
function checkRelations(project, item, { byId, hard, soft, next, report, plain }) {
  const { level, parent, code, links } = item;
  const id = qualified(project, code);
  if (
    parent ? !parents[level].includes(byId.get(qualified(project, parent))?.level) : ['phase', 'task'].includes(level)
  )
    report(id, code + (parent ? ' belongs to ' + parent + ', which is not in this roadmap or cannot hold it.' : ' names no item it belongs to.') + ' Correct its parent.');
  const seen = new Set();
  for (const link of links) {
    const { kind, to_code, to_project = project, strength } = link;
    if (kind === 'external') continue;
    const target = qualified(to_project, to_code);
    const known = byId.has(target);
    const says = code + (kind === 'depends_on' ? ' depends on ' : ' has a link to ');
    const other = to_project === project ? to_code : to_code + ' of ' + to_project;
    // A shared plan is changed through a plan change, which knows prerequisites only. The page of a plain project removes any link.
    const remove = plain || kind === 'depends_on' ? 'Remove this link' : 'Remove this link in its feature record';
    if (id === target) report(id, says + 'itself. ' + remove + '.', [link]);
    else if (!known) report(id, says + other + ', which is not in this roadmap. ' + remove + ', or add ' + other + '.', [link]);
    const key = kind + ':' + target;
    if (seen.has(key)) {
      report(id, says + other + ' twice. ' + (plain ? remove + ' once.' : remove + ', then add it once.'), [link]);
      continue;
    }
    seen.add(key);
    if (kind !== 'depends_on') continue;
    if (strength === 'soft') soft.get(id).push(target);
    else {
      // A read keeps the unknown item among the prerequisites, so the work that waits for it does not look ready.
      hard.get(id).push(target);
      if (known) next.get(target).push(id);
    }
  }
}

// Reject cycles across project boundaries without recursing through a large portfolio.
function checkOrder(hard, next, report, linksInto) {
  const degrees = new Map(),
    ready = [];
  for (const [id, deps] of hard) {
    const known = deps.filter((dep) => next.has(dep)).length;
    degrees.set(id, known);
    if (!known) ready.push(id);
  }
  for (const id of ready)
    for (const child of next.get(id)) {
      degrees.set(child, degrees.get(child) - 1);
      if (degrees.get(child) === 0) ready.push(child);
    }
  if (ready.length === hard.size) return;
  if (!report) throw new Error('Dependency cycle in roadmap');
  // Work behind a circle also never came free. Only the circle itself is named.
  const left = new Set([...hard.keys()].filter((id) => degrees.get(id)));
  const last = [...left].filter((id) => !next.get(id).some((child) => left.has(child)));
  for (const id of last) {
    left.delete(id);
    for (const dep of hard.get(id))
      if (left.has(dep) && !next.get(dep).some((child) => left.has(child))) last.push(dep);
  }
  for (const id of left) {
    if (hard.get(id).includes(id)) continue; // named already: it depends on itself
    report(id, id.slice(id.indexOf(':') + 1) + IN_CIRCLE, linksInto(id, left));
  }
}
