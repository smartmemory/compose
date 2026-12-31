// One seven-day view over the workspace-filtered Monitor records. Suggestions
// are display hints only and never become roadmap links or queue assignments.
import { daysEnding, dayKey, kinds } from './profile.js';

const suggestions = [
  [/^(COMP-|BUG-COMPOSE-)/, 'Compose', 'Compose', 'Plan, build and review software'],
  [/^(STUDIO-|BUG-STUDIO-|DEPLOY-STUDIO-)/, 'SmartMemory', 'Studio', 'Tune memory pipelines and ontologies'],
  [/^(CORE-|BUG-CORE-|TEST-CORE-)/, 'SmartMemory', 'Core', 'Store, connect and retrieve memories'],
];

function indexFeatures(features) {
  const index = new Map();
  for (const f of features) {
    if (!f.product || !f.project) continue;
    const aliases = new Set([f.code, f.id].filter(Boolean));
    for (const alias of f.aliases ?? []) {
      aliases.add(alias);
      if (alias.startsWith(f.project + ':')) aliases.add(alias.slice(f.project.length + 1));
    }
    for (const key of aliases) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(f);
    }
  }
  return index;
}

const unknown = { product: 'Unassigned', project: 'Unassigned', purpose: 'Product or project needs confirmation' };

// The URL carries the stable ID. Queue labels may contain either the ID or
// a display name. Ambiguous labels alone are insufficient to assign work.
function directory(entries = []) {
  const ids = new Map();
  const names = new Map();
  for (const entry of entries) {
    ids.set(entry.id, entry);
    for (const label of new Set([entry.id, entry.name].filter(Boolean))) {
      if (!names.has(label)) names.set(label, new Set());
      names.get(label).add(entry.id);
    }
  }
  return {
    ids,
    resolve(label) {
      const matches = names.get(label);
      return matches?.size > 1 ? null : matches?.values().next().value ?? label;
    },
    display(id) {
      const label = ids.get(id)?.name || id;
      return names.get(label)?.size > 1 ? label + ' (' + id + ')' : label;
    },
  };
}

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
      || (unit.product && unit.product !== product && unit.product !== products.ids.get(product)?.name)
      || (unit.project && unit.project !== project && unit.project !== projects.ids.get(project)?.name)) return unknown;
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

function groupOf(scope, period, key, products, projects) {
  const { product, project, purpose, suggested = false } = scope;
  return { key, productId: product, product: products.display(product), project: projects.display(project),
    purpose, suggested, rows: [], days: period.map(day => ({ ...day, mix: [0, 0, 0, 0] })) };
}

// Include newly ready items without inventing dispatches. Only measured
// dispatch, review, fix and landing events contribute to the Skyline.
export function portfolio(read, features = [], workspace, registry) {
  const products = directory(registry?.products), projects = directory(registry?.projects);
  const period = daysEnding(dayKey(new Date(read.asOf)), 7);
  const index = indexFeatures(features ?? []);
  const groups = new Map();
  for (const row of read.records) {
    const events = row.events.filter(e => e.at >= period[0].from);
    const ready = Date.parse(row.unit.readyAt);
    if (!events.length && !(row.unit.state === 'ready' && ready >= period[0].from && ready <= read.asOf)) continue;
    const scope = membership(row, index, workspace, products, projects);
    const key = JSON.stringify([scope.product, scope.project]);
    if (!groups.has(key)) groups.set(key, groupOf(scope, period, key, products, projects));
    const group = groups.get(key);
    group.suggested ||= !!scope.suggested;
    const target = row.unit.targetRelease;
    group.rows.push({ ...row, events, latest: events[0]?.at ?? ready, target, feature: scope.feature,
      suggested: scope.suggested, status: row.unit.state || 'Unreported' });
    for (const e of events) group.days.find(d => e.at < d.until).mix[kinds.indexOf(e.kind)]++;
  }
  for (const group of groups.values()) group.rows.sort((a, b) => b.latest - a.latest || a.key.localeCompare(b.key));
  const rank = g => g.product === 'Unassigned' ? 4 : g.product === 'Compose' ? 0 :
    g.product === 'SmartMemory' && g.project === 'Studio' ? 1 : g.product === 'SmartMemory' && g.project === 'Core' ? 2 : 3;
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key));
}
