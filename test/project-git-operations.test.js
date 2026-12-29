/** Disposable project history. The only hook behavior is to append a test marker. */
import './helpers/git-env-scrub.js';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { promisify } from 'node:util';
import { gitFile, gitSpawn, gitSync, gitText } from '../lib/git-process.js';
import { checkpoint, readWork } from '../lib/build-work/record.js';
import { checkOperation, git as projectGit } from '../lib/build-work/git.js';
import { deliverWork, removeRef } from '../lib/build-work/deliver.js';
import { sealWork } from '../lib/build-work/seal.js';
import { receiveCommit } from '../lib/build-work/combine.js';
import { recoverWorkspaces } from '../lib/build-work/recovery.js';
import { workVersion } from '../server/work-version.js';
import { project, put, git, fixtureWork, read } from './helpers/build-work.js';

const marker = '.git/test-hook-trace';
function watch(root, name, folder = '.git/hooks', trace = marker) {
  const path = join(folder, name);
  put(root, path, '#!/bin/sh\necho ' + name + ' >> ' + trace + '\n');
  chmodSync(join(root, path), 0o755);
}
function quiet(root) {
  const path = join(root, marker);
  assert.equal(existsSync(path) ? readFileSync(path, 'utf8') : '', '');
}
function ordinaryMerge(root, parent) {
  const tree = git(root, 'rev-parse', parent + '^{tree}');
  const next = git(root, 'commit-tree', tree, '-p', parent, '-m', 'ordinary user merge');
  git(root, 'merge', '--ff-only', next);
  assert.equal(git(root, 'rev-parse', 'HEAD'), next);
}
function saved(t) {
  const root = project(t), work = fixtureWork(t, root);
  put(work.root, 'app/first', 'the saved change\n');
  const seal = sealWork(work);
  return { root, work, seal };
}

test('all four project Git entry points share the housekeeping policy without changing user configuration', async t => {
  const cwd = project(t);
  git(cwd, 'config', 'core.hooksPath', 'hooks');
  const args = ['config', '--get', 'core.hooksPath'];
  const options = { cwd, encoding: 'utf8' };
  const result = gitSync(args, options);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), '/dev/null');
  assert.equal(gitText(['-C', cwd, ...args], { encoding: 'utf8' }).trim(), '/dev/null');
  assert.equal((await promisify(gitFile)(args, options)).trim(), '/dev/null');
  const child = gitSpawn(args, options);
  let out = '';
  child.stdout.on('data', chunk => { out += chunk; });
  const [exit] = await once(child, 'close');
  assert.equal(exit, 0);
  assert.equal(out.trim(), '/dev/null');
  assert.equal(git(cwd, ...args), 'hooks');
});

test('the project check runs for the person and stays quiet for delivery', async t => {
  const { root, work } = saved(t);
  watch(root, 'post-merge');
  const delivery = await deliverWork(work);
  assert.equal(git(root, 'rev-parse', 'HEAD'), delivery.commit);
  quiet(root);
  ordinaryMerge(root, delivery.commit);
  assert.equal(read(root, marker), 'post-merge\n');
  assert.equal(read(root, 'app/first'), 'the saved change\n');
});

for (const folder of ['checks', '.husky/_']) {
  test('two independent deliveries keep ' + folder + ' quiet, with the second changing only application code', async t => {
    const root = project(t);
    git(root, 'config', 'core.hooksPath', folder);
    const first = fixtureWork(t, root);
    watch(first.root, 'post-merge', folder);
    const firstSeal = sealWork(first);
    const one = await deliverWork(first);
    assert.equal(one.commit, firstSeal.commit);
    quiet(root);
    const next = fixtureWork(t, root, 'TEST-2');
    put(next.root, 'app/first', 'second revision\n');
    const secondSeal = sealWork(next);
    assert.equal(next.base, one.commit);
    const two = await deliverWork(next);
    assert.equal(two.commit, secondSeal.commit);
    assert.equal(readWork(root, next.id).delivery.commit, two.commit);
    assert.equal(git(root, 'rev-parse', 'HEAD'), two.commit);
    assert.equal(read(root, 'app/first'), 'second revision\n');
    assert.equal(git(root, 'config', '--get', 'core.hooksPath'), folder);
    quiet(root);
    ordinaryMerge(root, two.commit);
    assert.equal(read(root, marker), 'post-merge\n');
  });
}

