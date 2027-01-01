// A shared unit name is not a link. Use the selected workflow and the response
// to this exact workspace and snapshot. Keep the recorded result separate
// from a subsequent job that has not yet produced a result.
const text = value => typeof value === 'string' && value.trim().length > 0;
export const jobKey = r => JSON.stringify([r.project, r.feature, r.unit, r.run, r.wave, r.step, r.attempt, r.retry, r.job]);

export function selectedWorkflow(task, effort) {
  const binding = task.workflow;
  if (task.gone || !text(task.unit) || !text(binding?.wave) || !text(binding.run) || !text(binding.step)) return null;
  if (effort.kind !== 'wave' || binding.wave !== effort.id || task.id !== binding.wave + '#' + binding.step) return null;
  const end = task.recorded;
  if (end && (end.run !== binding.run || end.step !== binding.step)) return null;
  return { ...binding, unit: task.unit, recorded: end };
}

const labels = { running: 'Running', queued: 'Queued', dequeued: 'Left queue', refused: 'Refused',
  requested: 'Requested', failed: 'Failed', ended: 'Ended' };
const knownStates = Object.keys(labels);

// A fresh event can still describe a process that has since stopped.
export function attemptState(row) {
  if (!row.fresh && (row.state === 'running' || row.state === 'requested')) return 'Last known · ' + labels[row.state];
  if (row.state === 'running') return row.alive === true ? 'Running at check' : 'Observed running';
  return labels[row.state] ?? 'Unconfirmed';
}

const optional = value => value == null || text(value);
const observed = (value, until) => text(value) && Date.parse(value) <= until;

function validDetails(row, readAt) {
  const p = row.placement;
  if (p != null && (typeof p !== 'object' || Array.isArray(p) ||
      ![p.host, p.session, p.lane, p.model, p.engine, p.label].every(optional) ||
      ![p.startedAt, p.finishedAt].every(at => at == null || observed(at, readAt)))) return false;
  const c = row.checkouts;
  return !c || (Number.isSafeInteger(c.more) && c.more >= 0 && Array.isArray(c.places) && c.places.length <= 5 &&
    c.places.every(place => text(place?.folder) && optional(place.branch) &&
      (place.head == null || (text(place.head) && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(place.head))) &&
      observed(place.at, readAt) && observed(place.createdAt, Date.parse(place.at)) &&
      (!p?.finishedAt || observed(place.createdAt, Date.parse(p.finishedAt))) &&
      ['created', 'removing', 'gone', 'removed', 'kept'].includes(place.last)));
}

function sameReading(workspace, source, report, filtered) {
  return source && source.workspace === workspace && text(source.cut) && text(source.revision) &&
    report?.workspace === workspace && report.cut === source.cut && report.revision === source.revision &&
    report.version === 1 && (report.filtered ?? false) === filtered && Array.isArray(report.rows) &&
    Number.isFinite(Date.parse(report.readAt)) && ['ok', 'stale', 'empty', 'unverified'].includes(report.status);
}

function validJob(row, source, until) {
  return row && [row.project, row.feature, row.unit, row.job, row.run, row.step, row.evidence].every(text) &&
    (!source.project || row.project === source.project) && optional(row.wave) &&
    Number.isSafeInteger(row.attempt) && row.attempt > 0 && Number.isSafeInteger(row.retry) && row.retry >= 0 &&
    knownStates.includes(row.state) && typeof row.fresh === 'boolean' && typeof row.current === 'boolean' &&
    (row.alive == null || typeof row.alive === 'boolean') &&
    observed(row.at, until) && validDetails(row, until);
}

const partialReading = report => report.coverage !== 'complete' || report.status === 'unverified' || !!report.unverified?.length;

export function executionFor(workspace, task, source, report) {
  if (!sameReading(workspace, source, report, true) || report.rows.some(r => !r || r.unit !== task.unit))
    return { error: 'Could not verify this task in the current project.' };
  const until = Date.parse(report.readAt);
  const rows = report.rows.filter(r => r.run === task.run && r.step === task.step && r.wave === task.wave);
  if (new Set(rows.map(r => JSON.stringify([r.project, r.feature]))).size > 1 ||
      new Set(rows.map(jobKey)).size !== rows.length || rows.some(r => !validJob(r, source, until)))
    return { error: 'The job records disagree. No attempt was selected.' };
  const result = task.recorded;
  const matches = result ? rows.filter(r => r.attempt === result.number &&
    Date.parse(r.placement?.finishedAt) === Date.parse(result.at)) : [];
  const chosen = matches.length === 1 ? jobKey(matches[0]) : null;
  const partial = partialReading(report);
  return { rows, chosen, partial, readAt: report.readAt, stale: report.status === 'stale' };
}

// The broad read covers the workspace, including jobs outside the visible
// period. Checkout evidence is loaded only on a separately verified choice.
export function workspaceJobs(workspace, source, report) {
  if (!sameReading(workspace, source, report, false) || !Array.isArray(source.features)) return null;
  const until = Date.parse(report.readAt);
  const records = new Map(source.features.map(f => [f.id, f]));
  const keys = new Set();
  for (const row of report.rows) {
    if (!validJob(row, source, until) || row.checkouts || keys.has(jobKey(row))) return null;
    const record = records.get(row.feature);
    if (!record || record.ambiguous || record.invalidRecord || (record.project ?? source.project) !== row.project) return null;
    keys.add(jobKey(row));
  }
  return { rows: [...report.rows].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    readAt: report.readAt, partial: partialReading(report) };
}

export function checkedJob(workspace, source, selection, report) {
  const reading = executionFor(workspace, selection, source, report);
  if (reading.error || report.rows.length !== 1 || reading.rows.length !== 1) return null;
  const [row] = reading.rows;
  if (jobKey(row) !== jobKey(selection) || row.state !== selection.state || row.at !== selection.at ||
      row.current !== selection.current || row.alive !== selection.alive) return null;
  const placement = ['label', 'session', 'lane', 'engine', 'model', 'host', 'startedAt', 'finishedAt'];
  return placement.every(key => row.placement?.[key] === selection.placement?.[key]) ? row : null;
}

export function durationOf(row) {
  const milliseconds = Date.parse(row.placement?.finishedAt) - Date.parse(row.placement?.startedAt);
  return milliseconds > 0 ? milliseconds : null;
}

export function durationText(ms) {
  if (!ms) return 'Duration unknown';
  const sec = Math.max(1, Math.round(ms / 1000));
  return sec < 60 ? sec + 's' : Math.floor(sec / 60) + 'm ' + String(sec % 60).padStart(2, '0') + 's';
}
