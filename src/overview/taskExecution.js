// A shared unit name is not a link. Use the selected workflow and the response
// to this exact workspace and snapshot. Keep the recorded result separate
// from a subsequent job that has not yet produced a result.
const text = value => typeof value === 'string' && value.trim().length > 0;
export const jobKey = r => JSON.stringify([r.project, r.feature, r.unit, r.run, r.step, r.attempt, r.retry, r.job]);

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
      ![p.host, p.session, p.lane, p.model, p.engine].every(optional) ||
      ![p.startedAt, p.finishedAt].every(at => at == null || observed(at, readAt)))) return false;
  const c = row.checkouts;
  return !c || (Number.isSafeInteger(c.more) && c.more >= 0 && Array.isArray(c.places) && c.places.length <= 5 &&
    c.places.every(place => text(place?.folder) && optional(place.branch) &&
      (place.head == null || (text(place.head) && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(place.head))) &&
      observed(place.at, readAt) && observed(place.createdAt, Date.parse(place.at)) &&
      ['created', 'removing', 'gone', 'removed', 'kept'].includes(place.last)));
}

export function executionFor(workspace, task, source, report) {
  if (!source || source.workspace !== workspace || !text(source.cut) || !text(source.revision) ||
      report?.workspace !== workspace || report.cut !== source.cut || report.revision !== source.revision ||
      report.version !== 1 || report.filtered !== true || !Array.isArray(report.rows) || !Number.isFinite(Date.parse(report.readAt)) ||
      !['ok', 'stale', 'empty', 'unverified'].includes(report.status) ||
      report.rows.some(r => !r || r.unit !== task.unit))
    return { error: 'Could not verify this task in the current project.' };
  const until = Date.parse(report.readAt);
  const rows = report.rows.filter(r => r.run === task.run && r.step === task.step && r.wave === task.wave);
  if (new Set(rows.map(r => JSON.stringify([r.project, r.feature]))).size > 1 ||
      new Set(rows.map(jobKey)).size !== rows.length ||
      rows.some(r => ![r.project, r.feature, r.job, r.evidence].every(text) || (source.project && r.project !== source.project) ||
        !Number.isSafeInteger(r.attempt) || r.attempt <= 0 || !Number.isSafeInteger(r.retry) || r.retry < 0 ||
        !knownStates.includes(r.state) || typeof r.fresh !== 'boolean' ||
        !observed(r.at, until) || !validDetails(r, until)))
    return { error: 'The job records disagree. No attempt was selected.' };
  const result = task.recorded;
  const matches = result ? rows.filter(r => r.attempt === result.number &&
    Date.parse(r.placement?.finishedAt) === Date.parse(result.at)) : [];
  const chosen = matches.length === 1 ? jobKey(matches[0]) : null;
  const partial = report.coverage !== 'complete' || report.status === 'unverified' || report.unverified?.length > 0;
  return { rows, chosen, partial, readAt: report.readAt, stale: report.status === 'stale' };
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
