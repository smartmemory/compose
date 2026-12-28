import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLookData, itemsFor } from '../src/components/cockpit/ops/lookData.js';
import { skyBins, skyHours } from '../src/components/cockpit/ops/looks/lookParts.js';

test('Skyline hours respect the time of observation, local midnight and the chart membership', () => {
  const at = '2026-12-20T00:31:00Z';
  const unit = (id, state, dispatchedAt) => ({ id, state, lane: 'test', dispatchedAt });
  const data = buildLookData({ asOf: at, units: [
    unit('TEST-1', 'review', '2026-12-19T16:00:00Z'),
    unit('TEST-2', 'review', '2026-12-20T00:21:00Z'),
    unit('TEST-3', 'queued', '2026-12-20T00:30:00Z'),
    unit('TEST-4', 'held', '2026-12-20T00:10:00Z'),
    unit('TEST-5', 'review', '2026-12-19T15:59:00Z'),
  ] }, { now: Date.parse('2026-12-20T02:00:00Z'), offsetMin: 480 });
  const startDate = '2026-12-20';
  const bins = skyBins(itemsFor(data, startDate), { startDate, hours: 24, offsetMin: 480 });
  const hours = skyHours(bins, startDate, data);
  assert.deepEqual(hours[0].items.map(i => i.id), ['TEST-1']);
  assert.equal(hours[0].date, startDate);
  assert.equal(hours[0].status, 'closed');
  assert.equal(hours[8].status, 'partial');
  assert.equal(hours[8].through, '08:31');
  assert.deepEqual(hours[8].items.map(i => i.id), ['TEST-2', 'TEST-3']);
  assert.equal(hours[9].status, 'unobserved');
  assert.equal(hours[23].end, '24:00');
  assert.equal(skyHours(bins, startDate, { ...data, asOf: null })[2].status, 'unknown');
  const week = skyBins(itemsFor(data, 'week'), { startDate: data.days[0].date, hours: 168, offsetMin: 480 });
  const all = skyHours(week, data.days[0].date, data);
  assert.deepEqual(all.slice(-24), hours);
  assert.deepEqual(all[143].items.map(i => i.id), ['TEST-5']);
});
