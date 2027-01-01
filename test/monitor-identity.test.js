// Exercise each source of Monitor group identity independently of display order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectIndex, profile, daysEnding } from '../src/overview/monitor/profile.js';
import { briefList, briefOf } from '../src/overview/monitor/brief.js';
import { locateEvidence } from '../src/overview/monitor/productDirectory.js';
import { portfolio } from '../src/overview/monitor/portfolio.js';

const asOf = '2026-12-31T05:00:00Z';
const products = [{ id: 'atlas', name: 'Atlas' }, { id: 'river', name: 'River' }];
const projects = [{ id: 'map', product: 'atlas', name: 'Map' }, { id: 'delta', product: 'river', name: 'Delta' }];
const registry = { products, projects };
const home = { product: 'atlas', project: 'map' };
const feature = { ...home, code: 'F', aliases: ['map:OLD'] };
function groups(changes, directory = registry, features = [feature]) {
  const units = changes.map((change, i) => ({
    id: 'WORK-' + i, lane: 'build', state: 'review', dispatchedAt: asOf, ...change,
  }));
  return portfolio(inspectIndex({ asOf, projectLanes: ['build'], units }), features, 'SmartMemory', directory);
}

test('case variants of a unique registry entry agree for linked and label-only work', () => {
  const labels = { product: 'ATLAS', project: 'mAp' };
  const result = groups([labels, { ...labels, roadmapId: 'OLD' }, home, { roadmapId: 'F' }]);
  assert.deepEqual(result.map(g => [g.productId, g.product, g.project, g.rows.length]), [['atlas', 'Atlas', 'Map', 4]]);
});

test('a feature link cannot silently override either conflicting product or project evidence', () => {
  for (const unit of [{ product: 'River', roadmapId: 'F' }, { project: 'Delta', roadmapId: 'F' },
    { product: 'River', project: 'Map' }, { project: 'Unknown', product: 'Atlas', roadmapId: 'OLD' }]) {
    assert.equal(groups([unit])[0].product, 'Unassigned', JSON.stringify(unit));
  }
});

test('a suggested project cannot be assigned against the project directory', () => {
  const conflict = { products, projects: [{ id: 'studio', product: 'river', name: 'Studio' }] };
  assert.equal(groups([{ id: 'STUDIO-1' }], conflict)[0].product, 'Unassigned');
});

test('a shared name is disambiguated by ID, and labels alone prove no membership', () => {
  const other = { id: 'second', name: 'aTLAS' };
  const directory = { products: [...products, other], projects };
  const result = groups([{ product: 'Atlas' }, { roadmapId: 'F' }, { product: 'second' }], directory);
  assert.deepEqual(result.map(g => g.product).sort(), ['Atlas (atlas)', 'Unassigned', 'aTLAS (second)'].sort());
  assert.equal(result.find(g => g.product === 'Unassigned').rows[0].unit.id, 'WORK-0');
});

test('matching a single alias twice or links to distinct projects cannot establish a single feature', () => {
  const sameHome = { ...home, code: 'NEXT', aliases: ['map:OLD'] };
  assert.equal(groups([{ roadmapId: 'OLD' }], registry, [feature, sameHome])[0].product, 'Unassigned');
  const delta = { product: 'river', project: 'delta', code: 'D' };
  assert.equal(groups([{ features: ['F', 'D'] }], registry, [feature, delta])[0].product, 'Unassigned');
  assert.equal(groups([{ features: ['F', 'MISSING'] }])[0].product, 'Unassigned');
});

