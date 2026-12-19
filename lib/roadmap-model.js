// One write profile over the existing feature schema. Maps here are disposable indexes.
import { fileURLToPath } from 'node:url';
import { loadSchema } from '../server/schema-validator.js';

const { schema, ajv } = loadSchema(fileURLToPath(new URL('../contracts/feature-json.schema.json', import.meta.url)));
const validate = ajv.getSchema(schema.$id + '#/definitions/roadmap');
const parents = { initiative: [], feature: ['initiative'], phase: ['feature'], task: ['feature', 'phase'] };

// Check parent levels separately from prerequisites. Neither implies the other.
function checkRelations(item, byCode, next) {
  const { level, parent, code, links } = item;
  if (parent ? !parents[level].includes(byCode.get(parent)?.level) : ['phase', 'task'].includes(level))
    throw new Error('Invalid parent for ' + code);
  const seen = new Set();
  for (const { kind, to_code } of links) {
    if (kind === 'external') continue;
    if (!byCode.has(to_code) || code === to_code) throw new Error('Invalid target for ' + code + ': ' + to_code);
    const key = kind + ':' + to_code;
    if (seen.has(key)) throw new Error('Repeated link from ' + code + ': ' + key);
    seen.add(key);
    if (kind === 'depends_on') next.get(to_code).push(code);
  }
}

// Reject cycles without recursing through a large project.
function checkOrder(items, next) {
  const degrees = new Map(items.map((i) => [i.code, i.links.filter((l) => l.kind === 'depends_on').length]));
  const ready = items.filter((i) => !degrees.get(i.code)).map((i) => i.code);
  for (const id of ready)
    for (const child of next.get(id)) {
      degrees.set(child, degrees.get(child) - 1);
      if (!degrees.get(child)) ready.push(child);
    }
  if (ready.length !== items.length) throw new Error('Dependency cycle in roadmap');
}

// Alias lookup is exact. Folding is only a collision check for case-insensitive file systems.
export function roadmapIndex(plan) {
  if (!validate(plan)) throw new Error(ajv.errorsText(validate.errors));
  const byCode = new Map(),
    lookup = new Map(),
    names = new Set(),
    next = new Map();
  for (const item of plan.items) {
    for (const name of [item.code, ...(item.aliases ?? [])]) {
      if (names.has(name.toUpperCase())) throw new Error('Ambiguous roadmap ID: ' + name);
      names.add(name.toUpperCase());
      lookup.set(name, item);
    }
    byCode.set(item.code, item);
    next.set(item.code, []);
  }
  for (const item of plan.items) checkRelations(item, byCode, next);
  checkOrder(plan.items, next);
  return { resolve: (id) => lookup.get(id), unlocks: (id) => next.get(lookup.get(id)?.code) };
}
