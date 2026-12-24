/** COMP-ROOM-PROJECT 007: the queue's unit, time and recommendation reach the Decisions reading; what is not recorded stays out. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readOpenQueuePanel, panelOf, readOwnerGates } from '../lib/owner-gates.js';
import { recommendedOf } from '../lib/ask-options.js';
import { attachAsks } from '../lib/efforts.js';

const TS = 1798075100;
const PAPER = { id: 'ASK-PAPER', ts: TS, status: 'open', text: 'Which paper size first?', by: 'print', unit: 'PR-HELD-1', options: ['A4', 'Letter'], default: 'A4' };
const BARE = { id: 'ASK-BARE', ts: TS + 5, status: 'open', text: 'Which margin?', by: 'print', options: ['Narrow', 'Wide'] };

test('both queue panels carry when it was asked, and the unit only when recorded', () => {
  const dir = mkdtempSync(join(tmpdir(), 'q-holds-'));
  try {
    const file = join(dir, 'q.jsonl');
    writeFileSync(file, [PAPER, BARE].map((r) => JSON.stringify(r)).join('\n') + '\n');
    for (const panel of [readOpenQueuePanel({ file }), panelOf(readOwnerGates({ file }))]) {
      const [a, b] = ['ASK-PAPER', 'ASK-BARE'].map((id) => panel.value.find((r) => r.id === id));
      assert.equal(a.asked_at, new Date(TS * 1000).toISOString());
      assert.equal(a.unit, 'PR-HELD-1');
      assert.equal(a.default, 'A4');
      assert.ok(!('unit' in b) && !('default' in b));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the recorded unit ties the question to its work, also when the text never names it', () => {
  const effort = { id: 'E1', name: 'Print layout', area: null, pieces: [{ today: { unit: 'PR-HELD-1' } }] };
  const { waiting, edges } = attachAsks([{ id: 'ASK-PAPER', title: PAPER.text, text: PAPER.text, unit: 'PR-HELD-1', recommended: 'A4', options: [], src: 'owner-queue', at: '2026-12-24T01:00:00.000Z' }, { id: 'R1', title: 'Other?', text: 'Other?', options: [], src: 'records', at: null }], [effort]);
  assert.equal(edges.length, 1);
  assert.deepEqual([waiting[0].unit, waiting[0].asked_at, waiting[0].recommended, waiting[0].holds], ['PR-HELD-1', '2026-12-24T01:00:00.000Z', 'A4', 'Print layout']);
  for (const k of ['unit', 'asked_at', 'recommended', 'holds']) assert.ok(!(k in waiting[1]), k);
});

test('a recommendation is the default, or the one choice the asker marked as recommended, never a guess', () => {
  const opts = (...l) => l.map((label, i) => ({ value: String.fromCharCode(97 + i), label }));
  assert.equal(recommendedOf(opts('Yes', 'No'), 'b'), 'No');
  assert.equal(recommendedOf(opts('wait (recommended)', 'move it'), null), 'wait');
  assert.equal(recommendedOf(opts('x (recommended)', 'y (Recommended)'), null), null);
  assert.equal(recommendedOf(opts('Yes', 'No'), null), null);
  assert.equal(recommendedOf([], 'after lunch'), 'after lunch');
});
