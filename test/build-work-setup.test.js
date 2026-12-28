/** Project Git policy and declared inputs must follow the code without absorbing drafts. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';
import { carryPolicy, prepareInputs, checkInputs } from '../lib/build-work/setup.js';
import { sealWork } from '../lib/build-work/seal.js';
import { deliverWork } from '../lib/build-work/deliver.js';

for (const type of ['.git/hooks', '.checks', '.husky/_']) {
  test('preserves local settings, filters and the original ' + type + ' refusal without adding a push target', t => {
    const root = project(t);
    const work = fixtureWork(t, root);
    git(root, 'config', 'core.autocrlf', 'input');
    git(root, 'config', 'user.email', 'original@example.invalid');
    git(root, 'config', 'filter.format.clean', 'cat');
    git(root, 'config', 'filter.format.smudge', 'tr a-z A-Z');
    git(root, 'config', 'filter.format.required', 'true');
    git(root, 'remote', 'add', 'production', '/test/no-push');
    git(root, 'config', 'branch.main.remote', 'production');
    git(root, 'config', 'http.extraHeader', 'Test: unrelated setting');
    if (type !== '.git/hooks') git(root, 'config', 'core.hooksPath', type);
    put(root, type + '/pre-commit', '#!/bin/sh\necho "hook says stop" >&2\nexit 1\n');
    chmodSync(join(root, type, 'pre-commit'), 0o755);
    carryPolicy(work);
    assert.equal(git(work.root, 'config', '--get', 'user.email'), 'original@example.invalid');
    assert.equal(git(work.root, 'config', '--get', 'core.autocrlf'), 'input');
    assert.equal(git(work.root, 'remote'), '');
    assert.doesNotMatch(git(work.root, 'config', '--local', '--list'), /unrelated setting|production/);
    put(work.root, '.gitattributes', 'other filter=format\n');
    rmSync(join(work.root, 'other'));
    git(work.root, 'checkout-index', '-f', 'other');
    assert.equal(read(work.root, 'other'), 'ALSO TRACKED\n');
    put(work.root, 'source', 'change');
    assert.throws(() => sealWork(work), /hook says stop/);
    assert.equal(git(work.root, 'rev-parse', 'HEAD'), work.base);
  });
}

test('reads just declared inputs and isolated dependencies. Unchanged untracked documents stay out of the delivered commit', async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const design = 'docs/features/TEST-1/design.md';
  put(root, design, 'approved');
  put(root, 'docs/features/TEST-1/unsaved.md', 'personal');
  put(root, '.env.local', 'private');
  put(root, 'node_modules/library/module.js', 'original');
  symlinkSync('library/module.js', join(root, 'node_modules/link'));
  await prepareInputs(work, { inputs: [join(root, design)] });
  assert.equal(read(work.root, design), 'approved');
  assert.equal(existsSync(join(work.root, '.env.local')), false);
  assert.equal(existsSync(join(work.root, 'docs/features/TEST-1/unsaved.md')), false);
  assert.equal(readlinkSync(join(work.root, 'node_modules/link')), 'library/module.js');
  put(work.root, 'node_modules/link', 'private');
  assert.equal(read(root, 'node_modules/library/module.js'), 'original');
  put(work.root, 'new', 'output');
  const result = sealWork(work);
  assert.deepEqual(result.files, ['new']);
  await deliverWork(work);
  assert.equal(read(root, design), 'approved');
  assert.equal(git(root, 'ls-files', design), '');
});

test('a personal revision of an approved input blocks a prepared delivery', async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const design = 'app/first';
  put(root, design, 'approved draft');
  await prepareInputs(work, { inputs: [join(root, design)] });
  assert.equal(read(work.root, design), 'approved draft');
  put(work.root, 'new', 'output');
  assert.deepEqual(sealWork(work).files, ['new']);
  put(root, design, 'revised');
  assert.throws(() => checkInputs(work), /app\/first/);
  await assert.rejects(deliverWork(work), /app\/first/);
  assert.equal(git(root, 'rev-parse', 'HEAD'), work.base);
  assert.equal(read(root, design), 'revised');
});

test('a dependency symlink back to an uncommitted project file never gives the build a writable alias', async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(root, 'personal', 'mine');
  put(root, 'node_modules/library/index.js', 'entry');
  symlinkSync(join(root, 'personal'), join(root, 'node_modules/library/link'));
  await assert.rejects(prepareInputs(work), /link/);
  assert.equal(read(root, 'personal'), 'mine');
  assert.equal(existsSync(join(work.root, 'node_modules/library/link')), false);
});
