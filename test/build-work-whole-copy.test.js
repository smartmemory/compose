/** A build has all the code of the project, or it does not start. What it makes can be merged, large files included. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWork } from '../lib/build-work/checkout.js';
import { runCheckedCommand } from '../lib/build-work/commands.js';
import { deliverWork } from '../lib/build-work/deliver.js';
import { sealWork } from '../lib/build-work/seal.js';
import { selectBuildWork, withBuildIdentity } from '../lib/build-identity.js';
import { git, project, put, read } from './helpers/build-work.js';

const start = (root, more = {}) => createWork({ project: root, target: root, code: 'TEST-1', mode: 'feature', ...more });
const save = (root, message) => { git(root, 'add', '-A'); git(root, 'commit', '-qm', message); };
const command = (work, text) => withBuildIdentity(async () => { selectBuildWork(work); return String(runCheckedCommand(text, { cwd: work.cwd })); });

function folder(t) {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_beside_')));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

// 1. Git LFS

const noLfs = spawnSync('git', ['lfs', 'version']).status === 0 ? false : 'git-lfs is not installed here';
const BIG = 'a large picture\n'.repeat(500);

function lfsProject(t, { tracked = true } = {}) {
  const root = project(t);
  git(root, 'lfs', 'install', '--local');
  if (!tracked) return root;
  put(root, '.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  put(root, 'app/picture.bin', BIG);
  save(root, 'a large file');
  assert.match(git(root, 'show', 'HEAD:app/picture.bin'), /^version https:\/\/git-lfs/);
  return root;
}

test('large files of the project are in the copy, and a new one comes back with the merge', { skip: noLfs }, async t => {
  const root = lfsProject(t);
  const work = await start(root);
  assert.equal(read(work.root, 'app/picture.bin'), BIG);
  put(work.root, 'app/new.bin', BIG + 'new');
  sealWork(work);
  await deliverWork(work);
  assert.equal(read(root, 'app/new.bin'), BIG + 'new');
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('the first large file of a project can be made by a build. Its earlier versions come along, so that a push finds them', { skip: noLfs }, async t => {
  const root = lfsProject(t, { tracked: false });
  const work = await start(root);
  put(work.root, '.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  put(work.root, 'first.bin', BIG + 'draft');
  save(work.root, 'step');
  const draft = /sha256:(\w+)/.exec(git(work.root, 'show', 'HEAD:first.bin'))[1];
  put(work.root, 'first.bin', BIG + 'final');
  sealWork(work);
  await deliverWork(work);
  assert.equal(read(root, 'first.bin'), BIG + 'final');
  assert.equal(read(root, join('.git/lfs/objects', draft.slice(0, 2), draft.slice(2, 4), draft)), BIG + 'draft');
});

test('a large file that came into the project during the build does not stop the merge', { skip: noLfs }, async t => {
  const root = lfsProject(t);
  const work = await start(root);
  put(work.root, 'new', 'work');
  sealWork(work);
  put(root, 'app/later.bin', BIG + 'later');
  save(root, 'meanwhile');
  await deliverWork(work, { verify: () => true });
  assert.equal(read(work.root, 'app/later.bin'), BIG + 'later');
  assert.equal(read(root, 'new'), 'work');
});

test('a project without the content of its large files is refused before an agent starts', { skip: noLfs }, async t => {
  const root = lfsProject(t);
  rmSync(join(root, '.git/lfs/objects'), { recursive: true });
  await assert.rejects(start(root), /app\/picture\.bin.*git lfs pull/);
  git(root, 'config', 'lfs.fetchexclude', '*.bin'); // chosen by the person
  const work = await start(root);
  assert.match(read(work.root, 'app/picture.bin'), /^version https:\/\/git-lfs/);
});

test('a pointer without content, or with a false one, is never merged', { skip: noLfs }, async t => {
  const root = lfsProject(t);
  const before = git(root, 'rev-parse', 'HEAD');
  const work = await start(root);
  const oid = 'ab'.repeat(32);
  put(work.root, 'app/lost.bin', 'version https://git-lfs.github.com/spec/v1\noid sha256:' + oid + '\nsize 12\n');
  put(work.root, '.git/lfs/objects/ab/ab/' + oid, 'other bytes!');
  sealWork(work);
  await assert.rejects(deliverWork(work), error => error.code === 'BUILD_WORK_HELD' && /app\/lost\.bin/.test(error.message));
  assert.equal(git(root, 'rev-parse', 'HEAD'), before);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.equal(existsSync(join(root, '.git/lfs/objects/ab/ab', oid)), false);
});

// 2. Submodules and other repositories

function withSubmodule(t) {
  const root = project(t);
  const library = folder(t);
  git(library, 'init', '-qb', 'main');
  git(library, 'config', 'user.name', 'Build Test');
  git(library, 'config', 'user.email', 'test@example.invalid');
  put(library, 'code.js', 'library');
  save(library, 'library');
  git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library, 'vendor/library');
  save(root, 'submodule');
  return root;
}

function withoutSubmodules(t) {
  process.env.COMPOSE_BUILD_WITHOUT_SUBMODULES = '1';
  t.after(() => delete process.env.COMPOSE_BUILD_WITHOUT_SUBMODULES);
}

test('a project with code in a submodule is refused before a copy is made, unless the person goes on without it', async t => {
  const root = withSubmodule(t);
  await assert.rejects(start(root), error => {
    assert.match(error.message, /vendor\/library.*COMPOSE_BUILD_WITHOUT_SUBMODULES=1/);
    return true;
  });
  withoutSubmodules(t);
  const work = await start(root);
  assert.deepEqual(readdirSync(join(work.root, 'vendor/library')), []);
  put(work.root, 'new', 'work');
  sealWork(work);
  await deliverWork(work);
  assert.equal(read(root, 'new'), 'work');
  assert.equal(read(root, 'vendor/library/code.js'), 'library');
});

test('a submodule that is empty in the project too does not stop a build', async t => {
  const root = withSubmodule(t);
  git(root, 'submodule', '--quiet', 'deinit', '-f', 'vendor/library');
  assert.ok((await start(root)).root);
});

test('files that a build wrote in the folder of a submodule are not lost without a word', async t => {
  const root = withSubmodule(t);
  withoutSubmodules(t);
  const work = await start(root);
  put(work.root, 'vendor/library/mine.js', 'work');
  assert.throws(() => sealWork(work), error => error.code === 'BUILD_WORK_HELD' && /vendor\/library/.test(error.message));
  renameSync(join(work.root, 'vendor/library/mine.js'), join(work.root, 'mine.js'));
  assert.deepEqual(sealWork(work).files, ['mine.js']);
});

test('a repository that a build made inside the project waits for the person. Without its .git the files are merged', async t => {
  const root = project(t);
  const work = await start(root);
  put(work.root, 'site/index.js', 'work');
  git(join(work.root, 'site'), 'init', '-q');
  git(join(work.root, 'site'), 'add', '-A');
  git(join(work.root, 'site'), '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'own');
  for (let i = 0; i < 2; i++) assert.throws(() => sealWork(work), error => error.code === 'BUILD_WORK_HELD' && /site.*\.git/.test(error.message));
  rmSync(join(work.root, 'site/.git'), { recursive: true });
  assert.deepEqual(sealWork(work).files, ['site/index.js']);
  await deliverWork(work);
  assert.equal(read(root, 'site/index.js'), 'work');
});

// 3. Installed packages

test('a package linked from another folder can be used by the build and not changed', async t => {
  const root = project(t);
  const other = folder(t);
  put(other, 'tool/index.js', 'module.exports = require("helper")');
  put(other, 'node_modules/helper/index.js', 'module.exports = "found"');
  mkdirSync(join(root, 'node_modules/@own'), { recursive: true });
  symlinkSync(join(other, 'tool'), join(root, 'node_modules/@own/tool'));
  const work = await start(root);
  put(work.root, 'use.cjs', 'console.log(require("@own/tool"))');
  assert.equal((await command(work, 'node use.cjs')).trim(), 'found');
  await assert.rejects(command(work, 'echo changed > node_modules/@own/tool/index.js'), /not permitted|read-only/i);
  assert.match(read(other, 'tool/index.js'), /helper/);
  assert.deepEqual(sealWork(work).files, ['use.cjs']);
});

test('a link to a folder that holds the project itself is refused, with the way on', async t => {
  const root = project(t);
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(join(root, '..'), join(root, 'node_modules/all'));
  await assert.rejects(start(root), /node_modules\/all.*Install that package/);
});

test('a link that leads to nothing is left out', async t => {
  const root = project(t);
  put(root, 'node_modules/tool/cli.js', 'x');
  mkdirSync(join(root, 'node_modules/.bin'));
  symlinkSync('../gone/cli.js', join(root, 'node_modules/.bin/gone'));
  symlinkSync('../tool/cli.js', join(root, 'node_modules/.bin/tool'));
  const work = await start(root);
  assert.deepEqual(readdirSync(join(work.root, 'node_modules/.bin')), ['tool']);
});

test('a node_modules that is a link itself is copied', async t => {
  const root = project(t);
  const other = folder(t);
  put(other, 'node_modules/tool/index.js', 'tool');
  put(other, 'packages/part/index.js', 'part of the other worktree');
  symlinkSync('../packages/part', join(other, 'node_modules/part'));
  symlinkSync(join(other, 'node_modules'), join(root, 'node_modules'));
  const work = await start(root);
  assert.ok(lstatSync(join(work.root, 'node_modules')).isDirectory());
  put(work.root, 'node_modules/tool/index.js', 'changed');
  assert.equal(read(other, 'node_modules/tool/index.js'), 'tool');
  assert.equal(readlinkSync(join(work.root, 'node_modules/part')), join(other, 'packages/part'));
});

test('a workspace brings the packages of each part, and a generated part that Git ignores', async t => {
  const root = project(t);
  put(root, 'packages/shop/package.json', '{}');
  put(root, '.gitignore', read(root, '.gitignore') + 'packages/client/\n');
  save(root, 'workspace');
  put(root, 'packages/client/index.js', 'generated');
  put(root, 'packages/client/.env', 'PRIVATE=1');
  put(root, 'node_modules/deep/index.js', 'deep');
  put(root, 'packages/shop/node_modules/only/index.js', 'only');
  symlinkSync('../../../node_modules/deep', join(root, 'packages/shop/node_modules/deep'));
  symlinkSync('../packages/client', join(root, 'node_modules/client'));
  symlinkSync('../packages/shop', join(root, 'node_modules/shop'));
  const work = await start(root);
  assert.equal(read(work.root, 'packages/shop/node_modules/only/index.js'), 'only');
  assert.equal(read(work.root, 'node_modules/shop/node_modules/deep/index.js'), 'deep');
  assert.equal(read(work.root, 'node_modules/client/index.js'), 'generated');
  assert.equal(existsSync(join(work.root, 'packages/client/.env')), false);
  assert.ok(!lstatSync(join(work.root, 'node_modules/client')).isDirectory());
  put(work.root, 'new', 'work');
  assert.deepEqual(sealWork(work).files, ['new']);
});

test('a linked part that is not committed is refused, never taken into the result', async t => {
  const root = project(t);
  put(root, 'packages/fresh/index.js', 'mine');
  mkdirSync(join(root, 'node_modules'));
  symlinkSync('../packages/fresh', join(root, 'node_modules/fresh'));
  await assert.rejects(start(root), /packages\/fresh.*not committed/);
});
