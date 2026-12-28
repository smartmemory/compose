/** Actual private builds, including a linked source, tracked filters, interruption and removal. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { git, project, put, read } from './helpers/build-work.js';
import { createWork, resumeWork } from '../lib/build-work/checkout.js';
import { cleanupWork, recoverWorkspaces } from '../lib/build-work/recovery.js';
import { readWork, listWork } from '../lib/build-work/record.js';
import { sealWork } from '../lib/build-work/seal.js';
import { deliverWork } from '../lib/build-work/deliver.js';

function fixture(t) {
  const root = project(t);
  t.after(() => {
    if (!existsSync(root)) return;
    for (const work of listWork(root)) rmSync(dirname(work.root), { recursive: true, force: true });
  });
  return { project: root, code: 'TEST-1', mode: 'feature' };
}

test('a private clone has its own stash and branch, leaves drafts behind, survives source gc and is removed after merge', async t => {
  const args = fixture(t);
  const root = args.project;
  put(root, 'other', 'personal');
  git(root, 'stash', 'push', '-qm', 'personal stash');
  const stash = git(root, 'rev-parse', 'refs/stash');
  put(root, 'other', 'later draft');
  git(root, 'add', 'other');
  put(root, 'other', 'unsaved');
  put(root, 'untracked', 'my work');
  const before = git(root, 'worktree', 'list', '--porcelain');
  const work = await createWork({ ...args, target: join(root, 'app') });
  assert.equal(work.cwd, join(work.root, 'app'));
  assert.equal(git(work.cwd, 'remote'), '');
  assert.equal(git(work.cwd, 'stash', 'list'), '');
  assert.equal(read(work.root, 'other'), 'also tracked\n');
  assert.equal(existsSync(join(work.root, 'untracked')), false);
  assert.equal(existsSync(join(work.root, '.git/objects/info/alternates')), false);
  put(work.cwd, 'first', 'private');
  git(work.cwd, 'stash', 'push', '-qm', 'private stash');
  assert.equal(git(root, 'rev-parse', 'refs/stash'), stash);
  git(root, 'gc', '--prune=now');
  git(work.cwd, 'stash', 'pop', '-q');
  const reopened = resumeWork({ ...args, target: join(root, 'app'), id: work.id });
  assert.equal(reopened.cwd, work.cwd);
  assert.throws(() => resumeWork({ ...args, id: work.id, code: 'OTHER' }), /belong|match/);
  sealWork(reopened);
  const proof = await deliverWork(reopened);
  await cleanupWork(reopened);
  assert.equal(existsSync(dirname(work.root)), false);
  assert.equal(read(root, 'app/first'), 'private');
  assert.equal(git(root, 'show', ':other'), 'later draft');
  assert.equal(read(root, 'other'), 'unsaved');
  assert.equal(git(root, 'rev-parse', 'refs/stash'), stash);
  assert.equal(git(root, 'worktree', 'list', '--porcelain'), before.replace(work.base, proof.commit));
  assert.equal(readWork(root, work.id).phase, 'removed');
});

test('the initial checkout already uses the local filter and the actual commit hook', async t => {
  const args = fixture(t);
  const root = args.project;
  git(root, 'config', 'filter.required.clean', 'tr A-Z a-z');
  git(root, 'config', 'filter.required.smudge', 'tr a-z A-Z');
  git(root, 'config', 'filter.required.required', 'true');
  put(root, '.gitattributes', 'other filter=required\n');
  git(root, 'add', '.gitattributes');
  git(root, 'commit', '-qm', 'require filter');
  put(root, '.git/hooks/pre-commit', '#!/bin/sh\necho "review required" >&2\nexit 1\n');
  chmodSync(join(root, '.git/hooks/pre-commit'), 0o755);
  const work = await createWork(args);
  assert.equal(read(work.root, 'other'), 'ALSO TRACKED\n');
  put(work.root, 'new', 'keep this');
  assert.throws(() => sealWork(work), /review required/);
  await recoverWorkspaces(root);
  assert.equal(read(work.root, 'new'), 'keep this');
  assert.equal(existsSync(join(root, 'new')), false);
});

test('a moved target cannot receive work or erase the only private copy', async t => {
  const args = fixture(t);
  const root = args.project;
  const work = await createWork(args);
  t.after(() => rmSync(dirname(work.root), { recursive: true, force: true }));
  put(work.root, 'new', 'still here');
  const sealed = sealWork(work);
  const moved = root + '-moved';
  renameSync(root, moved);
  t.after(() => rmSync(moved, { recursive: true, force: true }));
  await assert.rejects(deliverWork(work));
  assert.equal(git(work.root, 'show', sealed.commit + ':new'), 'still here');
  assert.equal(existsSync(join(moved, 'new')), false);
});

test('does not initialize Git or commit an empty project automatically', async t => {
  const args = fixture(t);
  const root = args.project;
  rmSync(join(root, '.git'), { recursive: true });
  await assert.rejects(createWork(args), /initial commit/);
  assert.equal(existsSync(join(root, '.git')), false);
  git(root, 'init', '-q');
  await assert.rejects(createWork(args), /initial commit/);
  mkdirSync(join(root, 'empty'));
  assert.equal(listWork(root).length, 0);
});
