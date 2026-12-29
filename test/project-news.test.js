import test from 'node:test';
import assert from 'node:assert/strict';
import { projectNews } from '../src/components/cockpit/what/landingReport.js';

const second = Math.floor((Date.now() - 60_000) / 1000) * 1000;
const iso = offset => new Date(second + offset).toISOString();
const project = 'example';
const first = { lane: 'client', id: 'TEST-1', title: 'Make export available', landedAt: iso(0) };
const index = (units, rest = {}) => ({ project, data: {
  units, projectLanes: ['client', 'app'], projectQueues: true, asOf: iso(650), ...rest,
} });

test('a marker keeps the exact latest-second receipts and still admits a late record at the same instant', () => {
  const later = { ...first, id: 'TEST-2' };
  const a = projectNews(index([first]), project, second - 5000);
  assert.deepEqual(a.rows.map(r => r.id), ['TEST-1']);
  const next = projectNews(index([first, later], { asOf: iso(850) }), project, a.covers, new Set(a.boundary));
  assert.deepEqual(next.rows.map(r => r.id), ['TEST-2']);
  const back = projectNews(index([first, later], { asOf: iso(1200) }), project, next.covers, new Set(next.boundary));
  assert.deepEqual(back.rows, []);
  assert.deepEqual(back.boundary, []);
});

test('sort by time and exclude future and unrelated landings without inventing a unit link', () => {
  const data = index([first, { ...first, lane: 'billing' }, { ...first, lane: 'app', id: 'TEST-3', landedAt: iso(23) },
    { ...first, id: 'TEST-4', landedAt: iso(800) }, { lane: 'client', id: 'TEST-5' }]);
  assert.deepEqual(projectNews(data, project, second - 5000).rows.map(r => [r.id, r.shared]),
    [['TEST-3', false], ['TEST-1', true]]);
  assert.equal(projectNews(data, 'another', second - 5000).loading, true);
  assert.equal(projectNews(data, project, second + 650).updating, true);
  assert.equal(projectNews(data, project, null).rows, null);
  assert.equal(projectNews(data, project, null).latest.id, 'TEST-3');
});

test('an unseen or incomplete source cannot supply a zero or advance the visit', () => {
  const data = index([first]);
  for (const source of [
    { ...data, error: 'unavailable' }, { ...data, stale: true }, index([first], { reading: { stale: true } }),
    index([first], { warnings: ['not read'] }), index([first], { coverage: { client: { error: 'bad' } } }),
    index([first], { coverage: { client: { warnings: ['dropped'] } } }),
    index([first, first]), index([first], { asOf: null }), index([{ ...first, landedAt: 'invalid' }]),
  ]) {
    const report = projectNews(source, project, second - 5000);
    assert.ok(report.why);
    assert.equal(report.rows, null);
    assert.equal(report.covers, null);
  }
  const other = index([first], { projectQueues: false, error: 'different source', coverage: { ops: { error: 'bad' } } });
  assert.equal(projectNews(other, project, second - 5000).rows.length, 1);
  assert.equal(projectNews(index([], { projectQueues: false, projectLanes: [] }), project, null).disconnected, true);
});
