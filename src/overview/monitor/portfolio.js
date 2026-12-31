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
    for (const key of new Set([f.code, f.id].filter(Boolean))) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(f);
    }
  }
  return index;
}

const unknown = { product: 'Unassigned', project: 'Unassigned', purpose: 'Product or project needs confirmation' };

function membership(row, index, workspace) {
  const { unit, features } = row;
  const refs = features.length ? features : [unit.id];
  const links = refs.map(key => index.get(key) ?? []);
  const found = links.flat();
  if (found.length) {
    const { product, project } = found[0];
    if (links.some(list => list.length !== 1) || found.some(f => f.product !== product || f.project !== project)
      || (unit.product && unit.product !== product) || (unit.project && unit.project !== project)) return unknown;
    return { product, project, purpose: 'Roadmap work', feature: found.length === 1 ? found[0] : null };
  }
  if (unit.product) return { product: unit.product, project: unit.project || 'No project', purpose: 'Recorded queue work' };
  if (unit.project || !['smartmemory', 'compose', 'forge'].includes(workspace?.toLowerCase())) return unknown;
  const hint = suggestions.find(([pattern]) => pattern.test(unit.id));
  if (!hint) return unknown;
  const [, product, project, purpose] = hint;
  return { product, project, purpose, suggested: true };
}

function groupOf(scope, period, key) {
  const { product, project, purpose, suggested = false } = scope;
  return { key, product, project, purpose, suggested, rows: [], days: period.map(day => ({ ...day, mix: [0, 0, 0, 0] })) };
}

// Include newly ready items without inventing dispatches. Only measured
// dispatch, review, fix and landing events contribute to the Skyline.
export function portfolio(read, features = [], workspace) {
  const period = daysEnding(dayKey(new Date(read.asOf)), 7);
  const index = indexFeatures(features ?? []);
  const groups = new Map();
  for (const row of read.records) {
    const events = row.events.filter(e => e.at >= period[0].from);
    const ready = Date.parse(row.unit.readyAt);
    if (!events.length && !(row.unit.state === 'ready' && ready >= period[0].from && ready <= read.asOf)) continue;
    const scope = membership(row, index, workspace);
    const key = JSON.stringify([scope.product, scope.project]);
    if (!groups.has(key)) groups.set(key, groupOf(scope, period, key));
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
