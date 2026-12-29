import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFlow, writeFlow, hourRange } from '../lib/flow-location.js';
import { activityAt, indexActivity, pointerAt, freshEvents } from '../src/overview/activityModel.js';

const from = Date.parse('2026-12-17T15:00:00Z');
const until = from + 3_600_000;
const work = { workspace: 'shop', project: 'app', work: 'TEST-1' };
const attempt = { assignment: 'review', revision: 1, attempt: 'request-1' };
const link = { sender: 'Ana', recipient: 'Kai', handoff: 'request-1' };
const event = (id, kind, actor, offset, fields = {}) => ({ id, kind, actor, work, attempt,
  at: new Date(from + offset).toISOString(), evidence: id, ...fields });
const sent = event('send', 'sent', 'Ana', 0, link);
const delivered = event('relay', 'delivered', 'Office', 60_000, link);
const accepted = event('ack', 'accepted', 'Kai', 60_000, link);

test('midnight Skyline selection and Flow visit preserve only scoped identifiers, not the previous room', () => {
  const range = hourRange({ date: '2026-12-17', start: '23:00' }, 480);
  assert.deepEqual(range, { from, until });
  const link = writeFlow('?view=first&tab=work&other=yes', { workspace: 'shop', from, until, event: 'A:1', inspect: true, q: 'draft' });
  assert.deepEqual(readFlow(link), { workspace: 'shop', from, until, event: 'A:1', inspect: true });
  assert.doesNotMatch(link, /draft/);
  assert.equal(writeFlow(link, null), '?view=first&tab=work&other=yes');
  assert.equal(readFlow(link.replace('tab=work', 'tab=home')), null);
});

test('at the same instant, step to delivery before acceptance with no later status on the map or in the list', () => {
  const index = indexActivity([sent, delivered, accepted], from, until);
  const then = activityAt(index, 1);
  assert.equal(then.events.length, 2);
  assert.equal(then.transfers.length, 1);
  assert.equal(then.waits, 1);
  assert.equal(then.transfers[0].kind, 'delivered');
  assert.equal(then.transfers[0].accepted, undefined);
  const after = activityAt(index, 2);
  assert.equal(after.waits, 0);
  assert.equal(after.transfers[0].accepted.id, 'ack');
  assert.equal(pointerAt(index, 'send'), 0);
  assert.equal(pointerAt(index, 'unknown'), -1);
  assert.deepEqual(freshEvents(index.events, [sent, delivered, accepted, event('late', 'held', 'Ana', 1000)]), { added: 1, removed: 0 });
});

test('repeated short codes and shared participants never combine attempts or borrow a receipt', () => {
  const other = { ...accepted, id: 'second', work: { ...work, project: 'site' } };
  const another = { ...sent, id: 'third', attempt: { ...attempt, revision: 2 } };
  const index = indexActivity([sent, another, other], from, until);
  const frame = activityAt(index, 2);
  assert.equal(frame.people.filter(p => p.name === 'Kai').length, 1);
  assert.equal(frame.groups.length, 2);
  assert.equal(frame.waits, 2);
  assert.equal(frame.transfers.length, 3);
  assert.equal(frame.transfers.find(row => row.accepted)?.sent, undefined);
});

test('carried receipts appear once without adding a new event to the density bars', () => {
  const index = indexActivity([{ ...sent, carried: true }, delivered], from, until);
  assert.equal(index.density.reduce((a, b) => a + b, 0), 1);
  assert.equal(activityAt(index, 0).waits, 1);
});

test('the waiting list names the last proven step of each open attempt, including a carried wait', () => {
  const other = event('held', 'held', 'Lee', 10, { work: { ...work, project: 'site' } });
  const index = indexActivity([{ ...sent, carried: true }, other, delivered, accepted], from, until);
  const ids = frame => frame.waiting.map(row => row.id).sort();
  assert.deepEqual(ids(activityAt(index, 0)), ['send']);
  assert.deepEqual(ids(activityAt(index, 2)), ['held', 'relay']);
  assert.deepEqual(ids(activityAt(index, 3)), ['held']);
  assert.deepEqual(ids(activityAt(index, 3, 'app')), []);
});

test('the attempt inspector separates assignment and launch evidence even if their labels coincide', () => {
  const assigned = { ...sent, source: 'assignment' };
  const started = event('scheduled', 'started', 'Kai', 1000, { source: 'launch' });
  const index = indexActivity([assigned, started], from, until);
  assert.equal(index.attempts.size, 2);
  assert.deepEqual(index.attempts.get(index.events[0].key).map(e => e.id), ['send']);
  assert.deepEqual(activityAt(index, 1).waiting.map(e => e.id), ['send']);
});
