/**
 * test/build-lost-work.test.js: an item never reads COMPLETE while work of its build is in no commit
 * (COMP-V2-ACCEPTANCE-FIXES-1; review-astra-repairs-r18.md, M3).
 *
 * The work was done with a Git command, or another build wrote the same file afterwards. The item read COMPLETE and the
 * change was on no branch. The question here is always the same: is the text of the agent on the branch, and if it is not,
 * does the item say so and does the text still exist?
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { integrateSaved } from '../lib/build-work/actions.js';
import { OPTS, assertKept, assertMerged, draftsOf, git, project, put, read, sh } from './helpers/private-build.js';
import { sideBySide } from './helpers/private-pairs.js';

const onBranch = (p, file) => `${git(p.dir, 'show', `HEAD:${file}`)}\n`;
const merges = (p, code) => { const [{ id, phase, updatedAt }] = p.receipts(code); return integrateSaved({ project: p.dir, id, expected: { phase, updatedAt } }); };

// 1. Work that a Git command did

const SIDE = 'old.txt: first\nSIDE\n';
/** Work on a branch of the agent's own, in the folder of the build. */
function side(dir) {
  git(dir, 'checkout', '-qb', 'side');
  put(dir, 'old.txt', SIDE);
  put(dir, 'side.js', 'SIDE\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'side work');
  git(dir, 'checkout', '-q', '-');
}
const COMMANDS = ['git cherry-pick -n side', 'git merge --squash side', 'git merge side', 'git cherry-pick side', 'git checkout side -- old.txt side.js',
  'git restore --source=side old.txt side.js', 'git diff HEAD side | git apply', 'git merge --squash side && git reset -q', 'git cherry-pick side && git reset -q --soft HEAD~1',
  'git cherry-pick side && git reset -q HEAD~1', 'git read-tree -mu side', 'git show side:old.txt > old.txt; git show side:side.js > side.js'];
for (const command of COMMANDS) {
  test(`${command}: what it brought is on the branch when the item is complete`, OPTS, async (t) => {
    const p = project(t);
    const run = await p.completed('FE-1', { make: (dir, tell) => {
      side(dir);
      put(dir, 'sum.js', 'work\n');
      tell('Bash', { command });
      sh(dir, `${command}\ngit branch -qD side`);
    } });
    assertMerged(p, run);
    assert.equal(p.status('FE-1'), 'COMPLETE');
    assert.equal(onBranch(p, 'old.txt'), SIDE);
    assert.equal(onBranch(p, 'side.js'), 'SIDE\n');
    assert.equal(onBranch(p, 'sum.js'), 'work\n');
    assert.deepEqual(draftsOf(p.dir), {});
  });
}

test('a branch of its own that the agent left behind keeps the copy, and the receipt says why', OPTS, async (t) => {
  const p = project(t);
  const run = await p.completed('FE-1', { make: (dir) => { side(dir); put(dir, 'sum.js', 'work\n'); } });
  assert.ok(run.receipt.delivery.commit, 'the work itself is merged');
  assert.equal(onBranch(p, 'sum.js'), 'work\n');
  assert.match(run.receipt.reason, /extra branches/);
  assert.equal(git(run.receipt.cwd, 'show', 'side:side.js'), 'SIDE');
});

test('work that the agent stashed holds the item, no agent runs before it is taken out again, and then it is merged', OPTS, async (t) => {
  const p = project(t);
  const held = await p.build('FE-1', { make: (dir) => { put(dir, 'old.txt', SIDE); sh(dir, 'git stash -q'); put(dir, 'sum.js', 'work\n'); } });
  assert.notEqual(held.status, 'complete');
  assertKept(p, held);
  assert.match(held.why(), /stash/i);
  assert.notEqual(p.status('FE-1'), 'COMPLETE');
  assert.equal(git(held.receipt.cwd, 'show', 'stash@{0}:old.txt'), SIDE.trimEnd());
  const again = await p.build('FE-1', {});
  assert.deepEqual(again.visits, []);
  assert.match(again.why(), /private stash/);
  sh(held.receipt.cwd, 'git stash pop -q');
  const later = await p.completed('FE-1', {});
  assertMerged(p, later);
  assert.equal(onBranch(p, 'old.txt'), SIDE);
  assert.equal(onBranch(p, 'sum.js'), 'work\n');
});

// 2. Work that another build wrote over

const BY = { 'an edit': (dir) => put(dir, 'b.js', 'first\nA PART\n'), 'a command': (dir, tell) => { tell('Bash', { command: 'make' }); sh(dir, 'echo A PART >> b.js'); }, 'a patch file': (dir) => {
  put(dir, 'b.js', 'first\nA PART\n'); sh(dir, 'git diff > ../a.patch && git checkout -q -- b.js && git apply ../a.patch && rm ../a.patch');
} };
for (const [how, change] of Object.entries(BY)) {
  for (const [first, second] of [['FA-1', 'FB-1'], ['FB-1', 'FA-1']]) {
    test(`FA-1 changes b.js by ${how}, FB-1 writes it whole, ${first} ends first: no text is lost and only the merged item is complete`, OPTS, async (t) => {
      const p = project(t, { codes: ['FA-1', 'FB-1'], files: { 'b.js': 'first\n' } });
      const texts = { 'FA-1': 'first\nA PART\n', 'FB-1': 'B whole\n' };
      const { one, two } = await sideBySide(p, first, second, { works: { 'FA-1': change, 'FB-1': (dir) => put(dir, 'b.js', texts['FB-1']) } });
      assertMerged(p, one);
      assertKept(p, two, /b\.js/);
      assert.equal(onBranch(p, 'b.js'), texts[first]);
      const again = await p.build(second, {});
      assert.deepEqual(again.visits, []);
      assert.deepEqual([p.status(first), p.status(second) === 'COMPLETE'], ['COMPLETE', false]);
      assert.equal(`${git(two.receipt.cwd, 'show', `${two.receipt.seal.commit}:b.js`)}\n`, texts[second]);

      // As the reason says: resolve it in the copy, commit there, merge again.
      const both = 'B whole\nA PART\n';
      put(two.receipt.cwd, 'b.js', both);
      git(two.receipt.cwd, 'add', 'b.js');
      git(two.receipt.cwd, 'commit', '-qm', 'both');
      await merges(p, second);
      assert.equal(onBranch(p, 'b.js'), both);
      assert.equal(p.status(second), 'COMPLETE');
      assert.equal(p.receipts(second)[0].phase, 'removed');
    });
  }
}

// 3. A build that waits for a draft of the person

for (const [how, settle] of [['commits another file and then the draft', (dir) => git(dir, 'commit', '-qm', 'mine', '--', 'b.js')], ['stashes the draft', (dir) => git(dir, 'stash', '-q', '--', 'b.js')]]) {
  test(`a build waits for a draft in b.js and the person ${how}: only then is it merged, and whole`, OPTS, async (t) => {
    const lines = '1\n2\n3\n4\n5\n6\n7\n8\n9\n';
    const p = project(t, { files: { 'b.js': lines, 'other.txt': 'first\n' } });
    put(p.dir, 'b.js', lines.replace('9', 'mine'));
    put(p.dir, 'other.txt', 'mine\n');
    const held = await p.build('FE-1', { make: (dir) => { put(dir, 'b.js', lines.replace('1', 'one')); put(dir, 'sum.js', 'work\n'); } });
    assertKept(p, held, /b\.js/);
    git(p.dir, 'commit', '-qm', 'another file of mine', '--', 'other.txt');
    await assert.rejects(merges(p, 'FE-1'), /b\.js/);
    assert.notEqual(p.status('FE-1'), 'COMPLETE');
    assert.equal(read(p.dir, 'sum.js'), 'sum.js: first\n', 'nothing is merged in part');
    settle(p.dir);
    await merges(p, 'FE-1');
    const mine = how.startsWith('commits');
    assert.equal(onBranch(p, 'b.js'), mine ? lines.replace('1', 'one').replace('9', 'mine') : lines.replace('1', 'one'));
    assert.equal(onBranch(p, 'sum.js'), 'work\n');
    assert.equal(onBranch(p, 'other.txt'), 'mine\n');
    if (!mine) assert.equal(`${git(p.dir, 'show', 'stash@{0}:b.js')}\n`, lines.replace('9', 'mine'));
    assert.equal(p.status('FE-1'), 'COMPLETE');
  });
}
