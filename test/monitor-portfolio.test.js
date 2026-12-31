import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unitMilestones } from '../lib/unit-milestones.js';
import { inspectIndex } from '../src/overview/monitor/profile.js';
import { portfolio } from '../src/overview/monitor/portfolio.js';
import { monitorLocation, withMonitor } from '../lib/monitor-location.js';

const asOf = new Date(2026, 11, 31, 15).toISOString();
const row = (id, extra) => ({ id, lane: '2.0', state: 'review', dispatchedAt: asOf, ...extra });
function groups(units, features = [], workspace = 'SmartMemory') {
  const read = inspectIndex({ units, asOf, projectLanes: ['2.0'] });
  return portfolio(read, features, workspace);
}

test('scope before grouping, no lane-derived release or owner, no silent exclusions', () => {
  const g = groups([row('COMP-V21-1'), row('STUDIO-1'), row('OTHER'), row('CORE-1', { lane: 'external' })]);
  assert.equal(g.length, 3);
  assert.equal(g[0].product, 'Compose');
  assert.equal(g[0].suggested, true);
  assert.equal(g[0].rows[0].target, undefined);
  assert.equal(g[2].product, 'Unassigned');
  assert.equal(groups([row('COMP-V21-1')], [], 'Unrelated')[0].product, 'Unassigned');
});

test('one record, multiple milestones, explicit link wins, ambiguity stays visible', () => {
  const features = [{ product: 'Atlas', project: 'UI', code: 'F' }];
  const u = row('STUDIO-1', { features: ['F'], milestones: { review: [asOf, asOf] } });
  const [g] = groups([u], features);
  assert.equal(g.product, 'Atlas');
  assert.equal(g.rows.length, 1);
  assert.deepEqual(g.days.at(-1).mix, [1, 2, 0, 0]);
  assert.equal(groups([u], [...features, { product: 'Other', project: 'App', code: 'F' }])[0].product, 'Unassigned');
});

test('only display fields cross the projection and legacy links retain their meaning', () => {
  assert.deepEqual(unitMilestones({ author_model: 'opus', target_release: '2.1', project: '/tmp/private', source_version: 'bad' }, {}),
    { authorModel: 'opus', targetRelease: '2.1' });
  const selection = { layout: 'landscape', product: 'Atlas', status: 'review' };
  const url = withMonitor('', 'a', selection);
  assert.deepEqual(monitorLocation(url, 'a'), selection);
  assert.ok(monitorLocation(url, 'b').invalid);
  assert.ok(monitorLocation(url.replace('landscape', 'unknown'), 'a').invalid);
});

test('ready without dispatch, expired events and repeated IDs keep correct totals', () => {
  const old = new Date(2026, 11, 24, 20).toISOString();
  const [g] = groups([row('CORE-1', { dispatchedAt: old }), row('CORE-2', {
    dispatchedAt: null, readyAt: asOf, state: 'ready', targetRelease: '2.2',
  }), row('CORE-3'), row('CORE-3')]);
  assert.equal(g.rows.length, 3);
  assert.equal(g.rows.filter(r => r.duplicate).length, 2);
  assert.equal(g.rows.find(r => r.status === 'ready').target, '2.2');
  assert.deepEqual(g.days.at(-1).mix, [2, 0, 0, 0]);
});

test('registry names and qualified aliases keep the same product and project without merging ambiguous names', () => {
  const registry = { products: [{ id: 'atlas', name: 'Atlas' }], projects: [{ id: 'map', name: 'Map', product: 'atlas' }] };
  const feature = { product: 'atlas', project: 'map', code: 'F', aliases: ['map:OLD'] };
  const labels = { product: 'Atlas', project: 'Map' };
  const read = inspectIndex({ asOf, projectLanes: ['2.0'], units: [
    row('A', { ...labels, roadmapId: 'F' }), row('B', { roadmapId: 'OLD' }),
    row('C', labels), row('D', { roadmapId: 'map:OLD' }),
  ] });
  const result = portfolio(read, [feature], 'example', registry);
  assert.equal(result.length, 1);
  assert.equal(result[0].product, 'Atlas');
  assert.equal(result[0].project, 'Map');
  assert.equal(result[0].rows.length, 4);
  registry.products.push({ id: 'second', name: 'Atlas' });
  const ambiguous = portfolio(read, [feature], 'example', registry);
  assert.equal(ambiguous.find(g => g.product === 'Unassigned').rows.some(r => r.unit.id === 'C'), true);
  const clash = portfolio(read, [feature, { product: 'second', project: 'app', code: 'OLD' }], 'example', registry);
  assert.equal(clash.find(g => g.product === 'Unassigned').rows.some(r => r.unit.id === 'B'), true);
});