for (const existing of [false, true]) {
  test('delivery leaves ' + (existing ? 'updated' : 'new') + ' project check files for inspection, including status and cleanup', async t => {
    const root = project(t);
    git(root, 'config', 'core.hooksPath', 'checks');
    if (existing) {
      put(root, 'checks/reference-transaction', '# previous version\n');
      git(root, 'add', 'checks');
      git(root, 'commit', '-qm', 'test check directory');
    }
    const work = fixtureWork(t, root);
    for (const name of ['reference-transaction', 'post-merge', 'post-index-change']) watch(work.root, name, 'checks');
    const seal = sealWork(work);
    await deliverWork(work);
    assert.equal(git(root, 'rev-parse', 'HEAD'), seal.commit);
    quiet(root);
    const earlier = new Date(Date.now() - 60_000);
    utimesSync(join(root, 'app/first'), earlier, earlier);
    workVersion(root, work.code);
    quiet(root);
    // Prove the recorder is active when the user runs an ordinary Git command.
    git(root, 'update-ref', 'refs/heads/test-check', seal.commit);
    assert.ok(read(root, marker).includes('reference-transaction'));
  });
}

test('fetching the private revision, recording it and dropping its temporary ref use the same rule', t => {
  const { root, work, seal } = saved(t);
  watch(root, 'reference-transaction');
  receiveCommit(work, seal.commit);
  quiet(root);
  const name = 'refs/compose/builds/' + work.id;
  projectGit(root, ['update-ref', name, seal.commit, '']);
  assert.equal(git(root, 'rev-parse', name), seal.commit);
  quiet(root);
  removeRef(work, seal.commit);
  quiet(root);
  assert.equal(git(root, 'for-each-ref', name), '');
});

test('checking for an unfinished operation keeps project hooks quiet during an index refresh', t => {
  const root = project(t);
  watch(root, 'post-index-change');
  const earlier = new Date(Date.now() - 60_000);
  utimesSync(join(root, 'app/first'), earlier, earlier);
  checkOperation(root);
  quiet(root);
  assert.equal(read(root, 'app/first'), 'base\n');
});

for (const complete of [false, true]) {
  test('recovery after a ' + (complete ? 'finished' : 'partial') + ' transfer keeps project hooks quiet', async t => {
    const { root, work, seal } = saved(t);
    checkpoint(work, 'delivering', { incoming: { commit: seal.commit, tree: seal.tree, previous: work.base } });
    git(root, 'fetch', '-q', work.root, seal.commit + ':refs/compose/builds/' + work.id);
    git(root, 'read-tree', '-m', '-u', work.base, seal.commit);
    if (complete) git(root, 'update-ref', 'HEAD', seal.commit, work.base);
    watch(root, 'reference-transaction');
    watch(root, 'post-index-change');
    await recoverWorkspaces(root);
    quiet(root);
    assert.equal(git(root, 'rev-parse', 'HEAD'), complete ? seal.commit : work.base);
    assert.equal(read(root, 'app/first'), complete ? 'the saved change\n' : 'base\n');
    if (!complete) assert.equal(readWork(root, work.id).phase, 'retained');
  });
}


test('an existing linked project keeps its own branch and receives its revision without running new checks', async t => {
  const source = project(t);
  const root = mkdtempSync(join(tmpdir(), 'test-linked-project-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(source, 'worktree', 'add', '-qb', 'test-linked', root);
  git(root, 'config', 'core.hooksPath', 'checks');
  const work = fixtureWork(t, root);
  watch(work.root, 'reference-transaction', 'checks', 'test-check-ran');
  const seal = sealWork(work);
  await deliverWork(work);
  assert.equal(git(root, 'symbolic-ref', '--short', 'HEAD'), 'test-linked');
  assert.equal(git(root, 'rev-parse', 'HEAD'), seal.commit);
  assert.equal(git(source, 'rev-parse', 'HEAD'), work.base);
  assert.equal(existsSync(join(root, 'test-check-ran')), false);
});
