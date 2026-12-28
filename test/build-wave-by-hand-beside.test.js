/**
 * test/build-wave-by-hand-beside.test.js: a person edits other lines of a file a running wave works on. As long as that is a
 * draft the merge waits; once it is committed both changes are in the project (COMP-V2-ACCEPTANCE-FIXES-1).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { FAR_LINE, SAME_LINE, assertWaitsForTheDraft, waveByHand } from './helpers/wave-by-hand.js';
import { git, read } from './helpers/private-build.js';

for (const [name, checkpoint, at] of [
  ['while the first round works, without checkpoints', false, ['IMPLEMENT', 0]],
  ['between two rounds, without checkpoints', false, ['REVIEW', 0]],
  ['while the first round works, with checkpoints', true, ['IMPLEMENT', 0]],
]) {
  test(`other lines of the file are edited by hand ${name}`, { timeout: 280_000 }, async (t) => {
    const run = await waveByHand(t, { checkpoint, at, line: FAR_LINE });
    assertWaitsForTheDraft(run);
    const { cwd } = run.f;
    const receipt = await run.commitAndMerge();
    assert.equal(receipt.phase, 'removed', receipt.reason);
    assert.equal(existsSync(receipt.root), false);
    assert.equal(run.text()[FAR_LINE], 'MINE');
    assert.equal(run.text()[SAME_LINE], 'B:1');
    assert.equal(git(cwd, 'show', 'HEAD:b.txt'), read(cwd, 'b.txt').replace(/\n$/, ''));
    assert.equal(read(cwd, 'a.txt'), 'A:0\n');
    assert.equal(read(cwd, 'mine.txt'), 'my new file\n');
  });
}
