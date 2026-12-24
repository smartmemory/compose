/**
 * another-job.test.js: COMP-ROOM-FLEET (A06 E1, E2, E4, E7): "could another job start" over the recorded allowance of one seat.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { afterRelease } from '../src/overview/initiativeAvailability.js';

const NOW = Date.parse('2026-12-24T04:00:00Z');
const iso = (min) => new Date(NOW + min * 60_000).toISOString();
const win = (left, over = {}) => ({ left, observedAt: iso(-1), resetsAt: iso(90), ...over });
const bar = (id, fiveH, sevenD, over = {}) => ({ id, name: id, status: 'active', fiveH, sevenD, ...over });
const reading = (seats, { active = 4, max = 4, ...over } = {}) => ({
  seats, active, max, agents: Array.from({ length: active }, () => ({})),
  times: { seats: { at: iso(-1) }, slots: { at: iso(-1) } }, ...over,
});
const ask = (data, needs = { fiveH: 30, sevenD: 10 }) => afterRelease('seat1', needs, data, NOW);

test('yes, with what is left, up to the exact point; one point more is no', () => {
  const data = reading([bar('seat1', win(60), win(45))]);
  const r = ask(data);
  assert.equal(r.answer, 'yes');
  assert.deepEqual(r.left, { fiveH: 30, sevenD: 35 });
  assert.deepEqual(r.slots, { free: 0, max: 4 }, 'all slots are in use now, that is told apart');
  assert.equal(r.resets.length, 2);
  assert.equal(ask(data, { fiveH: 60, sevenD: 45 }).answer, 'yes');
  const no = ask(data, { fiveH: 61, sevenD: 50 });
  assert.equal(no.answer, 'no');
  assert.match(no.reasons.join(' '), /5 hour allowance is short by 1 point \(60% left\).*7 day allowance is short by 5 points/);
});

test('unknown when a window was not read, is old, disagrees or has expired; a known shortfall stays no', () => {
  for (const bad of [undefined, win(null), win(60, { observedAt: iso(-30) }), win(60, { observedAt: undefined }), win(60, { stream: { disagrees: true } }), win(60, { resetsAt: iso(-1) }), win(60, { resetsAt: null })]) {
    const r = ask(reading([bar('seat1', bad, win(45))]));
    assert.equal(r.answer, 'unknown', JSON.stringify(bad));
    assert.ok(r.reasons[0].startsWith('5 hour allowance: '));
    assert.equal(r.left, null);
    if (!bad || bad.left == null) assert.equal(r.reasons[0], '5 hour allowance: no reading');
    assert.equal(ask(reading([bar('seat1', bad, win(5))])).answer, 'no');
  }
  assert.equal(ask(reading([bar('seat1', win(60), win(45))], { times: { seats: { at: iso(-20) }, slots: { at: iso(-1) } } })).answer, 'unknown');
  assert.equal(ask(reading([bar('seat1', win(60), win(45), { status: 'uncertain', statusWhy: 'no list' })])).answer, 'unknown');
});

test('5 of 4 slots in use: one release leaves none; an unread slot count is said, never 0', () => {
  const over = ask(reading([bar('seat1', win(60), win(45))], { active: 5 }));
  assert.equal(over.answer, 'no');
  assert.match(over.reasons[0], /5 of 4 slots/);
  const r = ask(reading([bar('seat1', win(60), win(45))], { active: undefined, agents: null, times: { seats: { at: iso(-1) } } }));
  assert.equal(r.answer, 'yes');
  assert.equal(r.slots.free, null);
  assert.ok(r.slots.why);
});

test('a retired or unlisted seat gives no answer', () => {
  assert.equal(ask(reading([bar('seat1', win(60), win(45), { status: 'retired' })])), null);
  assert.equal(ask(reading([])), null);
  assert.equal(ask(reading(null)), null);
});
