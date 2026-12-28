// Committed text revisions and independently recorded feature mutations. Never interpolate missing changes.
import { basename, dirname } from 'node:path';
import { gitIn } from './git-read.js';
import { recordLog, recordPlan } from './record-plans.js';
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

const git = (path, args) => gitIn(dirname(path), args);

// Freeze the history head when the room opens. A dirty working file is separate from this commit.
export function historyHead(path) {
  try {
    return git(path, ['rev-parse', '--verify', 'HEAD']).trim();
  } catch {
    return null;
  }
}

// Compare like fields of the same source only. An unreadable/ambiguous ID on either side cannot prove a removal.
function projection(text, mixedTables) {
  const { features, notParsed, tableLines } = readFeatures(text, {
    mixedTables,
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
  const omitted = new Set(notParsed.filter(row => !(row.reason === 'no-status-line' && tableLines.has(row.id)))
    .map((row) => row.id).filter(Boolean));
  const rows = new Map(
    features.map((f) => [
      f.id,
      {
        title: f.title,
        status: f.status,
        priority: f.priority ?? null,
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

// One kind of plan: how its commits are listed and how one commit is read whole.
const narrative = (path, mixedTables = 'record') => ({
  log: (head, limit) =>
    git(path, ['log', '--first-parent', '-' + limit, '--format=%H%x00%cI%x00%an%x00%s', head, '--', basename(path)]),
  plan: (sha) => projection(git(path, ['show', sha + ':./' + basename(path)]), mixedTables),
});
const recorded = (source) => {
  const held = new Map();
  return { log: (head, limit) => recordLog(source, head, limit), plan: (sha) => recordPlan(source, sha, held) };
};

export function readRevisions(path, head, limit = 10, mixedTables) {
  return revisionsOf(narrative(path, mixedTables), head, limit);
}

/** The same for plans kept as records. Every project in `expected` must be in the newest one, else Git does not hold this plan. */
export function readRecordRevisions(records, head, expected = [], limit = 10) {
  const revisions = revisionsOf(recorded(records), head, limit, (plan) => {
    if (expected.some((project) => !plan.projects.has(project))) throw new Error('Not every project is committed');
  });
  return revisions.map((r) => ({ ...r, kind: 'records' }));
}

/** Two complete committed plans and what differs between them. A plan is read whole or not at all. */
export function readPlans({ path, records, mixedTables }, old, recent) {
  const reader = records ? recorded(records) : narrative(path, mixedTables);
  let earlier, later;
  try {
    earlier = reader.plan(old);
    later = reader.plan(recent);
  } catch (error) {
    console.warn('[roadmap history] WARNING a committed plan could not be read whole:', error.message);
    return { readable: false };
  }
  const { changes, omitted } = difference(earlier, later);
  const left = new Set(omitted);
  const list = ({ rows }) => [...rows].filter(([id]) => !left.has(id)).map(([id, row]) => ({ id, ...row }));
  return { readable: true, earlier: list(earlier), later: list(later), changes, omitted };
}

// First-parent file revisions are contiguous on this branch. Stop at an unreadable baseline.
function revisionsOf(reader, head, limit, check) {
  const revisions = [];
  if (!head) return revisions;
  try {
    const log = reader.log(head, limit);
    let next;
    for (const line of log.trimEnd().split('\n').filter(Boolean)) {
      const [sha, ts, actor, reason] = line.split('\x00');
      const current = reader.plan(sha);
      if (!next) check?.(current);
      if (next) Object.assign(revisions.at(-1), difference(current, next), { base: sha });
      revisions.push({ sha, ts, actor, reason });
      next = current;
    }
  } catch (error) {
    console.warn('[roadmap history] WARNING older plans left out:', error.message);
    /* Preserve verified pairs, never bridge a gap. */
  }
  return revisions;
}
