/**
 * test/build-independent-pairs.test.js: two builds that have nothing to do with each other
 * (COMP-V2-ACCEPTANCE-FIXES-1; review-astra-repairs-r18.md, M2).
 *
 * One runs its tests while the other generates, formats, removes or commits a file. The first was then held for a file it
 * never touched. Each case is judged by what a person sees: both items are complete, each commit has its own files.
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OPTS, assertKept, assertMerged, draftsOf, git, isRecord, project, put, sh } from './helpers/private-build.js';
import { sideBySide } from './helpers/private-pairs.js';

const FILES = { 'a.js': 'a first\n', 'b.js': 'b first\n', 'gen.sh': 'echo generated > c.js\n', 'format.sh': 'echo formatted >> b.js\n' };
const own = (p, code) => p.commitOf(code).filter((file) => !isRecord(file));
const setup = (t) => project(t, { codes: ['FA-1', 'FB-1'], files: FILES });
const worksOnA = (dir) => { put(dir, 'a.js', 'A work\n'); assert.match(sh(dir, 'pytest'), /3 passed/); };
const bash = (command) => (dir, tell) => { tell('Bash', { command }); sh(dir, command); };

// What FB-1 does, and the files that are then in its commit.
const ORDINARY = {
  'edits a file': [(dir) => put(dir, 'b.js', 'B\n'), ['b.js']],
  'generates a file with a command': [bash('sh gen.sh'), ['c.js']],
  'changes a file with sed': [bash("sed 's/first/B/' b.js > t && mv t b.js"), ['b.js']],
  'edits a file and formats it': [(dir, tell) => { put(dir, 'b.js', 'B\n'); bash('sh format.sh')(dir, tell); }, ['b.js']],
  'saves a file three times': [(dir) => { for (const n of [1, 2, 3]) put(dir, 'b.js', `B${n}\n`); }, ['b.js']],
  'removes a file and makes it again': [bash('rm b.js; echo 1 > keep.js; cp keep.js b.js'), ['b.js', 'keep.js']],
  'removes a file': [bash('rm b.js'), ['b.js']],
};
for (const [what, [work, files]] of Object.entries(ORDINARY)) {
  for (const [first, second] of [['FA-1', 'FB-1'], ['FB-1', 'FA-1']]) {
    test(`FA-1 runs its tests while FB-1 ${what}, and ${first} ends first: both are complete`, OPTS, async (t) => {
      const p = setup(t);
      const { one, two } = await sideBySide(p, first, second, { works: { 'FA-1': worksOnA, 'FB-1': work } });
      for (const run of [one, two]) {
        assert.equal(run.status, 'complete', run.why());
        assert.ok(!run.result.completionHeld, run.why());
        assertMerged(p, run);
      }
      assert.deepEqual([p.status('FA-1'), p.status('FB-1')], ['COMPLETE', 'COMPLETE']);
      assert.deepEqual(own(p, 'FA-1'), ['a.js']);
      assert.deepEqual(own(p, 'FB-1'), files);
      assert.deepEqual(draftsOf(p.dir), {});
    });
  }
}

test('both generate the same file with the same bytes: both are complete, and the file is there once', OPTS, async (t) => {
  const p = setup(t);
  const work = (file) => (dir, tell) => { put(dir, file, 'work\n'); bash('sh gen.sh')(dir, tell); };
  const { one, two } = await sideBySide(p, 'FA-1', 'FB-1', { works: { 'FA-1': work('a.js'), 'FB-1': work('b.js') } });
  for (const run of [one, two]) { assert.equal(run.status, 'complete', run.why()); assertMerged(p, run); }
  assert.deepEqual(own(p, 'FA-1'), ['a.js', 'c.js']);
  assert.equal(git(p.dir, 'show', 'HEAD:b.js'), 'work');
  assert.equal(git(p.dir, 'show', 'HEAD:c.js'), 'generated');
  assert.deepEqual([p.status('FA-1'), p.status('FB-1')], ['COMPLETE', 'COMPLETE']);
});

test('both generate the same file with other bytes: the second is held and names it, a new start runs no agent', OPTS, async (t) => {
  const p = setup(t);
  const work = (text) => (dir) => put(dir, 'dist.js', text);
  const { one, two } = await sideBySide(p, 'FA-1', 'FB-1', { works: { 'FA-1': work('BUNDLE A\n'), 'FB-1': work('BUNDLE A B\n') } });
  assertMerged(p, one);
  assertKept(p, two, /dist\.js/);
  for (const n of [2, 3]) {
    const again = await p.build('FB-1', {});
    assert.notEqual(again.status, 'complete', `try ${n}`);
    assert.deepEqual(again.visits, []);
    assert.equal(p.status('FB-1') === 'COMPLETE', false);
  }
  assert.equal(git(two.receipt.cwd, 'show', `${two.receipt.seal.commit}:dist.js`), 'BUNDLE A B');
  assert.equal(git(p.dir, 'show', 'HEAD:dist.js'), 'BUNDLE A');
});

test('a second build of a complete item that changes nothing makes no commit and takes nothing of the other', OPTS, async (t) => {
  const p = setup(t);
  await sideBySide(p, 'FA-1', 'FB-1', { works: { 'FA-1': worksOnA, 'FB-1': bash('sh gen.sh') } });
  const head = p.head();
  const again = await p.completed('FA-1', {});
  assert.equal(p.head(), head);
  assert.deepEqual(own(p, 'FA-1'), ['a.js']);
  assert.match([...again.said, again.result.completionHeld].join('\n'), /made no commit/);
});
