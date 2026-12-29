/** Git settings apply only to the operation that requested them. All histories are disposable. */
import './helpers/git-env-scrub.js';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { chmodSync, existsSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { gitFile, gitSpawn, gitSync, gitText } from '../lib/git-process.js';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';
import { sealWork } from '../lib/build-work/seal.js';
import { deliverWork } from '../lib/build-work/deliver.js';

const marker = '.git/test-project-check';
const working = cwd => ({ cwd, encoding: 'utf8' });
function manualMerge(root) {
  const next = git(root, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'manual control');
  git(root, 'merge', '--ff-only', next);
  assert.equal(git(root, 'rev-parse', 'HEAD'), next);
  assert.equal(read(root, marker), 'ordinary\n');
}

test('only the exact hook-directory query reads the configured path', t => {
  const cwd = project(t);
  git(cwd, 'config', 'core.hooksPath', 'checks');
  const args = ['rev-parse', '--path-format=absolute', '--git-path', 'hooks'];
  assert.equal(gitText(args, working(cwd)).trim(), join(cwd, 'checks'));
  const extra = gitText([...args, '--git-path', 'hooks'], working(cwd)).trim().split('\n');
  assert.deepEqual(extra, ['/dev/null', '/dev/null']);
  assert.equal(gitText(['config', '--get', 'core.fsmonitor'], working(cwd)).trim(), 'false');
});

test('a roadmap label on an ordinary commit grants no project checks', t => {
  const cwd = project(t);
  put(cwd, '.git/hooks/pre-commit', '#!/bin/sh\necho ordinary >> ' + marker + '\n');
  chmodSync(join(cwd, '.git/hooks/pre-commit'), 0o755);
  put(cwd, 'app/first', 'review change\n');
  gitText(['--literal-pathspecs', 'commit', '--only', '-qm', 'ordinary change', '--', 'app/first'],
    { ...working(cwd), projectAction: 'roadmap' });
  assert.equal(existsSync(join(cwd, marker)), false);
  git(cwd, 'commit', '--allow-empty', '-qm', 'person');
  assert.equal(read(cwd, marker), 'ordinary\n');
});

test('an included named check stays quiet through the four entry points and the next configuration', async t => {
  const cwd = project(t);
  const supported = git(cwd, 'help', '--config').includes('hook.<friendly-name>.enabled');
  const path = join(cwd, 'project-settings');
  git(cwd, 'config', 'include.path', path);
  const set = name => put(cwd, 'project-settings',
    '[hook "' + name + '"]\n event = reference-transaction\n command = echo ordinary >> ' + marker + '\n');
  set('Record.Test one');
  const change = n => ['-C', cwd, 'update-ref', 'refs/test-delivery/' + n, 'HEAD'];
  assert.equal(gitSync(change(1)).status, 0);
  gitText(change(2));
  set('Different.Name');
  await promisify(gitFile)(change(3), { encoding: 'utf8' });
  const child = gitSpawn(change(4), { stdio: 'pipe' });
  assert.equal((await once(child, 'close'))[0], 0);
  assert.equal(git(cwd, 'for-each-ref', '--format=%(refname)', 'refs/test-delivery/').split('\n').length, 4);
  assert.equal(existsSync(join(cwd, marker)), false);
  assert.equal(git(cwd, 'config', '--get', 'hook.Different.Name.event'), 'reference-transaction');
  if (supported) {
    git(cwd, ...change(5));
    assert.match(read(cwd, marker), /ordinary/);
  } else t.diagnostic('This Git version does not offer named hooks. Directory hooks are covered separately.');
});

test('a project check with an ambiguous setting name holds this operation and leaves the setting alone', t => {
  const cwd = project(t);
  const key = 'hook.Team=Build.event';
  git(cwd, 'config', key, 'reference-transaction');
  assert.throws(() => gitSync(['update-ref', 'refs/test-delivery/held', 'HEAD'], { cwd }), /Rename it/);
  assert.equal(git(cwd, 'for-each-ref', 'refs/test-delivery/held'), '');
  assert.equal(git(cwd, 'config', '--get', key), 'reference-transaction');
});

test('a project status read leaves the file monitor to the user', t => {
  const cwd = project(t);
  const monitor = join(cwd, '.git', 'watch-files');
  put(cwd, '.git/watch-files', '#!/bin/sh\necho ordinary >> ' + marker + '\nprintf "changed\\000/\\000"\n');
  chmodSync(monitor, 0o755);
  git(cwd, 'config', 'core.fsmonitor', monitor);
  put(cwd, 'app/first', 'editing in the working folder\n');
  assert.match(gitText(['status', '--porcelain'], working(cwd)), /app\/first/);
  assert.equal(existsSync(join(cwd, marker)), false);
  assert.match(git(cwd, 'status', '--porcelain'), /app\/first/);
  assert.match(read(cwd, marker), /ordinary/);
});

// Arrange the original project and a delivery that changes the checks it can see.
function candidate(t, root, kind) {
  if (kind === 'moved link') symlinkSync('original', join(root, 'alias'));
  if (kind === 'moved setting') put(root, 'settings', '[core]\n hooksPath = original\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'project preferences');
  const check = 'checks/post-merge';
  const supplied = '#!/bin/sh\necho ordinary >> ' + marker + '\n';
  if (kind === 'hook link') symlinkSync(join(root, check), join(root, '.git/hooks/post-merge'));
  if (kind === 'existing check') {
    put(root, '.git/hooks/post-merge', '#!/bin/sh\nexec checks/post-merge\n');
    chmodSync(join(root, '.git/hooks/post-merge'), 0o755);
  }
  if (kind === 'moved link') git(root, 'config', 'core.hooksPath', 'alias');
  if (kind === 'directory link') {
    symlinkSync('checks', join(root, 'alias'));
    git(root, 'config', 'core.hooksPath', 'alias');
  }
  if (kind === 'absolute path') {
    const name = existsSync(join(root, 'APP')) ? 'CHECKS' : 'checks';
    git(root, 'config', 'core.hooksPath', join(root, name));
  }
  const named = kind === 'named check';
  const included = kind === 'settings include' || kind === 'moved setting';
  if (named || included) git(root, 'config', 'include.path', join(root, 'settings'));
  const work = fixtureWork(t, root);
  if (kind === 'moved link') {
    unlinkSync(join(work.root, 'alias'));
    symlinkSync('checks', join(work.root, 'alias'));
  }
  const script = kind === 'linked script' ? 'app/notify' : check;
  put(work.root, script, supplied);
  chmodSync(join(work.root, script), 0o755);
  if (kind === 'linked script') {
    put(work.root, 'checks/readme', 'project checks\n');
    symlinkSync('../app/notify', join(work.root, check));
    git(root, 'config', 'core.hooksPath', 'checks');
  }
  if (named) put(work.root, 'settings', '[hook "notify"]\n event = post-merge\n command = checks/post-merge\n');
  if (included) put(work.root, 'settings', '[core]\n hooksPath = checks\n');
  return work;
}

const kinds = ['hook link', 'directory link', 'settings include', 'absolute path', 'named check',
  'moved link', 'moved setting', 'linked script', 'existing check'];
for (const kind of kinds) {
  test('delivery uses the project policy for ' + kind, async t => {
    const root = project(t);
    const owners = '.compose/compose.json';
    const saved = JSON.stringify({ ownerGateSessions: ['desk'] });
    put(root, owners, saved);
    const work = candidate(t, root, kind);
    const source = sealWork(work);
    const delivered = await deliverWork(work);
    assert.equal(delivered.commit, source.commit);
    assert.equal(read(root, owners), saved);
    assert.equal(existsSync(join(root, marker)), false);
    const second = fixtureWork(t, root, 'TEST-2');
    put(second.root, 'app/first', 'the next revision\n');
    const later = sealWork(second);
    assert.equal((await deliverWork(second)).commit, later.commit);
    assert.equal(git(root, 'rev-parse', 'HEAD'), later.commit);
    assert.equal(read(root, owners), saved);
    assert.equal(existsSync(join(root, marker)), false);
    if (kind !== 'named check' || git(root, 'help', '--config').includes('hook.<friendly-name>.enabled')) manualMerge(root);
  });
}
