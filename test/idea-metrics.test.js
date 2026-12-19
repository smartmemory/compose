import test from 'node:test';
import assert from 'node:assert/strict';
import { ideaMetrics, matrixRows, scored } from '../src/components/vision/ideaMetrics.js';

test('the current status accounts for each idea once, with full source and group identity', () => {
  const source = 'A shared source name with the same leading text';
  const board = [
    { id: 'IDEA-1', status: 'NEW (imported)', cluster: 'UI', clusterHandle: 'CLUS-1', source: source + ' A' },
    { id: 'IDEA-2', status: 'PROMOTED (→ UI-1)', cluster: 'UI', clusterHandle: 'CLUS-2', source: source + ' B' },
    { id: 'IDEA-3', status: 'PARKED', source: 'constructor' },
    { id: 'IDEA-4', status: 'PROMOTED', promotedTo: 'UI-3', effort: 'M', impact: 'high' },
    { id: 'IDEA-5', status: 'RE-AIMED', effort: 'L' },
    { id: 'IDEA-6', status: 'DEFERRED', impact: 'high' },
  ];
  const killed = [{ id: 'IDEA-7', status: 'PROMOTED', source: source + ' A' }];
  const result = ideaMetrics(board, killed);
  assert.equal(result.total, 7);
  assert.deepEqual(result.counts, {
    New: 1, Promoted: 2, Discussing: 0, Deferred: 1, Parked: 1, 'On hold': 0, Other: 1, Killed: 1,
  });
  assert.equal(result.withoutLink, 1);
  assert.equal(result.sources.find(s => s.name === source + ' A').total, 2);
  assert.equal(result.sources.find(s => s.name === source + ' B').total, 1);
  assert.equal(result.sources.find(s => s.name === 'constructor').total, 1);
  assert.equal(result.groups.find(g => g.key === 'CLUS-2').promoted, 1);
  assert.equal(new Set(result.groups.map(g => g.name)).size, 3);
  assert.deepEqual(matrixRows(board, 'CLUS-1'), [board[0]]);
  assert.deepEqual(matrixRows(board, '-').filter(scored), [board[3]]);
  assert.deepEqual(matrixRows(board, '').filter(scored), [board[3]]);
  assert.equal(ideaMetrics([]).total, 0);
});
