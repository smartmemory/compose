/** Private work is disposable only after proof, including when the driver stops between operations. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';
import { checkpoint, readWork } from '../lib/build-work/record.js';
import { sealWork } from '../lib/build-work/seal.js';
import { deliverWork } from '../lib/build-work/deliver.js';
import { cleanupWork, discardWork, reclaimWork, recoverWorkspaces, workSummary } from '../lib/build-work/recovery.js';

function prepared(t) {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(work.root, 'new', 'finished work');
  sealWork(work);
  return { root, work };
}

test('a recorded fast-forward recovered at startup is cleaned once, preserving later work, receipts, branches and drafts', async t => {
  const { root, work } = prepared(t);
  const before = git(root, 'branch', '--list');
  const delivery = await deliverWork(work);
  // Recreate the last durable state if the driver died after Git returned and before saving the proof.
  checkpoint(work, 'delivering', { delivery: null });
  git(root, 'update-ref', 'refs/compose/builds/' + work.id, delivery.commit);
  put(root, 'later', 'later');
  git(root, 'add', 'later');
  git(root, 'commit', '-qm', 'later delivery');
  const tip = git(root, 'rev-parse', 'HEAD');
  put(root, 'new', 'personal edits after delivery');
  await recoverWorkspaces(root);
  const after = readWork(root, work.id);
  assert.equal(after.delivery.commit, delivery.commit);
  assert.equal(after.phase, 'removed');
  assert.equal(existsSync(dirname(work.root)), false);
  assert.equal(git(root, 'rev-parse', 'HEAD'), tip);
  assert.equal(read(root, 'new'), 'personal edits after delivery');
  assert.equal(git(root, 'for-each-ref', '--format=%(refname)', 'refs/compose'), '');
  assert.equal(git(root, 'branch', '--list'), before);
  await recoverWorkspaces(root);
  assert.deepEqual(readWork(root, work.id), after);
});

test('no proof, an unfinished operation or a changed private copy always leaves the work available', async t => {
  const { root, work } = prepared(t);
  await assert.rejects(cleanupWork(work), /deliver|proof/i);
  checkpoint(work, 'delivering', { incoming: { ...work.seal, previous: work.base } });
  put(root, '.git/index.lock', 'another Git operation');
  put(root, 'new', 'in progress');
  await recoverWorkspaces(root);
  assert.equal(read(root, '.git/index.lock'), 'another Git operation');
  assert.equal(read(root, 'new'), 'in progress');
  assert.equal(read(work.root, 'new'), 'finished work');
  const listed = await workSummary(root);
  assert.equal(listed.retained.length, 1);
  assert.ok(listed.bytes > 0);
  assert.ok(listed.retained[0].createdAt);
  assert.match(listed.retained[0].reason, /index\.lock/);
  rmSync(join(root, '.git/index.lock'));
  rmSync(join(root, 'new'));
  const resumed = readWork(root, work.id);
  await deliverWork(resumed);
  put(work.root, 'late', 'keep me');
  await assert.rejects(cleanupWork(resumed), /late|changed/);
  assert.equal(read(work.root, 'late'), 'keep me');
  rmSync(join(work.root, 'late'));
  git(work.root, 'branch', 'more-work');
  await assert.rejects(cleanupWork(resumed), /branch|ref/);
  git(work.root, 'branch', '-d', 'more-work');
  await cleanupWork(resumed);
  assert.equal(existsSync(dirname(work.root)), false);
});

test('a mismatched location or owner does not authorize deletion', async t => {
  const { root, work } = prepared(t);
  await deliverWork(work);
  const other = project(t);
  await assert.rejects(cleanupWork({ ...work, root: other }), /owner|folder/);
  assert.equal(read(other, 'other'), 'also tracked\n');
  put(dirname(work.root), 'owner.json', '{}');
  await recoverWorkspaces(root);
  assert.equal(read(work.root, 'new'), 'finished work');
  assert.notEqual(readWork(root, work.id).phase, 'removed');
});

test('cleanup interrupted during directory removal can finish without a second merge', async t => {
  const { root, work } = prepared(t);
  const delivery = await deliverWork(work);
  checkpoint(work, 'removing');
  renameSync(work.root, join(dirname(work.root), 'removing'));
  await recoverWorkspaces(root);
  assert.equal(readWork(root, work.id).phase, 'removed');
  assert.equal(git(root, 'rev-parse', 'HEAD'), delivery.commit);
  assert.equal(existsSync(dirname(work.root)), false);
});

const beside = '.compose/data/unmerged/run-1/';

test('work that did not fit is in the project when the copy goes, never over a file that is there, and no link is followed', async t => {
  const { root, work } = prepared(t);
  put(work.cwd, beside + 'replaced-1.patch', 'the replaced work');
  put(work.cwd, beside + 'B.patch', 'the work of B');
  put(root, beside + 'B.patch', 'an older piece');
  put(root, beside + 'B.patch.' + work.id, 'edited by the person after an earlier try');
  put(root, 'cache/private', 'not for the copy');
  symlinkSync(join(root, 'cache/private'), join(work.cwd, beside, 'link'));
  await deliverWork(work);
  await cleanupWork(work);
  assert.equal(existsSync(dirname(work.root)), false);
  assert.equal(read(root, beside + 'replaced-1.patch'), 'the replaced work');
  assert.equal(read(root, beside + 'B.patch'), 'an older piece');
  assert.equal(read(root, beside + 'B.patch.' + work.id), 'edited by the person after an earlier try');
  assert.equal(read(root, beside + 'B.patch.' + work.id + '-2'), 'the work of B');
  assert.deepEqual(readdirSync(join(root, beside)).sort(), ['B.patch', 'B.patch.' + work.id, 'B.patch.' + work.id + '-2', 'replaced-1.patch']);
});

test('the copy stays when its kept work cannot be written in the project, and goes at the next start after that', async t => {
  const { root, work } = prepared(t);
  put(work.cwd, beside + 'A.patch', 'the only version');
  put(root, '.compose/data/unmerged', 'a file where the folder should be');
  await deliverWork(work);
  await assert.rejects(cleanupWork(work));
  assert.equal(read(work.cwd, beside + 'A.patch'), 'the only version');
  rmSync(join(root, '.compose/data/unmerged'));
  await recoverWorkspaces(root);
  assert.equal(readWork(root, work.id).phase, 'removed');
  assert.equal(read(root, beside + 'A.patch'), 'the only version');
});

test('work the person adds after a cleanup that stopped halfway is never deleted by the next one', async t => {
  const { root, work } = prepared(t);
  put(work.cwd, beside + 'A.patch', 'kept work');
  put(root, '.compose/data/unmerged', 'a file where the folder should be');
  await deliverWork(work);
  await assert.rejects(cleanupWork(work));
  assert.equal(readWork(root, work.id).phase, 'removing');
  put(work.root, 'late-personal', 'mine');
  rmSync(join(root, '.compose/data/unmerged'));
  await recoverWorkspaces(root);
  assert.equal(read(work.root, 'late-personal'), 'mine');
  assert.match(readWork(root, work.id).reason, /late-personal/);
  rmSync(join(work.root, 'late-personal'));
  git(work.root, 'branch', 'saved-later');
  await recoverWorkspaces(root);
  assert.equal(git(work.root, 'rev-parse', 'saved-later'), work.seal.commit);
  git(work.root, 'branch', '-D', 'saved-later');
  await recoverWorkspaces(root);
  assert.equal(readWork(root, work.id).phase, 'removed');
});

test('a build without changes keeps its copy while a branch of the person holds a commit only this copy has', async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const branch = git(work.root, 'symbolic-ref', '--short', 'HEAD');
  git(work.root, 'checkout', '-qb', 'saved-work');
  put(work.root, 'mine', 'unique');
  git(work.root, 'add', 'mine');
  git(work.root, 'commit', '-qm', 'unique work');
  git(work.root, 'checkout', '-q', branch);
  sealWork(work);
  assert.deepEqual(work.seal.files, []);
  await assert.rejects(reclaimWork(work), /branch|ref/);
  assert.equal(git(work.root, 'show', 'saved-work:mine'), 'unique');
  // The same after a crash that had already said the copy may go.
  checkpoint(work, 'removing', { reclaimed: { at: new Date().toISOString() } });
  await recoverWorkspaces(root);
  assert.equal(git(work.root, 'show', 'saved-work:mine'), 'unique');
  git(work.root, 'branch', '-D', 'saved-work');
  await recoverWorkspaces(root);
  assert.equal(readWork(root, work.id).phase, 'removed');
});

test('a person who discards a build discards this work too', async t => {
  const { root, work } = prepared(t);
  put(work.cwd, beside + 'A.patch', 'not wanted');
  await discardWork(work);
  assert.equal(existsSync(dirname(work.root)), false);
  assert.equal(existsSync(join(root, '.compose/data/unmerged')), false);
});
