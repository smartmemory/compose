// Read-only operations adapter. No proposal or relationship is derived automatically.
// Wave, parentage, dependency and origin remain distinct in the unmodified observations.

// === 1. IMPORTS ===
import { declaredLink } from './unit-index.js';
import { collectRecordLinks } from './roadmap-unit-links.js';
import { validateObservationBatch } from './work-contracts.js';

// === 2. TYPES & CONSTANTS ===
const contributions = new Set(['feature', 'features', 'contributes']);
const independent = new Set(['no_home', 'standalone', 'independent']);

// === 3. PUBLIC API ===
/**
 * Review {observations} with policy.readCatalog(project) as in decideRelationship,
 * optionally including roadmap tasks [{id, parent, units}]. Catalog reads are scoped by the caller.
 * Returns the raw batch, declared feature matches, attributed suggestions, unresolved cases
 * and contradictions. Each result points to the original zero-based observation index(es).
 */
export function reviewObservations(batch, policy) {
  validateObservationBatch(batch);
  const { observations } = batch;
  const result = { observations, readOnly: true, declared: [], suggestions: [], unresolved: [], conflicts: [] };
  const groups = new Map();
  const catalogs = new Map();
  // 1. Refuse to join incomplete identities or guess projects from lanes.
  observations.forEach((row, index) => {
    if (row.unresolvedReason || !row.project || !row.attempt) {
      result.unresolved.push({ index, reason: row.unresolvedReason || 'missing identity' });
      return;
    }
    const key = JSON.stringify([row.workspace, row.project, row.lane, row.unit, row.attempt]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(index);
  });
  // 2. Compare only like attempts. A launch mark cannot identify two attempts.
  const launches = new Map();
  for (const indices of groups.values()) {
    const row = observations[indices[0]];
    const { workspace, project } = row;
    const marks = new Set(indices.map(i => observations[i].jobMark).filter(Boolean));
    if (marks.size > 1) result.conflicts.push({ indices, reason: 'conflicting launch marks' });
    for (const mark of marks) {
      const key = JSON.stringify([workspace, mark]);
      if (launches.has(key)) {
        result.conflicts.push({ indices: [...launches.get(key), ...indices], reason: 'ambiguous launch identity' });
      } else launches.set(key, indices);
    }
    const key = JSON.stringify([workspace, project]);
    if (!catalogs.has(key)) catalogs.set(key, catalogIndex(policy, project));
    reviewGroup(indices, catalogs.get(key), result);
  }
  return result;
}

// === 4. INTERNAL HELPERS ===
// Retain every observation when a project catalog is unavailable.
function catalogIndex(policy, project) {
  try {
    const catalog = policy.readCatalog(project);
    if (!catalog?.revision || !Array.isArray(catalog.features)) return null;
    const features = catalog.features.map(id => ({ id, level: 'feature' }));
    const tasks = (catalog.tasks ?? []).map(task => ({ ...task, level: 'task' }));
    const links = collectRecordLinks(features, tasks, (record, source) => ({
      id: record.id, level: record.level, source,
      feature: record.level === 'feature' ? record.id : record.parent,
    }));
    const counts = new Map();
    for (const id of catalog.features) counts.set(id, (counts.get(id) ?? 0) + 1);
    return { ...links, revision: catalog.revision, counts };
  } catch {
    return null;
  }
}

// Preserve source attribution and multiple independent features per attempt.
function reviewGroup(indices, catalog, result) {
  const { observations, conflicts, unresolved } = result;
  const declared = indices.filter(i => observations[i].basis === 'declared');
  const links = declared.filter(i => contributions.has(observations[i].field));
  const reasons = declared.filter(i => independent.has(observations[i].field));
  if (links.length && reasons.length) {
    conflicts.push({ indices: [...links, ...reasons], reason: 'standalone conflicts with a declared contribution' });
  }
  if (!catalog) {
    unresolved.push({ indices, reason: 'project catalog unavailable' });
    return;
  }
  const first = indices[0];
  for (const index of indices) {
    const { field, basis, value } = observations[index];
    if (contributions.has(field)) {
      const { features = [] } = declaredLink({ feature: value });
      if (!features.length) unresolved.push({ index, reason: 'empty feature declaration' });
      for (const feature of features) {
        matchFeature(index, feature, basis === 'declared', field, catalog, result);
      }
    }
    if (field === 'roadmap_id') {
      suggest(index, value, catalog.records, catalog, result);
    }
  }
  suggest(first, observations[first].unit, catalog.units, catalog, result);
}

// Even an exact task or unit ID only suggests a relationship.
function suggest(index, id, lookup, catalog, result) {
  if (!Object.hasOwn(lookup, id)) return;
  const entry = lookup[id];
  if (entry.ambiguous) result.unresolved.push({ index, reason: 'ambiguous roadmap match', matches: entry.ambiguous });
  for (const match of entry.ambiguous ?? [entry]) {
    matchFeature(index, match.feature, false, match, catalog, result);
  }
}

// Verify a unique feature at the authoritative revision before offering it.
function matchFeature(index, feature, declared, source, catalog, result) {
  if (catalog.counts.get(feature) !== 1) {
    result.unresolved.push({ index, feature, reason: 'missing or ambiguous feature' });
    return;
  }
  const target = declared ? result.declared : result.suggestions;
  target.push({ index, feature, source, catalogRevision: catalog.revision });
}
