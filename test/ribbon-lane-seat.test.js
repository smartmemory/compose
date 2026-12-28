/** COMP-ROOM-DAY 022: which seat, allowance and session the lane drawer names, and "unknown" for what no record has. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { laneWorker, leftWords, seatLines, sessionsForLane } from '../src/components/ribbon/lane/laneLogic.js';

const NOW = '2026-12-24T12:00:00Z';
const LANE = {
  lane: 'print', seat: null, current: { id: 'PR-LIVE-1', title: 'Print preview' }, next: [], marks: [],
  spans: [
    { kind: 'work', start: '2026-12-24T10:00:00Z', end: NOW, unit: 'PR-LIVE-1', title: 'Print preview', job: 'authoring' },
    { kind: 'wait', start: '2026-12-24T11:00:00Z', end: NOW, unit: 'PR-HELD-1', title: 'Paper size', cause: 'owner', why: 'ASK-PAPER', queueId: 'ASK-PAPER' },
  ],
};
const job = (unit, more = {}) => ({ id: `${unit}-job`, session: 'print', report: `/x/units/${unit}/report.md`, alive: true, age: 60, seat: 'seat1', ...more });
const fleet = (jobs) => ({ data: { sources: { sm_status: { value: { jobs: { value: jobs, error: null } }, error: null } } } });
const SEAT1 = { id: 'seat1', label: 'Claude Team seat 1', five_h: { used_pct: 36, resets_at: '2026-12-24T14:00:00Z', observed_at: '2026-12-24T11:58:00Z' }, seven_d: { used_pct: null } };
const meter = { seats: [SEAT1], loading: false };

describe('lane drawer: seat, allowance, session (022)', () => {
  it('names the assigned unit when the fleet has a job ID and no report path', () => {
    for (const facts of [{ unit: 'PR-LIVE-1' }, { scope: { unit: 'PR-LIVE-1' } }]) {
      const worker = laneWorker(LANE, fleet([job('pr-live', { report: null, ...facts })]), NOW);
      assert.equal(seatLines({ lane: LANE, worker, meter, now: NOW }).note, 'working on Print preview');
    }
    const other = laneWorker(LANE, fleet([job('pr-live', { unit: 'PR-NEW-2' })]), NOW);
    assert.equal(other.work, 'PR-NEW-2');
    const fallback = laneWorker(LANE, fleet([job('PR-LIVE-1', { scope: { unit: 'not recorded' } })]), NOW);
    assert.equal(fallback.work, 'Print preview');
  });
  it('the waiting unit\'s own job wins, even ended; else the running one of the lane, named with its own work', () => {
    const own = laneWorker(LANE, fleet([job('PR-LIVE-1'), job('PR-HELD-1', { alive: false, seat: 'seat2' })]), NOW);
    assert.deepEqual(own, { seat: 'seat2', session: 'print', running: false, work: 'Paper size' });
    const other = laneWorker(LANE, fleet([job('PR-LIVE-1'), job('ELSE-1', { session: 'desk', seat: 'seat3' })]), NOW);
    assert.deepEqual(other, { seat: 'seat1', session: 'print', running: true, work: 'Print preview' });
    assert.equal(seatLines({ lane: LANE, worker: other, meter, now: NOW }).note, 'working on Print preview');
  });
  it('a job of another lane is never taken, no job list is no worker', () => {
    assert.equal(laneWorker(LANE, fleet([job('ELSE-1', { session: 'desk' })]), NOW), null);
    assert.equal(laneWorker(LANE, { data: null }, NOW), null);
  });
  it('says what is left and when it resets; every missing value is unknown', () => {
    const worker = { seat: 'seat1', session: 'print', running: true, work: 'Print preview' };
    assert.deepEqual(seatLines({ lane: LANE, worker, meter, now: NOW }), { seat: 'Seat 1', note: 'working on Print preview', five: '64% left, resets in 2.0h', seven: 'unknown' });
    assert.deepEqual(seatLines({ lane: LANE, worker: null, meter, now: NOW }), { seat: 'unknown', note: null, five: 'unknown', seven: 'unknown' });
    assert.deepEqual(seatLines({ lane: LANE, worker, meter: { seats: null }, now: NOW }), { seat: 'Seat 1', note: 'working on Print preview', five: 'unknown', seven: 'unknown' });
    assert.equal(seatLines({ lane: { ...LANE, seat: 'seat1' }, worker: null, meter, now: NOW }).note, 'the last seat noted for this lane');
    assert.equal(seatLines({ lane: LANE, worker, meter, live: false, now: NOW }).five, 'past window');
    assert.equal(seatLines({ lane: LANE, worker: null, meter, loading: true, now: NOW }).seat, 'reading…');
  });
  it('a reading from before the reset is unknown, an old one says so, a spent one is 0% left', () => {
    assert.match(leftWords({ used_pct: 90, resets_at: '2026-12-24T11:00:00Z', observed_at: '2026-12-24T10:00:00Z' }, NOW), /^unknown, /);
    assert.match(leftWords({ used_pct: 40, resets_at: '2026-12-24T14:00:00Z', status: 'stale', observed_at: '2026-12-24T09:00:00Z' }, NOW), /^60% left, resets in 2\.0h \(old, read 3h ago\)$/);
    assert.equal(leftWords({ used_pct: 100, resets_at: null }, NOW), '0% left, reset time unknown');
  });
  it('a session with the lane\'s own name is the lane\'s', () => {
    assert.deepEqual(sessionsForLane([{ name: 'print' }, { name: 'printer' }], 'print').map((s) => s.name), ['print']);
  });
});
