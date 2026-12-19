// Store only handles, revisions and decisions in this tab. Reload titles,
// comments and status from the owning workspace on every return.
const handle = /^IDEA-[0-9]+$/;
const writes = ['P0', 'P1', 'P2', 'kill', 'promote'];
const decisions = [...writes, 'skip', 'review'];
const key = workspace => 'compose.triage.v1.' + workspace;

export function startTriage(workspace, queue, ideas) {
  const byTag = new Map();
  for (const [order, idea] of ideas.entries()) {
    for (const tag of new Set(idea.tags)) {
      if (!byTag.has(tag)) byTag.set(tag, []);
      byTag.get(tag).push(order);
    }
  }
  const entries = queue.map(({ id, revision, tags }) => {
    const matches = new Map();
    for (const tag of new Set(tags)) {
      for (const index of byTag.get(tag) ?? []) {
        if (ideas[index].id !== id) matches.set(index, (matches.get(index) ?? 0) + 1);
      }
    }
    const score = index => matches.get(index) / Math.max(tags.length, ideas[index].tags.length);
    const related = [...matches.keys()].filter(index => score(index) > 0.25)
      .sort((a, b) => score(b) - score(a) || a - b).slice(0, 3).map(i => ideas[i].id);
    return { id, revision, related };
  });
  return { workspace, entries, results: [], pending: null };
}

export function readTriage(workspace) {
  try {
    const text = sessionStorage.getItem(key(workspace));
    if (!text) return {};
    const state = JSON.parse(text);
    const { entries, results, pending } = state;
    if (state.workspace !== workspace || !Array.isArray(entries) || !entries.length ||
        !Array.isArray(results) || results.length > entries.length ||
        !results.every(value => decisions.includes(value)) ||
        (pending !== null && (results.length === entries.length || !writes.includes(pending))) ||
        new Set(entries.map(row => row.id)).size !== entries.length ||
        !entries.every(row => handle.test(row.id) && /^[a-f0-9]{64}$/.test(row.revision) &&
          Array.isArray(row.related) && row.related.length <= 3 && row.related.every(id => handle.test(id))))
      throw Error('Invalid review');
    return { state };
  } catch {
    return { warning: 'The saved review could not be read. Check the board before starting again.' };
  }
}

export function saveTriage(workspace, state) {
  try {
    if (state) sessionStorage.setItem(key(workspace), JSON.stringify(state));
    else sessionStorage.removeItem(key(workspace));
    return { state };
  } catch {
    return { state, warning: 'This tab could not save review progress. Check the board before resuming.' };
  }
}

export function recordDecision(state, id, decision) {
  const row = state.entries[state.results.length];
  if (row?.id !== id || !decisions.includes(decision) ||
      (state.pending && decision !== state.pending && decision !== 'review')) return state;
  return { ...state, pending: null, results: [...state.results, decision] };
}
