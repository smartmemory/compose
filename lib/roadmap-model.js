// One write profile over the existing feature schema. Indexes are disposable and always workspace-scoped.
import { fileURLToPath } from 'node:url';
import { loadSchema } from '../server/schema-validator.js';
import { executionIndex, qualified } from './roadmap-execution.js';
import { membership } from './roadmap-portfolio.js';

const { schema, ajv } = loadSchema(fileURLToPath(new URL('../contracts/feature-json.schema.json', import.meta.url)));
const validate = ajv.getSchema(schema.$id + '#/definitions/roadmap');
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

// Standalone plans use the same validation and expose local codes to existing callers.
export function roadmapIndex(plan) {
  const index = indexPlans([plan]);
  const key = (id) => qualified(plan.project, id);
  return {
    resolve: (id) => index.resolve(key(id)),
    unlocks: (id) => index.unlocks(key(id))?.map((s) => s.slice(plan.project.length + 1)),
  };
}

// Resolve only against the exact set of projects loaded by this workspace.
export function portfolioIndex(workspace, config, plans) {
  const registry = membership(config);
  const remaining = new Set(registry.projects.keys());
  for (const plan of plans)
    if (plan.workspace !== workspace || !remaining.delete(plan.project)) throw new Error('Invalid project scope');
  if (remaining.size) throw new Error('Missing projects: ' + [...remaining].join(', '));
  const index = { ...registry, ...indexPlans(plans, registry) };
  return { ...index, execution: executionIndex(index, config.execution) };
}

// Alias lookup is exact. Folding is only a collision check for case-insensitive file systems.
function indexPlans(plans, registry) {
  const byId = new Map(),
    lookup = new Map(),
    names = new Map(),
    next = new Map();
  const hard = new Map(),
    soft = new Map();
  for (const plan of plans) {
    if (!validate(plan)) throw new Error(ajv.errorsText(validate.errors));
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
  for (const { project, items } of plans) {
    for (const item of items) {
      checkRelations(project, item, { byId, hard, soft, next });
      for (const { product, project: target } of item.build_requirements ?? [])
        if (!registry?.products.has(product) || (target && registry.projects.get(target)?.product !== product))
          throw new Error('Invalid build target for ' + qualified(project, item.code));
    }
  }
  checkOrder(hard, next);
  return {
    resolve: (id) => byId.get(lookup.get(id)),
    unlocks: (id) => next.get(lookup.get(id)),
    prerequisites: (id) => hard.get(lookup.get(id)),
    suggestions: (id) => soft.get(lookup.get(id)),
  };
}

// Hierarchy stays local. An advisory link never contributes to execution order or a hard cycle.
function checkRelations(project, item, { byId, hard, soft, next }) {
  const { level, parent, code, links } = item;
  const id = qualified(project, code);
  if (
    parent ? !parents[level].includes(byId.get(qualified(project, parent))?.level) : ['phase', 'task'].includes(level)
  )
    throw new Error('Invalid parent for ' + id);
  const seen = new Set();
  for (const { kind, to_code, to_project = project, strength } of links) {
    if (kind === 'external') continue;
    const target = qualified(to_project, to_code);
    if (!byId.has(target) || id === target) throw new Error('Invalid target for ' + id + ': ' + target);
    const key = kind + ':' + target;
    if (seen.has(key)) throw new Error('Repeated link from ' + id + ': ' + key);
    seen.add(key);
    if (kind !== 'depends_on') continue;
    if (strength === 'soft') soft.get(id).push(target);
    else {
      hard.get(id).push(target);
      next.get(target).push(id);
    }
  }
}

// Reject cycles across project boundaries without recursing through a large portfolio.
function checkOrder(hard, next) {
  const degrees = new Map(),
    ready = [];
  for (const [id, deps] of hard) {
    degrees.set(id, deps.length);
    if (!deps.length) ready.push(id);
  }
  for (const id of ready)
    for (const child of next.get(id)) {
      degrees.set(child, degrees.get(child) - 1);
      if (degrees.get(child) === 0) ready.push(child);
    }
  if (ready.length !== hard.size) throw new Error('Dependency cycle in roadmap');
}
