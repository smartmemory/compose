// A question, a reviewed decision and the time it applied are separate facts.
// Only proof-checked, workspace-bound scope records reach this projection.
const STAMP = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

export function instant(value) {
  const date = typeof value === 'string' && STAMP.exec(value)?.[1];
  if (!date || !Number.isFinite(Date.parse(value))) return null;
  return new Date(date).toISOString().slice(0, 10) === date ? Date.parse(value) : null;
}

// Work in effective-time order before filtering history or paging it. A successor
// retires its predecessor only within this one topic, project and repository.
function resolveChain(rows, at) {
  const seen = new Map();
  let current = null;
  for (const row of rows.sort((a, b) => a.start - b.start)) {
    if (row.start > at) break;
    if (seen.has(row.id) || current?.start === row.start) return { problem: 'Conflicting IDs or effective dates.' };
    if (row.replaces) {
      if (!seen.has(row.replaces)) return { problem: 'The earlier decision is missing from this scope.' };
      if (current?.id !== row.replaces) return { problem: 'The replacement does not match the last decision.' };
    } else if (current && (current.end == null || current.end > row.start)) {
      return { problem: 'Overlapping decisions have no confirmed replacement.' };
    }
    seen.set(row.id, row);
    current = row;
  }
  if (!current || (current.end != null && current.end <= at)) return null;
  const previous = [];
  for (let prev = current.replaces; prev; prev = seen.get(prev).replaces) previous.push(seen.get(prev));
  return { current, previous };
}

export function contextAt(entries, at, { project, repo } = {}) {
  const scopes = new Map();
  for (const item of entries) {
    if (project && item.project !== project) continue;
    for (const name of item.repositories) {
      if ((repo && name !== repo) || item.except.includes(name)) continue;
      const scope = { project: item.project, topic: item.topic, repo: name };
      const key = JSON.stringify(scope);
      if (!scopes.has(key)) scopes.set(key, { scope, rows: [] });
      scopes.get(key).rows.push(item);
    }
  }
  const answers = [];
  for (const { scope, rows } of scopes.values()) {
    const resolution = resolveChain(rows, at);
    if (resolution) answers.push({ ...scope, ...resolution });
  }
  return answers.sort((a, b) => a.project.localeCompare(b.project) || a.repo.localeCompare(b.repo) || a.topic.localeCompare(b.topic));
}
