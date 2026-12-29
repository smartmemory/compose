/** Check delivery inputs with ordinary local Git history. Never install executable hooks. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureWork, git, project, put } from './helpers/build-work.js';
import { quietHooks, verifyCandidate } from '../lib/build-work/deliver.js';
import { receiveCommit } from '../lib/build-work/combine.js';
import { sealWork } from '../lib/build-work/seal.js';

test('a merge changing the configured hook directory defers those hooks, including equivalent spellings', t => {
  const root = project(t);
  assert.deepEqual(quietHooks(root, ['hooks/README']), []);
  const quiet = ['-c', 'core.hooksPath=/dev/null'];
  for (const [place, file] of [
    ['build/hooks', 'build/hooks/README'],
    ['build/hooks', 'BUILD/Hooks/readme'],
    ['build/hooks', 'build/ｈooks/readme'],
    ['.husky/_', '.husky/README'],
    ['.', 'app/first'],
  ]) {
    git(root, 'config', 'core.hooksPath', place);
    assert.deepEqual(quietHooks(root, [file]), quiet);
    if (place !== '.') assert.deepEqual(quietHooks(root, ['build/hooks-old/README', 'app/first']), []);
  }
});

test('delivery verifies the receiving tree, saved work and current project history independently', t => {
  const target = project(t);
  const work = fixtureWork(t, target);
  put(work.root, 'other', 'saved\n');
  const { commit, tree } = sealWork(work);
  receiveCommit(work, commit);
  const candidate = { commit, tree, previous: work.base };
  assert.doesNotThrow(() => verifyCandidate(work, candidate, work.base));
  const mismatch = /does not match/;
  assert.throws(() => verifyCandidate(work, { ...candidate, tree: git(target, 'rev-parse', 'HEAD^{tree}') }, work.base), mismatch);
  put(target, 'app/first', 'current project\n');
  git(target, 'commit', '-qam', 'ordinary target change');
  const other = git(target, 'rev-parse', 'HEAD');
  assert.throws(() => verifyCandidate(work, candidate, other), mismatch);
  assert.throws(() => verifyCandidate({ target, seal: { commit: other } }, candidate, work.base), mismatch);
  assert.equal(git(target, 'rev-parse', 'HEAD'), other);
});
