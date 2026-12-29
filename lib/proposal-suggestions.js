// A brief supplies words only. The server derives endpoints and looks up
// decisions exclusively in the preceding saved proposal revision.
import { DiscussionError } from './discussion.js';
import { briefEdges } from './roadmap-graph/deps-gen.js';
import { checkedPlan, reviewBinding } from './roadmap-reader/plan-contract.js';
import { identityKey as key } from './roadmap-reader/plan-projection.js';
import { hash } from './roadmap-journal.js';

export const suggestionPair = edge => JSON.stringify([key(edge.consumer), key(edge.prerequisite)]);
const stale = () => { throw new DiscussionError(409, 'The suggestion changed. Save the brief again and review the current evidence.'); };

export function proposalLinks(family, sent, prior, by) {
  const { source, content, review, request, of } = sent;
  if (!family || family.workspaces[0].unavailable || source !== family.revision)
    throw new DiscussionError(409, 'The roadmap changed. Reload it and review the target before saving.');
  const plan = checkedPlan(family);
  const { candidates, notices } = infer(plan, content);
  const records = new Map(plan.records.map(row => [key(row.id), row]));
  const previous = new Map((prior?.suggestions ?? []).map(row => [row.key, row]));
  if (review && (prior?.source !== source || hash(prior.content) !== hash(content) || !previous.has(review.key))) stale();
  const decisions = new Map();
  const suggestions = candidates.map(candidate => {
    const id = reviewBinding(plan, candidate, records);
    let row = previous.get(id);
    if (review?.key === id) {
      const { disposition, strength, reason } = review;
      const stamp = { of, by, reason, source, request };
      const edge = { ...candidate, disposition, strength, decision: hash({ id, disposition, strength, stamp }) };
      row = { key: id, edge, review: stamp, binding: reviewBinding(plan, edge, records) };
    }
    if (!row?.review) return { key: id, edge: candidate };
    if (reviewBinding(plan, row.edge, records) !== row.binding) stale();
    decisions.set(row.edge.decision, row.binding);
    return row;
  });
  if (review && !suggestions.some(row => row.review?.request === request)) stale();
  const graph = suggestions.length ? checkedPlan(family, { revision: source, suggestions: suggestions.map(row => row.edge), decisions }) : plan;
  return { graph, suggestions, notices, projection: graph.revision };
}

// Confidence describes the exact text match, never the truth of the stated
// dependency. Ambiguous short codes cannot resolve to the first project seen.
function infer(plan, content) {
  const known = new Map(), notices = new Set(), pairs = new Map();
  const declared = new Set(plan.edges.map(suggestionPair));
  for (const { id } of plan.records) known.set(id.work, known.has(id.work) ? null : id);
  for (const { id } of content.items) known.set(id.work, null);
  for (const { from, to, evidence } of briefEdges(content.brief)) {
    const consumer = known.get(to), prerequisite = known.get(from);
    if (!consumer || !prerequisite || from === to) {
      notices.add('Check ' + to + ' → ' + from + '. Each code must identify a different existing item in exactly one project.');
      continue;
    }
    const pair = suggestionPair({ consumer, prerequisite });
    if (declared.has(pair)) continue;
    if (!pairs.has(pair)) pairs.set(pair, { consumer, prerequisite, words: new Set() });
    pairs.get(pair).words.add(evidence);
  }
  const candidates = [...pairs.values()].map(({ consumer, prerequisite, words }) => ({
    consumer, prerequisite, origin: 'inferred', strength: 'hard', disposition: 'proposed',
    reason: 'The brief directly names both items and their dependency.', evidence: [...words].join('\n'), confidence: 1,
  }));
  return { candidates, notices: [...notices] };
}
