/**
 * test/build-wave-collision.test.js: two steps of one wave change the same line. Nothing of either is lost and the build does
 * not call itself complete (COMP-V2-ACCEPTANCE-FIXES-1).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LINES, assertStoppedAtConflict, keptWork, patchFits, waveByHand } from './helpers/wave-by-hand.js';

test('two steps of one wave change the same line: the work of both is kept in the copy of the build', { timeout: 280_000 }, async (t) => {
  const run = await waveByHand(t, { checkpoint: false, both: true });
  assertStoppedAtConflict(run);
  assert.match(run.notes, /Parallel steps \(A and B\) changed the same lines of b\.txt/);
  assert.equal(run.text().join('\n'), LINES, 'the project is as before the wave');
  assert.equal(existsSync(join(run.f.cwd, 'a.txt')), false);
  const kept = keptWork(run);
  assert.equal(Object.keys(kept).length, 2);
  for (const [name, text] of Object.entries(kept)) {
    assert.match(text, new RegExp(`^\\+${name[0]}:\\d$`, 'm'));
    patchFits(run, name);
  }
});

test('the work cannot be written beside the files of the copy: it stays in the record of the run', { timeout: 280_000 }, async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const run = await waveByHand(t, { checkpoint: false, both: true, works: (copy) => {
    mkdirSync(join(copy, '.compose/data'), { recursive: true });
    writeFileSync(join(copy, '.compose/data/unmerged'), 'a file where the folder should be');
  } });
  assertStoppedAtConflict(run);
  const open = run.f.journal().issuances.filter((entry) => typeof entry.diff === 'string');
  assert.deepEqual([...new Set(open.map((entry) => entry.diff.match(/^\+([AB]):/m)[1]))].sort(), ['A', 'B']);
  assert.ok(warn.mock.calls.some((call) => /WARNING: the work of A is not in the project and could not be written beside it/.test(call.arguments[0])));
});
