// Build immutable lookup tables once per reading. Reveal only the prefix at
// the playhead, even when a later event shares the same clock reading.
import { waitingAt, waitKey } from '../../lib/activity-waits.js';

const workKey = ({ workspace, project, work }) => JSON.stringify([workspace, project, work]);
export const attemptKey = ({ source, work, attempt, step, retry }) =>
  JSON.stringify([source, workKey(work), attempt.assignment, attempt.revision, attempt.attempt, step, retry]);
const transferKey = row => JSON.stringify([attemptKey(row), row.handoff, row.sender, row.recipient]);
const groupKey = ({ work, lane }) => lane
  ? JSON.stringify([work.workspace, work.project, 'lane', lane])
  : workKey(work);
const names = e => [...new Set([e.sender, e.recipient, e.actor].filter(Boolean))];

export const action = {
  started: 'Started', sent: 'Sent', delivered: 'Delivered', accepted: 'Accepted', held: 'Held',
  retried: 'Retried', ended: 'Ended', failed: 'Failed', landed: 'Landed', requested: 'Requested',
  queued: 'Queued', dequeued: 'Left queue', progress: 'Progress', submitted: 'Submitted', verified: 'Verified', retired: 'Retired',
};

export function indexActivity(events, from, until) {
  const byId = new Map(), attempts = new Map(), density = Array(64).fill(0), binStarts = new Map();
  const indexed = events.map((e, position) => {
    const time = Date.parse(e.at);
    const bin = Math.max(0, Math.min(63, Math.floor((time - from) * 64 / (until - from))));
    if (!e.carried) {
      if (!density[bin]) binStarts.set(bin, position);
      density[bin]++;
    }
    const text = [e.work.project, e.work.work, e.session, e.feature,
      e.wave && 'wave ' + e.wave, e.lane && 'lane ' + e.lane, e.attempt.assignment, e.attempt.attempt,
      e.step, ...names(e), action[e.kind]].filter(Boolean).join(' ').toLowerCase();
    const row = { ...e, bin, time, position, people: names(e), text, group: groupKey(e), key: attemptKey(e), wait: waitKey(e) };
    byId.set(e.id, position);
    if (!attempts.has(row.key)) attempts.set(row.key, []);
    attempts.get(row.key).push(row);
    return row;
  });
  return { from, until, events: indexed, byId, density, attempts, binStarts };
}

export const pointerAt = (index, id) => index.byId.get(id) ?? -1;

export function freshEvents(current, next) {
  const old = new Set(current.map(e => e.id));
  let added = 0;
  for (const row of next) if (!old.delete(row.id)) added++;
  return { added, removed: old.size };
}

function recordTransfer(transfers, event) {
  const key = transferKey(event);
  const previous = transfers.get(key);
  const next = { ...previous, key, kind: event.kind, last: event, [event.kind]: event };
  transfers.set(key, next);
}

function connect(people, groups, row, placement) {
  let group = groups.get(row.group);
  if (!group) {
    group = { key: row.group, project: row.work.project, label: placement.lane ? 'Lane ' + placement.lane : row.work.work,
      people: new Set(), work: new Map(), sessions: new Set(), count: 0 };
    groups.set(row.group, group);
  }
  group.work.set(row.work.work, row);
  group.count += row.carried ? 0 : 1;
  group.last = row;
  if (row.session) group.sessions.add(row.session);
  for (const name of row.people) {
    if (!people.has(name)) people.set(name, { name, groups: new Set(), sessions: new Set() });
    const person = people.get(name);
    person.groups.add(group.key);
    if (row.session && row.actor === name) person.sessions.add(row.session);
    person.last = row;
    group.people.add(name);
  }
}

export function activityAt(index, position, filter = '', asOf) {
  const events = index.events.slice(0, position + 1);
  const groups = new Map(), people = new Map(), transfers = new Map();
  const term = filter.trim().toLowerCase();
  const matches = term ? new Set(events.filter(r => r.text.includes(term)).map(r => r.wait)) : null;
  // The map locates each attempt once using its latest evidence through
  // this position. Keep the individual receipt and the index unchanged.
  const visible = [], placement = new Map();
  for (const row of events) if (row.source === 'launch') placement.set(row.key, row);
  for (const receipt of events) {
    if (matches && !matches.has(receipt.wait)) continue;
    const place = placement.get(receipt.key) || receipt;
    const row = place.group === receipt.group ? receipt : { ...receipt, group: place.group };
    visible.push(row);
    connect(people, groups, row, place);
    if (row.handoff) recordTransfer(transfers, row);
  }
  // Search may hide the relaunch. It cannot put the original job back in the queue.
  const time = asOf ?? Math.max(index.from, events.at(-1)?.time ?? index.from);
  const waiting = waitingAt(events, time).map(receipts => receipts.at(-1))
    .filter(row => !matches || matches.has(row.wait));
  return { events: visible, groups: [...groups.values()], people: [...people.values()],
    transfers: [...transfers.values()], waiting, waits: waiting.length };
}
