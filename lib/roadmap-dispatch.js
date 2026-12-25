import { overlaps as sharedPaths } from './file-scope.js';

// Both the work board and the final server check use qualified IDs and explicit work links.
// A name match, a lane or a title alone never authorizes an ops launch.
export function executionLinks(data, handoffs = {}, entries = [], disputes = []) {
  const byWork = new Map(),
    byFeature = new Map(),
    busy = new Map();
  function add(unit, id) {
    if (!unit || !id) return;
    if (!byWork.has(unit)) byWork.set(unit, new Set());
    if (!byFeature.has(id)) byFeature.set(id, new Set());
    byWork.get(unit).add(id);
    byFeature.get(id).add(unit);
  }
  for (const a of data.execution?.assignments ?? []) add(a.work, a.project + ':' + a.code);
  // On enrollment tasks are frozen import evidence, including possible matches.
  // Even a verified historical row cannot restore an assignment since removed.
  if (!data.enrollment) {
    for (const task of data.tasks ?? []) for (const unit of task.units ?? []) add(unit, task.parent);
  }
  for (const record of handoffs.records ?? []) {
    for (const code of record.features ?? []) {
      const id = handoffs.roadmapProject + ':' + code;
      add(record.work, id);
      if (!['filed', 'retired', 'complete', 'completed'].includes(record.state))
        busy.set(id, record.work + ' · ' + record.state);
    }
  }
  const names = new Map();
  for (const row of data.features) {
    for (const name of [row.id, row.code, row.legacyId, ...(row.aliases ?? [])]) {
      if (!name) continue;
      if (!names.has(name)) names.set(name, new Set());
      names.get(name).add(row.id);
    }
  }
  for (const e of entries)
    for (const target of [e.roadmapId, ...(e.features ?? [])].filter(Boolean)) {
      const candidates = names.get(target);
      if (!candidates || candidates.size !== 1) add(e.id, '@unresolved');
      else add(e.id, [...candidates][0]);
    }
  // Disputed rows explain a hold but cannot grant ownership or become launch choices.
  const conflicts = new Map();
  for (const dispute of disputes) {
    const ids = new Set(byWork.get(dispute.id));
    for (const occurrence of dispute.occurrences)
      for (const target of occurrence.targets) for (const id of names.get(target) ?? []) ids.add(id);
    for (const id of ids) {
      if (!conflicts.has(id)) conflicts.set(id, []);
      conflicts.get(id).push(dispute);
    }
  }
  return { byWork, byFeature, busy, conflicts };
}

/** The starts that still count: not refused, and not followed by a new try that was not refused. */
export function liveReceipts(receipts) {
  const followed = new Set(receipts.filter((r) => r.state !== 'refused' && r.retryOf).map((r) => r.retryOf));
  return receipts.filter((r) => r.state !== 'refused' && !followed.has(r.request));
}

/**
 * The history of started jobs, with what is proven to have ended. A job that died without a last word stays "requested" there;
 * once proven not to run (`settled` = requests) it holds neither its feature nor what the feature uses.
 */
export function provenRows(rows, receipts, settled) {
  const ended = new Set(liveReceipts(receipts).filter((r) => settled.has(r.request)).map((r) => r.unit));
  return rows.map((a) => (ended.has(a.unit) ? { ...a, state: 'ended' } : a));
}

export const occupying = (a) => a.current && ['requested', 'running', 'queued'].includes(a.state);

/** Why nothing starts on a lane that is at work, with the job that holds it when its name is known. */
export const laneBusy = (lane, job) => `Lane ${lane} is busy${job ? ` with job ${job}` : ''}. This can start when that job has ended.`;

/** Of a copy that is out of date, the word of its own project counts. */
const statusOf = (row) => row.ownerSays?.status ?? row.status;

export function deliveryHold(row, links, attempts) {
  if (
    !row ||
    row.archived ||
    row.invalidRecord ||
    row.ambiguous ||
    row.review?.length ||
    row.graphDifference ||
    row.alternative
  )
    return 'Resolve the roadmap record';
  const status = statusOf(row);
  if (status !== 'PLANNED') return 'Status · ' + status;
  if (row.commitment !== 'active') return 'Needs active plan approval';
  if (row.planningFactors?.release === 'hold') return 'On release hold';
  if (links.busy.has(row.id)) return 'Existing assignment · ' + links.busy.get(row.id);
  const current = attempts.find((a) => a.feature === row.id && occupying(a));
  if (current) return (current.fresh ? 'Current' : 'Last known') + ' attempt · ' + current.job + ' · ' + current.state;
  return null;
}

