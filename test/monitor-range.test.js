// Time windows count dated events. The current queue state is a separate filter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysEnding, inspectIndex } from '../src/overview/monitor/profile.js';
import { portfolio, scopeGroups } from '../src/overview/monitor/portfolio.js';
import { evidenceRows, targetSeries } from '../src/overview/monitor/projectActivity.js';

const stamp = (day, hour = 0) => new Date(2026, 11, day, hour).toISOString();
const unit = (id, fields) => ({ id, lane: 'build', product: 'Map', state: 'review', ...fields });
const read = inspectIndex({ projectLanes: ['build'], asOf: stamp(31, 17), units: [
  unit('A', { dispatchedAt: stamp(11), milestones: { review: [stamp(16), stamp(18), stamp(18, 12)] },
    state: 'landed', landedAt: stamp(22) }),
  unit('B', { dispatchedAt: stamp(19), state: 'ready', readyAt: stamp(20) }),
  unit('C', { state: 'ready', readyAt: stamp(18, 4) }),
  unit('D', { dispatchedAt: stamp(18, 23), state: 'held' }),
  unit('E', { state: 'landed', landedAt: stamp(31, 1), product: 'Other' }),
] });
const groups = (end, days) => portfolio(read, [], 'sample', null, daysEnding(end, days));
const ids = group => group.rows.map(r => r.unit.id).sort();

test('past end is exclusive, future landings and later ready times cannot enter the interval', () => {
  const [g] = groups('2026-12-18', 7);
  assert.deepEqual(ids(g), ['A', 'C', 'D']);
  assert.equal(g.days.length, 7);
  assert.deepEqual(g.days.at(-1).mix, [1, 2, 0, 0]);
  const record = g.rows.find(r => r.unit.id === 'A');
  assert.equal(record.status, 'landed');
  assert.equal(record.latest, Date.parse(stamp(18, 12)));
  assert.equal(record.events.some(e => e.kind === 'land'), false);
});

test('one-day project charts span the exact hourly buckets, including the last hour', () => {
  const [g] = groups('2026-12-18', 1);
  assert.equal(g.days.length, 24);
  assert.deepEqual(g.days[0].mix, [0, 1, 0, 0]);
  assert.deepEqual(g.days[23].mix, [1, 0, 0, 0]);
  assert.deepEqual(ids(g), ['A', 'C', 'D']);
});

test('product and state filter both the records and chart marks without altering the original groups', () => {
  const all = groups('2026-12-31', 28);
  const [g] = scopeGroups(all, { product: 'Map', status: 'landed' });
  assert.deepEqual(ids(g), ['A']);
  assert.equal(g.days.reduce((n, day) => n + day.mix[3], 0), 1);
  assert.equal(g.days.reduce((n, day) => n + day.mix[1], 0), 3);
  assert.deepEqual(scopeGroups(all, { product: 'Other', status: 'held' }), []);
  assert.deepEqual(ids(all.find(x => x.productId === 'Map')), ['A', 'B', 'C', 'D']);
  assert.equal(scopeGroups(all, {}).flatMap(x => x.rows).length, 5);
});

test('only explicit release targets form a series and a historical landing needs an event in the window', () => {
  const { rows, days } = groups('2026-12-18', 7)[0];
  const group = { rows: rows.map((row, i) => ({ ...row, target: ['2.0.10', '2.0.2', 'v2.1.0-rc.1'][i] })) };
  const separate = { ...rows[0], unit: { ...rows[0].unit, sourceVersion: '2.2.0' } };
  const series = targetSeries([...group.rows, separate]);
  assert.deepEqual(series.map(s => s.label), ['v2.1.0-rc.1', '2.0.x']);
  assert.deepEqual(series[1].versions, ['2.0.10', '2.0.2']);
  assert.deepEqual(evidenceRows(group, { series: '2.0' }).map(row => row.target), ['2.0.10', '2.0.2']);
  assert.equal(evidenceRows(group, { landings: true }).length, 0);
  assert.deepEqual(evidenceRows(group, { status: 'landed' }).map(row => row.unit.id), ['A']);
  assert.deepEqual(evidenceRows(group, { day: days.at(-1).from }, days.at(-1)).map(row => row.unit.id), ['D', 'A']);
});
