/**
 * test/build-wave-by-hand-checkpoint.test.js: a person edits the same lines as a running wave, with a checkpoint after every wave. Their
 * draft stays, the build waits with its work in its copy and is not called complete, also when the draft is committed
 * (COMP-V2-ACCEPTANCE-FIXES-1).
 */
import { test } from 'node:test';
import { SAME_LINE, assertConflictOnceCommitted, assertWaitsForTheDraft, waveByHand } from './helpers/wave-by-hand.js';

for (const [name, at] of [
  ['while the first round works', ['IMPLEMENT', 0]],
  ['between two rounds', ['REVIEW', 0]],
  ['while a repair round works', ['IMPLEMENT', 1]],
]) {
  test(`the same line is edited by hand ${name}`, { timeout: 280_000 }, async (t) => {
    const run = await waveByHand(t, { checkpoint: true, at, line: SAME_LINE });
    assertWaitsForTheDraft(run);
    await assertConflictOnceCommitted(run);
  });
}
