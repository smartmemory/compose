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

/** The first part of a code: RD of RD-12. */
const familyOf = (code) => String(code).split(':').at(-1).split('-')[0];

/**
 * Answers for a unit of the shared work lists whether it belongs to another project: every item it names is unknown here, and the name shows
 * that it is not one of ours. A code of our own that is missing stays, because somebody may have mistyped or removed it.
 */
export function ofAnotherProject(data, { byWork }) {
  const projects = new Set([...(data.portfolio?.projects ?? []).map(({ id }) => id), ...data.features.map((row) => row.project)]);
  const families = new Set(data.features.flatMap((row) => [row.code, row.legacyId, ...(row.aliases ?? [])]).filter(Boolean).map(familyOf));
  return (entry) => {
    const targets = [entry.roadmapId, ...(entry.features ?? [])].filter(Boolean);
    const owners = byWork.get(entry.id);
    if (!targets.length || data.features.length === 0 || owners?.size !== 1 || !owners.has('@unresolved')) return false;
    return targets.every((target) => (target.includes(':') ? !projects.has(target.split(':')[0]) : !families.has(familyOf(target))));
  };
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

export function commitmentHold(row) {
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
  return null;
}

export function deliveryHold(row, links, attempts) {
  const hold = commitmentHold(row);
  if (hold) return hold;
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
  'given up': 'Somebody looked for the job and said that it does not run.',
};
/** What became of a start, in one sentence: `{state, end}` from the server, or null when nobody can tell. */
export function outcomeWords(outcome) {
  if (outcome?.state === 'running') return 'The job runs now.';
  return outcome?.state === 'gone' ? ENDS[outcome.end] ?? 'This start does not run any more.' : null;
}

/**
 * The same for a start that is over, with the way on: what frees its wave step first, or `again` where the list `entries` really offers a
 * new try after this `request`. A unit that waits for its review, or a step that is still taken, is never called free.
 */
export function overWords(outcome, entries, request, again = 'It can be tried again.') {
  const offered = entries?.some((e) => e.launchable && e.retry?.of === request);
  return [outcomeWords(outcome) ?? 'This start does not run any more.', outcome?.left ?? (offered && again)].filter(Boolean).join(' ');
}

/** The features that have a job now, each with its units: by the history of started jobs, or by a start that is not proven to have ended. */
export function runningFeatures(rows, receipts, settled) {
  const started = liveReceipts(receipts).filter((r) => !settled.has(r.request));
  const work = new Map();
  for (const { feature, unit } of [...rows.filter(occupying), ...started]) work.set(feature, (work.get(feature) ?? new Set()).add(unit));
  return work;
}

const noBriefs = () => [];
const placeOf = (row) => row.product ?? row.project ?? 'workspace';
/** What a feature changes: the files of its plan and those under "## Files" in the briefs of `units`, without the project's name in front. */
export function changedFiles(row, units = [], briefFilesOf = noBriefs) {
  const names = [placeOf(row), ...(row.repositories ?? [])].map((name) => name + '/');
  const all = [...(row.planningFactors?.files ?? []), ...[...units].flatMap(briefFilesOf)];
  return [...new Set(all.map((file) => { const name = names.find((n) => file.startsWith(n) && file !== n); return name ? file.slice(name.length) : file; }))];
}

/** Two jobs that write the same file do not run side by side: the second waits, and the reason names the first and the file. */
export function fileHold(data, row, running, files = changedFiles(row), briefFilesOf = noBriefs) {
  if (files.length) for (const other of data.features) {
    if (other.id === row.id || !running.has(other.id) || placeOf(other) !== placeOf(row)) continue;
    const shared = [...new Set(sharedPaths(files, changedFiles(other, running.get(other.id), briefFilesOf)).map(([mine]) => mine))];
    if (shared.length) return `Waits for ${other.code ?? other.id}${other.title ? ` (${other.title})` : ''}. ` +
      `A job is at work on it, and both change ${shared.join(', ')}.`;
  }
  return null;
}

// People guide the wave planner and are named before a start. A shared file is named here too, and holds while a job writes it (fileHold).
export function launchReview(data, row, active, files = changedFiles(row)) {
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
    files,
    overlaps,
  };
}
