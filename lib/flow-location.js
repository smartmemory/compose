import { clearMonitor } from './monitor-location.js';
// Only identifiers and instants belong in an Activity link. Play always starts
// from a local gesture. A link cannot start Live polling in another workspace.
const fields = ['flowWorkspace', 'flowFrom', 'flowUntil', 'flowEvent', 'flowAttempt', 'flowSelection'];

export function clearFlow(params) {
  for (const key of fields) params.delete(key);
}

export function readFlow(search) {
  const params = new URLSearchParams(search);
  if (params.get('tab') !== 'work' || !params.has('flowWorkspace')) return null;
  const [workspace, start, end, event, detail, selection] = fields.map(key => params.get(key));
  const from = Number(start), until = Number(end);
  if (!workspace || !start || !end || !Number.isSafeInteger(from) || !Number.isSafeInteger(until) ||
      until <= from || !Number.isFinite(+new Date(from)) || !Number.isFinite(+new Date(until))) return { invalid: true };
  if ((detail || selection) && !event) return { invalid: true };
  return { workspace, from, until, event, inspect: detail === '1', ...(selection ? { selection } : {}) };
}

export function writeFlow(search, visit) {
  const params = new URLSearchParams(search);
  clearFlow(params);
  if (visit) {
    clearMonitor(params);
    params.set('view', 'first');
    params.set('tab', 'work');
    params.set('flowWorkspace', visit.workspace);
    params.set('flowFrom', visit.from);
    params.set('flowUntil', visit.until);
    if (visit.event) params.set('flowEvent', visit.event);
    if (visit.selection && visit.selection !== visit.event) params.set('flowSelection', visit.selection);
    if (visit.inspect) params.set('flowAttempt', '1');
  }
  return '?' + params.toString().replace(/%3A/gi, ':');
}

export function hourRange(hour, offsetMin) {
  const from = Date.parse(hour.date + 'T' + hour.start + ':00Z') - offsetMin * 60_000;
  return { from, until: from + 3_600_000 };
}
