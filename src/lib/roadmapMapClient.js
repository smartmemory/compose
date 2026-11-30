/**
 * roadmapMapClient.js — the client side of GET /api/roadmap/map (COMP-ROADMAP-SCREEN-TWO-WAYS-1).
 * Both roadmap screens (Way A: the Items list on records; Way B: the Map page) read through these two calls,
 * one level and one page at a time; neither ever holds the whole tree.
 */
import { wsFetch } from './wsFetch.js';

export const PAGE_SIZE = 50;
export const SORT_LABELS = { file: 'File order', status: 'Status', changed: 'Last changed', drift: 'Drift first' };

/** Short words for the drift flags (the full flag name stays in the tooltip). */
export const FLAG_SHORT = {
  'all-tasks-landed-but-open': 'landed, still open',
  'landed-stamp-but-verdict-not-landed': 'stamp vs verdict',
  'open-with-no-task': 'open, no task',
  'task-with-no-verdict': 'no verdict',
};

async function getJson(url) {
  const res = await wsFetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `roadmap map ${res.status}`);
  return body;
}

/** One page of one level: no block/feature = blocks; block = its features; feature = its tasks. */
export function fetchRoadmapLevel({ block, feature, sort = 'file', offset = 0, limit = PAGE_SIZE } = {}) {
  const q = new URLSearchParams({ sort, offset: String(offset), limit: String(limit) });
  if (feature) q.set('feature', feature);
  else if (block) q.set('block', block);
  return getJson(`/api/roadmap/map?${q}`);
}

/** The per-cluster idea counts of one block. */
export function fetchBlockIdeas(block) {
  return getJson(`/api/roadmap/map/ideas?${new URLSearchParams({ block })}`);
}

/** The query for the level below a node. */
export function childQuery(node) {
  return node.level === 'block' ? { block: node.id } : node.level === 'feature' ? { feature: node.id } : null;
}
