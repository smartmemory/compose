import test from 'node:test';
import assert from 'node:assert/strict';
import { filterRecords, recordPage, recordTree } from '../src/components/roadmap/reader/records.js';

test('page by identity across nesting, filters, duplicate codes and a missing ancestor', () => {
  const task = { id: 'lib:C', itemLevel: 'task', itemParent: 'lib:P', parent: '3', status: 'PLANNED', aliases: ['old'] };
  const other = { ...task, id: 'app:C', itemParent: 'app:P', status: 'COMPLETE', bug: true };
  const rows = [
    task, ...Array.from({ length: 39 }, (_, i) => ({ id: 'app:' + i })), { id: 'lib:P' }, other,
  ];
  const all = recordTree(rows, new Set());
  assert.equal(all.length, rows.length);
  assert.equal(all[39].row.id, 'lib:P');
  assert.equal(all[40].depth, 1);
  assert.equal(recordPage(all, { item: task.id, page: '0' }), 1);
  assert.equal(recordPage(all, { item: 'lib:P', page: '100' }), 0);
  assert.deepEqual(recordTree(rows, new Set(['lib:P'])).slice(-1).map((n) => n.row.id), ['app:C']);
  const hits = filterRecords(rows, { group: '3', status: 'PLANNED', q: 'Old', recordType: 'task' });
  assert.deepEqual(hits, [task]);
  assert.equal(recordTree(hits, new Set(['lib:P']))[0].row.id, task.id);
  assert.deepEqual(filterRecords(rows, { recordType: 'bug' }), [other]);
  assert.deepEqual(filterRecords(rows, { recordType: 'unknown' }), []);
});

test('malformed parent loops never hide records or invent prerequisites', () => {
  const rows = [{ id: 'a', itemParent: 'b' }, { id: 'b', itemParent: 'a' }, { id: 'c', itemParent: 'a' }];
  const tree = recordTree(rows, new Set(['a', 'b']));
  assert.deepEqual(tree.map((n) => n.row.id), ['a', 'b', 'c']);
  assert.ok(tree.every((n) => n.count === 0 && !n.row.depends_on));
});
