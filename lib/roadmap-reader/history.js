// Committed text revisions and independently recorded feature mutations. Never interpolate missing changes.
import { execFileSync } from 'node:child_process';
import { basename, dirname } from 'node:path';
import { tableRecords } from './table.js';
import { readFeatures } from '../roadmap-records-build.js';

const mutations = new Set([
  'add_roadmap_entry',
  'set_feature_status',
  'record_completion',
  'update_roadmap_entry',
  'remove_roadmap_entry',
  'set_feature_priority',
  'add_feature_link',
  'remove_feature_link',
]);
const scalar = (v) => (typeof v === 'string' ? v.slice(0, 800) : null);

// Keep only dated, named roadmap mutations. Never expose arbitrary operational payloads.
export function eventsOf(text) {
  const events = [];
  let invalid = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const { tool, ts, code, actor, from, to, reason } = JSON.parse(line);
      if (!mutations.has(tool)) continue;
      if (!scalar(code) || !scalar(ts) || !/(Z|[+-]\d\d:\d\d)$/.test(ts) || !Number.isFinite(Date.parse(ts))) {
        invalid++;
        continue;
      }
      events.push({
        tool,
        ts,
        code,
        actor: scalar(actor),
        from: scalar(from),
        to: scalar(to),
        reason: scalar(reason),
      });
    } catch {
      invalid++;
    }
  }
  return { events, invalid };
}

// Read a path in its own repository, with no inherited job worktree or alternate index.
function git(path, args) {
  return execFileSync('git', ['-C', dirname(path), ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: 6000,
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { PATH: process.env.PATH, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_LITERAL_PATHSPECS: '1' },
  });
}

// Freeze the history head when the room opens. A dirty working file is separate from this commit.
export function historyHead(path) {
  try {
    return git(path, ['rev-parse', '--verify', 'HEAD']).trim();
  } catch {
    return null;
  }
}

// Compare like fields of the same source only. An unreadable/ambiguous ID on either side cannot prove a removal.
function projection(text) {
  const { features, notParsed } = readFeatures(text, {
    times: [],
    inSlice: () => true,
    explicitEdges: true,
    knownDep: () => true,
  });
  if (!features.length) {
    const table = tableRecords(text);
    if (!table) throw new Error('No comparable roadmap');
    for (const row of table.records) if (row.level === 'feature') features.push({ ...row, _section: row.parent });
    notParsed.push(...table.not_parsed);
  }
  const omitted = new Set(notParsed.map((row) => row.id).filter(Boolean));
  const rows = new Map(
    features.map((f) => [
      f.id,
      {
        title: f.title,
        status: f.status,
        priority: f.priority,
        phase: f._section,
        depends_on: f.depends_on.sort(),
      },
    ]),
  );
  return { rows, omitted };
}

function difference(previous, current) {
  const changes = [];
  const omitted = new Set([...previous.omitted, ...current.omitted]);
  for (const id of new Set([...current.rows.keys(), ...previous.rows.keys()])) {
    if (omitted.has(id)) continue;
    const before = previous.rows.get(id) ?? null;
    const after = current.rows.get(id) ?? null;
    if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({ id, before, after });
  }
  return { changes, omitted: [...omitted] };
}

// First-parent file revisions are contiguous on this branch. Stop at an unreadable baseline.
export function readRevisions(path, head, limit = 10) {
  const revisions = [];
  if (!head) return revisions;
  try {
    const log = git(path, [
      'log',
      '--first-parent',
      '-' + limit,
      '--format=%H%x00%cI%x00%an%x00%s',
      head,
      '--',
      basename(path),
    ]);
    let next;
    for (const line of log.trimEnd().split('\n').filter(Boolean)) {
      const [sha, ts, actor, reason] = line.split('\x00');
      const current = projection(git(path, ['show', sha + ':./' + basename(path)]));
      if (next) Object.assign(revisions.at(-1), difference(current, next), { base: sha });
      revisions.push({ sha, ts, actor, reason });
      next = current;
    }
  } catch {
    /* Preserve verified pairs, never bridge a gap. */
  }
  return revisions;
}
