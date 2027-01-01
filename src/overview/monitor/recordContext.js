// A queue observation, a task attempt and a question have separate identities.
// The effort service binds a question by unit, effort and step. It has no lane.
import { activeForUnit } from '../../../lib/decision-place.js';

export function taskContext(row, data) {
  const { unit, duplicate, multipleLanes } = row;
  const questions = (data.asks ?? []).filter(q => q.unit === unit.id);
  if (duplicate || multipleLanes || data.workElsewhere) return { tasks: [], linked: [] };
  const tasks = data.efforts.flatMap(e => e.pieces
    .filter(p => p.unit === unit.id && !p.gone && (!p.lane || p.lane === unit.lane))
    .map(p => ({ e, p })));
  const active = tasks.filter(({ p }) => activeForUnit(p, unit.id));
  const [match] = active;
  const linked = active.length === 1 && !data.effortsUnread && !data.asksUnread ? questions.filter(q =>
    q.id && q.src && q.step && q.effort === match.e.id && q.step === match.p.id && !(q.matchCount > 1)) : [];
  return { tasks, linked, step: linked.length ? match.p : null, uncertain: linked.length < questions.length };
}

// No inference from a machine refusal or a generic task name. A partial record
// can report a unique note but it cannot rule out other holds or decisions.
export function readHold(row, record) {
  const { id, lane, state } = row.unit;
  if (row.duplicate || row.multipleLanes || !record?.stampRow || record.filed?.length ||
      record.id !== id || record.lane !== lane || record.step !== state || record.why?.step !== state ||
      !['held', 'blocked'].includes(state)) return null;
  const { text, since, source } = record.why;
  const partial = record.sources?.stamps !== 'ok';
  if (typeof source !== 'string' || !source || typeof text !== 'string' || !text.trim()) return { partial };
  // Only remove the fixed prefix emitted by whyOf in lib/unit-record.js.
  const prefix = source.startsWith('stamp ') ? state + ': ' + source.slice(6).replaceAll('_', ' ') + ' ' : '';
  const note = text.startsWith(prefix) ? text.slice(prefix.length) : text;
  return {
    partial, note, source,
    at: Number.isFinite(since) && since <= Date.parse(record.asOf) ? since : null,
  };
}
