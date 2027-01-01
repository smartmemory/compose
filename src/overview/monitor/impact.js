import { workMembership } from './portfolio.js';
import { taskContext } from './recordContext.js';
import { catalog } from '../../components/roadmap/reader/model.js';
import { ordering } from '../../components/roadmap/reader/schedule.js';

// The reader projects agreed hard edges into depends_on. Reuse the path
// scheduler's eligibility, including cycles, stale copies and closed work.
// A shared release label or a related work item never supplies an edge.
function buildIndex(features) {
  const seen = new Set(), repeated = new Set();
  for (const row of features) {
    if (seen.has(row.id)) repeated.add(row.id);
    seen.add(row.id);
  }
  const index = catalog(features.filter(row => row.id && !repeated.has(row.id) && Array.isArray(row.depends_on)));
  return { index, levels: ordering(index).levels };
}

function targets({ index, levels }, feature) {
  if (!levels.has(feature.id)) return [];
  return [...new Set(index.next.get(feature.id))].filter(id => levels.has(id)).map(id => {
    const target = index.byId.get(id);
    const others = [...new Set(target.depends_on)].filter(key => key !== feature.id && levels.has(key));
    return { target, others: others.map(key => index.byId.get(key)) };
  });
}

export function directDependents(features, feature) {
  if (!feature?.id || !Array.isArray(features)) return [];
  return targets(buildIndex(features), feature);
}

// The attention list covers every open question in the workspace, even
// when the associated work falls outside the chart's time window.
export function questionImpacts(read, roadmap, data, workspace) {
  const result = new Map();
  if (!read?.available || read.stale || read.partial || roadmap?.status !== 'ready' || roadmap.error ||
      !Array.isArray(roadmap.features) || !data.asks?.length || data.asksUnread || data.effortsUnread || data.workElsewhere)
    return result;
  const units = new Set(data.asks.map(q => q.unit).filter(Boolean));
  const candidates = read.records.filter(row => units.has(row.unit.id) && row.features.length &&
    ['held', 'blocked'].includes(row.unit.state));
  if (!candidates.length) return result;
  const { resolve } = workMembership(roadmap.features, workspace, roadmap.portfolio);
  let index;
  for (const row of candidates) {
    const { step } = taskContext(row, data);
    if (!step) continue;
    const { feature } = resolve(row);
    if (!feature?.id) continue;
    index ??= buildIndex(roadmap.features);
    const paths = targets(index, feature);
    if (paths.length) result.set(step, paths);
  }
  return result;
}
