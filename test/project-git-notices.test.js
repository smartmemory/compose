/** Review follow-ups. No user repository or global hooks are touched. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import { symlinkSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';
import { noteHookChanges } from '../lib/build-work/git-settings.js';
import { gitOutput, gitText } from '../lib/git-process.js';
import { resolveLandSha } from '../lib/land-sha.js';

function notices(root, files) {
  const messages = [];
  const previous = console.warn;
  console.warn = message => messages.push(message);
  try { noteHookChanges(root, files); } finally { console.warn = previous; }
  return messages;
}

test('an ordinary edit in a shared hook folder does not announce a changed hook', t => {
  const root = project(t);
  git(root, 'config', 'core.hooksPath', '.');
  assert.deepEqual(notices(root, ['app/first', 'app/pre-commit', 'README.md']), []);
  assert.match(notices(root, ['pre-commit'])[0], /project folder/);
  git(root, 'config', 'core.hooksPath', 'scripts');
  assert.deepEqual(notices(root, ['scripts/deploy.sh']), []);
  assert.match(notices(root, ['scripts/post-merge'])[0], /scripts/);
});

test('a changed folder link and a changed hook target are both visible', t => {
  const root = project(t);
  put(root, 'checks/pre-commit', 'reviewed script');
  symlinkSync('checks', join(root, 'review-hooks'));
  git(root, 'config', 'core.hooksPath', 'review-hooks');
  const query = ['rev-parse', '--git-path', 'hooks'];
  const options = { cwd: root, encoding: 'utf8' };
  assert.equal(gitText(query, options).trim(), 'review-hooks');
  assert.deepEqual(gitText([...query, '--git-path', 'hooks'], options).trim().split('\n'), ['/dev/null', '/dev/null']);
  assert.match(notices(root, ['review-hooks'])[0], /review-hooks/);
  assert.match(notices(root, ['checks/pre-commit'])[0], /checks/);
  git(root, 'config', '--unset', 'core.hooksPath');
  symlinkSync('../../checks/pre-commit', join(root, '.git/hooks/pre-commit'));
  assert.match(notices(root, ['checks/pre-commit'])[0], /checks/);
  assert.deepEqual(notices(root, ['checks/deploy.sh']), []);
  unlinkSync(join(root, 'checks/pre-commit'));
  assert.match(notices(root, ['checks/pre-commit'])[0], /checks/);
});

test('the private owner record must be readable before accepting any completion evidence', t => {
  const work = fixtureWork(t, project(t));
  const parent = dirname(work.root), original = read(parent, 'owner.json');
  try {
    put(parent, 'owner.json', '{');
    assert.throws(() => resolveLandSha({ code: work.code, commit_sha: 'deadbeef' }, { root: work.root }), SyntaxError);
    assert.throws(() => gitOutput(work.root, ['status', '--porcelain']), SyntaxError);
  } finally { put(parent, 'owner.json', original); }
  assert.equal(gitOutput(work.root, ['rev-parse', 'HEAD']), work.base);
});