export function entryHold(entry, id, links) {
  if (!entry) return 'No filed launch for this unit';
  const owners = links.byWork.get(entry.id);
  if (owners?.size !== 1 || !owners.has(id)) return 'Missing or shared work link';
  if (!entry.launchable) return entry.why || 'Launcher unavailable';
  if (entry.workKind === 'author' && entry.hold?.decision !== 'pass')
    return entry.hold?.line || 'Cadence clearance unavailable';
  return null;
}

export function conflictKeys(data) {
  const keys = new Map();
  const add = (id, key) => {
    if (!keys.has(id)) keys.set(id, new Set());
    keys.get(id).add(key);
  };
  for (const row of data.features)
    for (const repo of row.repositories ?? []) add(row.id, 'repo ' + row.product + '/' + repo);
  for (const a of data.execution?.assignments ?? []) {
    const id = a.project + ':' + a.code;
    if (a.lane) add(id, 'lane ' + a.lane);
    if (a.work) add(id, 'unit ' + a.work);
  }
  return keys;
}

export function occupiedKeys(data, links, attempts) {
  const keys = conflictKeys(data);
  const held = new Map();
  const active = new Set([...links.busy.keys(), ...attempts.filter(occupying).map((a) => a.feature)]);
  for (const row of data.features) if (['IN_PROGRESS', 'PARTIAL'].includes(statusOf(row))) active.add(row.id);
  for (const id of active) for (const key of keys.get(id) ?? []) held.set(key, id);
  return { keys, held, active };
}

export function resourceHold(id, { keys, held }) {
  for (const key of keys.get(id) ?? [])
    if (held.has(key) && held.get(key) !== id) return key + ' in use by ' + held.get(key);
  return null;
}

export function factorKeys(row) {
  const { people = [], files = [] } = row.planningFactors ?? {};
  return [
    ...people.map((name) => 'person ' + name.normalize().toLowerCase()),
    ...files.map((file) => 'file ' + (row.product ?? row.project ?? 'workspace') + '/' + file),
  ];
}

const ENDS = {
  ended: 'The job has ended.', failed: 'The job ended with an error.', stopped: 'The job was stopped.',
  'ended without a result': 'The job ended without a result.', 'never started': 'The job never started.',
};
/** What became of a start, in one sentence: `{state, end}` from the server, or null when nobody can tell. */
export function outcomeWords(outcome) {
  if (outcome?.state === 'running') return 'The job runs now.';
  return outcome?.state === 'gone' ? ENDS[outcome.end] ?? 'This start does not run any more.' : null;
}

/** The features that have a job now: by the history of started jobs, or by a start that is not proven to have ended. */
export function runningFeatures(rows, receipts, settled) {
  const started = liveReceipts(receipts).filter((r) => !settled.has(r.request));
  return new Set([...rows.filter(occupying), ...started].map((r) => r.feature));
}

/** Two jobs that write the same file do not run side by side: the second waits, and the reason names the first and the file. */
export function fileHold(data, row, running) {
  const files = row.planningFactors?.files ?? [];
  const place = (r) => r.product ?? r.project ?? 'workspace';
  if (files.length) for (const other of data.features) {
    if (other.id === row.id || !running.has(other.id) || place(other) !== place(row)) continue;
    const shared = [...new Set(sharedPaths(files, other.planningFactors?.files ?? []).map(([mine]) => mine))];
    if (shared.length) return `Waits for ${other.code ?? other.id}${other.title ? ` (${other.title})` : ''}. ` +
      `A job is at work on it, and both change ${shared.join(', ')}.`;
  }
  return null;
}

// People guide the wave planner and are named before a start. A shared file is named here too, and holds while a job writes it (fileHold).
export function launchReview(data, row, active) {
  const statuses = new Map([...data.features, ...data.references].map(r => [r.id, statusOf(r)]));
  const planned = new Set(factorKeys(row));
  const overlaps = [];
  if (planned.size) for (const other of data.features) {
    if (other.id === row.id || !active.has(other.id)) continue;
    const shared = factorKeys(other).filter(key => planned.has(key));
    if (shared.length) overlaps.push({ id: other.id, shared });
  }
  return {
    prerequisites: row.depends_on.map(id => ({ id, status: statuses.get(id) })),
    people: row.planningFactors?.people ?? [],
    files: row.planningFactors?.files ?? [],
    overlaps,
  };
}
