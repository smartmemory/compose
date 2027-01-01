// One time window over the workspace-filtered Monitor records. Suggestions
// are display hints only and never become roadmap links or queue assignments.
import { featureKeys } from './workSearch.js';
import { directory } from './productDirectory.js';
import { daysEnding, dayKey, kinds } from './profile.js';

const suggestions = [
  [/^(COMP-|BUG-COMPOSE-)/, 'Compose', 'Compose', 'Plan, build and review software'],
  [/^(STUDIO-|BUG-STUDIO-|DEPLOY-STUDIO-)/, 'SmartMemory', 'Studio', 'Tune memory pipelines and ontologies'],
  [/^(CORE-|BUG-CORE-|TEST-CORE-)/, 'SmartMemory', 'Core', 'Store, connect and retrieve memories'],
];

export function indexFeatures(features) {
  const index = new Map();
  for (const f of features) {
    if (!f.product || !f.project) continue;
    for (const key of featureKeys(f)) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(f);
    }
  }
  return index;
}

const unknown = { product: 'Unassigned', project: 'Unassigned', purpose: 'Product or project needs confirmation' };

function membership(row, index, workspace, products, projects) {
  const { unit, features } = row;
  const productLabel = products.resolve(unit.product);
  const projectLabel = projects.resolve(unit.project);
  const refs = features.length ? features : [unit.id];
  const links = refs.map(key => index.get(key) ?? []);
  const found = links.flat();
  if (found.length) {
    const { product, project } = found[0];
    if (links.some(list => list.length !== 1) || found.some(f => f.product !== product || f.project !== project)
      || !products.agrees(unit.product, product)
      || !projects.agrees(unit.project, project)) return unknown;
    return { product, project, purpose: 'Roadmap work', feature: found.length === 1 ? found[0] : null };
  }
  if (unit.product) {
    const owner = projects.ids.get(projectLabel)?.product;
    if (!productLabel || projectLabel === null || (owner && owner !== productLabel)) return unknown;
    return { product: productLabel, project: projectLabel || 'No project', purpose: 'Recorded queue work' };
  }
  if (unit.project || !['smartmemory', 'compose', 'forge'].includes(workspace?.toLowerCase())) return unknown;
  const hint = suggestions.find(([pattern]) => pattern.test(unit.id));
  if (!hint) return unknown;
  const [, product, project, purpose] = hint;
  const id = products.resolve(product), projectId = projects.resolve(project);
  const owner = projects.ids.get(projectId)?.product;
  if (!id || !projectId || (owner && owner !== id)) return unknown;
  return { product: id, project: projectId, purpose, suggested: true };
}

// Resolve pending decisions with the same explicit identities as Portfolio,
// independent of which time window the activity chart is showing.
export function workMembership(features, workspace, registry) {
  const products = directory(registry?.products), projects = directory(registry?.projects);
  const index = indexFeatures(features ?? []);
  return { products, projects, resolve: row => membership(row, index, workspace, products, projects) };
}

function groupOf(scope, period, key, products, projects) {
  const { product, project, purpose, suggested = false } = scope;
  return { key, productId: product, product: products.display(product), project: projects.display(project),
    purpose, suggested, rows: [], days: period.map(day => ({ ...day, mix: [0, 0, 0, 0] })) };
}

// Include newly ready items without inventing dispatches. Only measured
// dispatch, review, fix and landing events contribute to the Skyline.
export function portfolio(read, features = [], workspace, registry, period = daysEnding(dayKey(new Date(read.asOf)), 7)) {
  if (!period.length) return [];
  const inRange = at => at >= period[0].from && at < period.at(-1).until && at <= read.asOf;
  const { products, projects, resolve } = workMembership(features, workspace, registry);
  const groups = new Map();
  for (const row of read.records) {
    const events = row.events.filter(e => inRange(e.at));
    const ready = Date.parse(row.unit.readyAt);
    const readyAt = row.unit.state === 'ready' && inRange(ready) ? ready : null;
    if (!events.length && readyAt == null) continue;
    const scope = resolve(row);
    const key = JSON.stringify([scope.product, scope.project]);
    if (!groups.has(key)) groups.set(key, groupOf(scope, period, key, products, projects));
    const group = groups.get(key);
    group.suggested ||= !!scope.suggested;
    const target = row.unit.targetRelease;
    group.rows.push({ ...row, events, readyAt, latest: events[0]?.at ?? ready, target, feature: scope.feature,
      suggested: scope.suggested, unassigned: scope === unknown, status: row.unit.state || 'Unreported' });
    countMarks(group.days, events);
  }
  for (const group of groups.values()) group.rows.sort((a, b) => b.latest - a.latest || a.key.localeCompare(b.key));
  const rank = g => g.product === 'Unassigned' ? 4 : g.product === 'Compose' ? 0 :
    g.product === 'SmartMemory' && g.project === 'Studio' ? 1 : g.product === 'SmartMemory' && g.project === 'Core' ? 2 : 3;
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key));
}

function countMarks(days, events) {
  for (const e of events) days.find(d => e.at < d.until).mix[kinds.indexOf(e.kind)]++;
}

// Rebuild the visible series from the same selected rows. The complete
// directory remains available to the picker, including other states.
export function scopeGroups(groups, { product, status }) {
  const selected = product ? groups.filter(g => g.productId === product) : groups;
  if (!status) return selected;
  return selected.flatMap(g => {
    const rows = g.rows.filter(row => row.status === status);
    if (!rows.length) return [];
    const days = g.days.map(day => ({ ...day, mix: [0, 0, 0, 0] }));
    for (const row of rows) countMarks(days, row.events);
    return [{ ...g, days, rows }];
  });
}
