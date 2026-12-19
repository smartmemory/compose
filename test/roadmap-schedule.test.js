import test from 'node:test';
import assert from 'node:assert/strict';
import { ordering } from '../src/components/roadmap/reader/schedule.js';
import { catalog } from '../src/components/roadmap/reader/model.js';

test('planning includes outside prerequisites and separates disputed, waiting and cyclic branches from available layers', () => {
  const item = (id, depends_on = [], extra = {}) => ({
    id,
    depends_on,
    status: 'PLANNED',
    project: 'client',
    ...extra,
  });
  const index = catalog([
    item('api', [], { project: 'engine' }),
    item('approve', ['api']),
    item('release', ['api', 'approve']),
    item('hold', [], { status: 'BLOCKED' }),
    item('wait', ['hold']),
    item('legacy', ['unknown']),
    item('retired', [], { status: 'KILLED' }),
    item('redo', ['retired']),
    item('loop', ['other']),
    item('other', ['loop']),
    item('done', [], { status: 'COMPLETE' }),
    item('low', ['done'], { priority: 'P3' }),
    item('high', [], { priority: 'P1' }),
    item('review', [], { review: [{}] }),
    item('pending', ['review']),
  ]);
  const result = ordering(index, 'client');
  const ids = (rows) => rows.map((r) => r.id);
  assert.deepEqual(
    result.layers.map(([level, rows]) => [level, ids(rows)]),
    [
      [1, ['high', 'low']],
      [2, ['approve']],
      [3, ['release']],
    ],
  );
  assert.deepEqual(ids(result.check), ['legacy', 'redo', 'loop', 'other', 'review', 'pending']);
  assert.deepEqual(ids(result.blocked), ['hold', 'wait']);
  assert.equal(result.total, 12);
});
