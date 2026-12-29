/** Monitor counts and drill-downs use the same physical queue rows. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildUnitIndex } from '../lib/unit-index.js';
import { daysEnding, inspectIndex, profile, recentChanges } from '../src/overview/monitor/profile.js';
import { monitorLocation, withMonitor } from '../lib/monitor-location.js';

const local = (day, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const asOf = local(29, 12);
const window14 = daysEnding('2026-12-29', 14);
const unit = {
  lane: 'build', id: 'ONE', roadmapId: 'F-1', title: 'First', state: 'review', repo: 'alpha',
  dispatchedAt: local(27, 23, 59), milestones: { review: [local(28, 0), local(28, 3)], fix: [local(28, 12)] },
};
const second = { lane: 'check', id: 'ONE', features: ['F-2'], landedAt: local(29), state: 'landed' };
const input = { units: [unit, second, { lane: 'elsewhere', id: 'ONE', landedAt: local(28) }],
  asOf, projectLanes: ['build', 'check'], coverage: {}, projectQueues: true };
const rows = () => inspectIndex(input).records;

test('unit index projects only the dated milestones and repository name, never raw queue payloads', async t => {
  const queuesDir = mkdtempSync(join(tmpdir(), 'test-monitor-index-'));
  t.after(() => rmSync(queuesDir, { recursive: true, force: true }));
  const data = { units: {
    ONE: { repo: 'alpha', dispatched_at: local(27), review_done_at: local(28, 3),
      reviews: [{ at: local(28), notes: 'private' }, { at: local(28, 3) }, { at: 'unreadable' }],
      fixes: [local(28, 12), { at: local(28, 13) }], fix_runs: [{ done_at: local(28, 14) }] },
    TWO: { review_done_at: local(28, 8), fix_runs: [{ dispatched_at: local(28, 9) }, { done_at: local(28, 10) }], repo: '/private/folder' },
  } };
  writeFileSync(join(queuesDir, 'build-units.json'), JSON.stringify(data));
  const { units } = await buildUnitIndex({ queuesDir, withMilestones: true, now: Date.parse(asOf) });
  assert.deepEqual(units[0].milestones, { review: [local(28), local(28, 3)], fix: [local(28, 12), local(28, 13)] });
  assert.deepEqual(units[1].milestones, { review: [local(28, 8)], fix: [local(28, 9), local(28, 10)] });
  assert.equal(units[0].repo, 'alpha');
  assert.doesNotMatch(JSON.stringify(units), /private|fix_runs|notes/);
  assert.equal('events' in units[0], false);
  assert.equal('milestones' in (await buildUnitIndex({ queuesDir })).units[0], false);
});

test('one interval at midnight has exact counts and identical lane and record membership', () => {
  const read = inspectIndex(input);
  assert.equal(read.records.length, 2);
  assert.equal(read.partial, false);
  const full = profile(read.records, window14, {});
  assert.deepEqual(full.totals, { all: 2, dispatch: 1, review: 1, fix: 1, land: 1 });
  assert.deepEqual(full.mix, [1, 2, 1, 1]);
  assert.equal(full.events.length, 5);
  assert.equal(full.buckets.length, 14);
  assert.equal(full.buckets.at(-2).events.length, 3);
  assert.equal(full.lanes.flatMap(l => l.buckets.flatMap(b => b.events)).length, 5);
  const { from, until } = full.buckets.at(-2);
  const detail = profile(read.records, window14, { from, until });
  assert.deepEqual(detail.mix, [0, 2, 1, 0]);
  assert.deepEqual(detail.records.map(r => r.unit.lane), ['build']);
  assert.ok(detail.events.every(event => event.at >= from && event.at < until));
  assert.equal(detail.records[0].events.length, 3);
  assert.equal(detail.records[0].latest, Date.parse(local(28, 12)));
});

test('lane, record and stage filters stay literal, narrow the list and exclude undated events', () => {
  const list = rows();
  for (const q of [{ find: 'feature:f-1' }, { repo: 'alpha' }, { lane: 'build' }, { kind: 'fix' }, { find: 'first' }]) {
    const result = profile(list, window14, q);
    assert.deepEqual(result.records.map(r => r.unit.lane), ['build']);
    assert.equal(result.events.length, q.kind ? 1 : 4);
  }
  assert.equal(profile(list, window14, { find: 'feature:F' }).records.length, 0);
  assert.equal(profile(list, window14, { lane: 'missing' }).events.length, 0);
  assert.equal(profile(list, window14, { kind: 'review' }).records[0].events.length, 2);
  assert.equal(profile(list, daysEnding('2026-12-28', 1), {}).buckets.length, 24);
});

test('a visit uses the scoped, complete read, never an unverified zero or a future stamp', () => {
  const read = inspectIndex(input);
  assert.equal(recentChanges(read, Date.parse(local(28))), 2);
  assert.equal(recentChanges(read, null), null);
  assert.equal(inspectIndex({ ...input, projectLanes: undefined }).available, false);
  const partial = inspectIndex({ ...input, coverage: { check: { error: 'missing' } } });
  assert.equal(partial.partial, true);
  assert.equal(recentChanges(partial, Date.parse(local(28))), null);
  assert.equal(inspectIndex({ ...input, coverage: { elsewhere: { error: 'not here' } } }).partial, false);
  assert.equal(inspectIndex({ ...input, units: [{ ...second, landedAt: local(30) }] }).records[0].events.length, 0);
});

test('links retain an exact range and project without leaking to another workspace or inventing a selection', () => {
  const { from, until } = window14.at(-1);
  const saved = { lane: 'check', from, until, chart: 'calendar', end: '2026-12-29', days: 14, find: 'feature:F-2', kind: 'land' };
  const url = withMonitor('?view=first&keep=1', 'mine', saved);
  assert.deepEqual(monitorLocation(url, 'mine'), saved);
  assert.equal(monitorLocation(url, 'other').invalid, true);
  assert.equal(monitorLocation(url.replace(String(until), String(from)), 'mine').invalid, true);
  const clear = withMonitor(url, 'mine', {});
  assert.equal(clear, '?view=first&keep=1');
  assert.deepEqual(monitorLocation(clear, 'mine'), {});
});

test('saved record identity survives an unrelated insertion and refuses to substitute a duplicate', () => {
  const [before] = rows();
  const changed = inspectIndex({ ...input, units: [{ ...unit, id: 'NEW' }, unit, second] });
  assert.equal(changed.records[1].key, before.key);
  const repeated = inspectIndex({ ...input, units: [unit, unit] });
  assert.equal(repeated.partial, true);
  assert.equal(repeated.records.some(r => r.key === before.key), false);
  assert.notEqual(repeated.records[0].key, repeated.records[1].key);
});

test('unscoped or stale project data cannot move the visit mark or supply a zero result', () => {
  const after = Date.parse(local(28));
  const complete = inspectIndex(input);
  assert.equal(recentChanges({ ...complete, stale: true }, after), null);
  assert.equal(recentChanges(inspectIndex({ ...input, units: [], projectQueues: false, projectLanes: [] }), after), null);
  assert.equal(inspectIndex({ ...input, units: [unit], error: 'unavailable' }).partial, true);
});

test('spring and fall local days partition events without losing or duplicating the repeated hour', () => {
  const prior = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    const short = daysEnding('2026-03-08', 1);
    const long = daysEnding('2026-11-01', 1);
    assert.equal(short.length, 23);
    assert.equal(long.length, 25);
    assert.equal(long[1].label, long[2].label);
    assert.notEqual(long[1].title, long[2].title);
    const read = inspectIndex({ ...input, units: [{ ...unit,
      milestones: { review: ['2026-11-01T01:00:00-04:00', '2026-11-01T01:00:00-05:00'] } }] });
    const p = profile(read.records, long, {});
    assert.equal(p.events.length, 2);
    assert.equal(p.records.length, 1);
    assert.deepEqual(p.buckets.slice(1, 3).map(b => b.events.length), [1, 1]);
  } finally {
    if (prior == null) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});

test('a report arriving between two reads recalculates a pinned interval without moving its bounds', () => {
  const b = window14.at(-2);
  const selection = { from: b.from, until: b.until, lane: 'build', kind: 'land' };
  assert.deepEqual(profile(rows(), window14, selection).records, []);
  const backfill = inspectIndex({ ...input, units: [{ ...unit, landedAt: local(28, 23, 59) }, second] });
  const out = profile(backfill.records, window14, selection);
  assert.equal(out.records.length, 1);
  assert.equal(out.mix[3], 1);
  assert.equal(out.records[0].key, rows()[0].key);
  assert.equal(out.events.every(e => e.at < b.until), true);
});