test('follow the unique queue key across a group change, never a different lane or a new duplicate', () => {
  const units = [{ id: 'A', product: 'Atlas', project: 'Map' }];
  const [before] = groups(units, {});
  const detail = { group: before.key, key: before.rows[0].key };
  const after = groups(units);
  assert.notEqual(after[0].key, before.key);
  assert.equal(locateEvidence(after, detail).row.key, detail.key);
  assert.equal(locateEvidence(after, detail).group.productId, 'atlas');
  assert.equal(locateEvidence(groups([...units, ...units]), detail).row, undefined);
  assert.equal(locateEvidence(groups([{ id: 'A', lane: 'other' }]), detail).row, undefined);
  assert.equal(locateEvidence([...after, ...after], detail).row, undefined);
  assert.equal(locateEvidence(after, { group: before.key, day: before.days[0].from }).day, undefined);
});

test('work, record lists and dated landings use the same confirmed name and exact feature codes', () => {
  const when = daysEnding('2026-12-31', 7);
  const item = { ...feature, id: 'map:F', title: 'Walking routes' };
  const list = groups([
    { roadmapId: 'OLD', state: 'landed', landedAt: asOf }, { roadmapId: 'F', state: 'landed', landedAt: asOf },
    { roadmapId: 'OTHER', state: 'landed', landedAt: asOf },
  ], registry, [item]);
  const brief = briefOf(list, when, Date.parse(asOf));
  const ids = rows => rows.map(row => row.unit.id).sort();
  for (const find of ['WALKING roUtes', 'map:Old', 'feature:old', 'feature:F', 'feature:map:F']) {
    const found = profile(list.flatMap(g => g.rows), when, { find });
    assert.deepEqual(ids(found.records), ['WORK-0', 'WORK-1'], find);
    const { list: landed } = briefList(brief, { find, date: brief.dates.find(day => day.entries.length).id });
    assert.deepEqual(ids(landed.map(({ row }) => row)), ids(found.records), find);
  }
});

test('conflicts and duplicate short codes never borrow titles, while a recorded code remains searchable', () => {
  const f = { ...feature, id: 'map:F', title: 'Walking routes' };
  const g = { ...feature, project: 'delta', product: 'river', id: 'delta:F', title: 'River crossings' };
  const rows = groups([{ roadmapId: 'F' }, { roadmapId: 'map:F', product: 'River' }, { roadmapId: 'delta:F' }],
    registry, [f, g]).flatMap(group => group.rows);
  const matches = find => profile(rows, daysEnding('2026-12-31', 7), { find }).records.map(r => r.unit.id).sort();
  assert.deepEqual(matches('walking'), []);
  assert.deepEqual(matches('river crossings'), ['WORK-2']);
  assert.deepEqual(matches('feature:map:F'), ['WORK-1']);
  assert.deepEqual(matches('feature:F'), ['WORK-0', 'WORK-2']);
  assert.deepEqual(matches('feature:del'), []);
});

test('ready matches are visible in a search without becoming dispatches or landings', () => {
  const readyAt = asOf;
  const when = daysEnding('2026-12-31', 7);
  const f = { ...feature, title: 'Walking routes' };
  const [g] = groups([
    { roadmapId: 'F', state: 'ready', dispatchedAt: null, readyAt },
    { roadmapId: 'F', state: 'ready', dispatchedAt: asOf, readyAt },
  ], registry, [f]);
  const matches = extra => profile(g.rows, when, { find: 'Walking routes', ...extra });
  const found = matches();
  assert.equal(found.records.length, 2);
  assert.equal(found.readyOnly, 1);
  assert.equal(found.records.find(r => r.unit.id === 'WORK-0').latest, Date.parse(asOf));
  assert.deepEqual(found.totals, { all: 1, dispatch: 1, review: 0, fix: 0, land: 0 });
  assert.equal(found.events.length, 1);
  assert.equal(matches({ lane: 'review' }).records.length, 0);
  assert.equal(matches({ kind: 'dispatch' }).records.length, 1);
  assert.equal(matches({ kind: 'land' }).records.length, 0);
  assert.equal(matches({ from: when[0].from, until: Date.parse(asOf) }).records.length, 0);
  assert.equal(matches({ find: '', status: 'ready' }).records.length, 2);
  assert.equal(matches({ find: '' }).records.length, 1);
});
