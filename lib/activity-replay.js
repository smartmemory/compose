// Project only the recorded evidence visible in a half-open interval. A carried
// wait is context, never a second occurrence of the receipt.
import { createHash } from 'node:crypto';
import { waitingAt } from './activity-waits.js';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const rank = ['retried', 'sent', 'delivered', 'accepted', 'requested', 'held', 'queued', 'dequeued',
  'started', 'progress', 'submitted', 'verified', 'retired', 'ended', 'failed', 'landed'];
export const compareActivity = (a, b) => Date.parse(a.at) - Date.parse(b.at) ||
  (a.sequence ?? 0) - (b.sequence ?? 0) || rank.indexOf(a.kind) - rank.indexOf(b.kind) || a.id.localeCompare(b.id);
// Check the entire snapshot before partitioning it. A conflicting duplicate
// may be on another page or in a different part of the timeline.
export function projectWindow(source, from, until) {
  const { workspace, readAt } = source;
  const first = Date.parse(from), last = Date.parse(until), now = Date.parse(readAt);
  if (!(first < last) || !Number.isFinite(now)) throw Error('Invalid activity interval');
  const occurrences = new Map(), conflicts = new Set();
  for (const row of source.events) {
    if (row.work?.workspace !== workspace || !(Date.parse(row.at) <= now) || !row.id) {
      conflicts.add(row.id);
      continue;
    }
    const earlier = occurrences.get(row.id);
    if (earlier && digest(earlier) !== digest(row)) conflicts.add(row.id);
    else occurrences.set(row.id, row);
  }
  const rows = [...occurrences.values()].filter(r => !conflicts.has(r.id) && Date.parse(r.at) < last).sort(compareActivity);
  const events = intervalRows(rows, first);
  const unverified = (source.unverified || 0) + conflicts.size;
  const coverage = unverified ? 'partial' : source.coverage;
  const status = source.stale ? 'stale' : events.length || coverage !== 'complete' ? 'ok' : 'empty';
  const snapshot = { version: 1, workspace, from, until, coverage, status, unverified, events };
  return { ...snapshot, readAt, revision: digest(snapshot) };
}

function intervalRows(rows, first) {
  const start = rows.findIndex(row => Date.parse(row.at) >= first);
  if (start === 0) return rows;
  const before = start < 0 ? rows : rows.slice(0, start);
  const carried = waitingAt(before, first).flat().sort(compareActivity).map(row => ({ ...row, carried: true }));
  return start < 0 ? carried : carried.concat(rows.slice(start));
}

// Only this small slice and the next position go to the browser.
export function pageWindow(snapshot, offset = 0, limit = 500) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > snapshot.events.length ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw Error('Invalid activity page');
  const events = snapshot.events.slice(offset, offset + limit);
  const next = offset + events.length;
  return { ...snapshot, events, next: next < snapshot.events.length ? String(next) : null };
}
