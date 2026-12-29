/** Check delivery inputs with ordinary local Git history. Never install executable hooks. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureWork, git, project, put } from './helpers/build-work.js';
import { verifyCandidate } from '../lib/build-work/deliver.js';
import { gitText } from '../lib/git-process.js';
import { receiveCommit } from '../lib/build-work/combine.js';
import { sealWork } from '../lib/build-work/seal.js';

test('all spellings use the same project policy, even when no hook files change', t => {
  const cwd = project(t);
  const readPolicy = options => gitText(['config', '--get', 'core.hooksPath'], { cwd, encoding: 'utf8', ...options }).trim();
  assert.equal(readPolicy(), '/dev/null');
  for (const place of ['build/hooks', 'BUILD/Hooks', 'build/ｈooks', '.husky/_', '.', cwd + '/hooks']) {
    git(cwd, 'config', 'core.hooksPath', place);
    assert.equal(readPolicy(), '/dev/null');
    assert.equal(readPolicy({ projectAction: 'delivery' }), '/dev/null');
    assert.equal(git(cwd, 'config', '--get', 'core.hooksPath'), place);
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
