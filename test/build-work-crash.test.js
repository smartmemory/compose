/** The program ends at any moment, and the person keeps working. Nothing of theirs is touched and no unmerged work goes. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';
import { workActions } from '../lib/build-work/actions.js';
import { checkpoint, readWork } from '../lib/build-work/record.js';
import { sealWork } from '../lib/build-work/seal.js';
import { deliverWork } from '../lib/build-work/deliver.js';
import { keepAttempt, reasonOf } from '../lib/build-work/held.js';
import { recoverWorkspaces, workSummary } from '../lib/build-work/recovery.js';

const valid = new Ajv2020({ strict: false }).compile(JSON.parse(readFileSync(new URL('../contracts/build-work.schema.json', import.meta.url), 'utf8')));
const hold = (work, error) => { keepAttempt(work, error); return true; };

function stored(root, work) {
  const now = readWork(root, work.id);
  assert.ok(valid(now), JSON.stringify(valid.errors));
  return now;
}

/** The project as a fast-forward leaves it when the program is killed before Git moved the branch. */
function cutMerge(t) {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(work.root, 'app/first', 'built, and longer than before\n');
  put(work.root, 'deep/new', 'new\n');
  rmSync(join(work.root, 'other'));
  const seal = sealWork(work);
  checkpoint(work, 'delivering', { incoming: { commit: seal.commit, tree: seal.tree, previous: work.base } });
  git(root, 'fetch', '-q', work.root, seal.commit + ':refs/compose/builds/' + work.id);
  git(root, 'read-tree', '-m', '-u', work.base, seal.commit);
  assert.equal(git(root, 'rev-parse', 'HEAD'), work.base);
  return { root, work };
}

test('a merge cut in half is taken back completely and can then be made again', async t => {
  const { root, work } = cutMerge(t);
  put(root, 'mine', 'a draft beside it');
  await recoverWorkspaces(root);
  const after = stored(root, work);
  assert.deepEqual([after.phase, after.incoming], ['retained', null]);
  assert.equal(git(root, 'status', '--porcelain'), '?? mine');
  assert.equal(read(root, 'app/first') + read(root, 'other'), 'base\nalso tracked\n');
  assert.equal(existsSync(join(root, 'deep')), false);
  await deliverWork(after);
  assert.equal(read(root, 'app/first'), 'built, and longer than before\n');
  assert.equal(read(root, 'mine'), 'a draft beside it');
});

test('one file that the person changed after the cut merge keeps everything as it is, and the reason names it', async t => {
  const { root, work } = cutMerge(t);
  put(root, 'app/first', 'typed since then\n');
  const before = git(root, 'status', '--porcelain');
  await recoverWorkspaces(root);
  const after = stored(root, work);
  assert.match(after.reason, /interrupted, and app\/first changed since\. Compose changed nothing/);
  assert.equal(read(root, 'app/first'), 'typed since then\n');
  assert.equal(git(root, 'status', '--porcelain'), before);
  assert.ok(after.incoming);
  assert.match(workActions(after).discard, /its end is not proven/);
});

test('an old empty Git lock of the dead merge goes, a new or used one stays', async t => {
  const { root, work } = cutMerge(t);
  const lock = join(root, '.git/index.lock');
  put(root, '.git/index.lock', '');
  await recoverWorkspaces(root);
  assert.ok(existsSync(lock), 'a lock made just now may have an owner');
  assert.match(stored(root, work).reason, /index\.lock/);
  const began = Date.now() - 60000;
  const row = JSON.parse(readFileSync(join(root, '.compose/data/build-work', work.id + '.json'), 'utf8'));
  for (const entry of row.history) entry.at = new Date(began).toISOString();
  put(root, '.compose/data/build-work/' + work.id + '.json', JSON.stringify(row));
  utimesSync(lock, new Date(began + 5000), new Date(began + 5000));
  await recoverWorkspaces(root);
  assert.equal(existsSync(lock), false);
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('a crash in every phase before the merge keeps the work and gives the next step', async t => {
  const root = project(t);
  const works = ['running', 'sealing', 'sealed', 'checking', 'checked'].map((phase, i) => {
    const work = fixtureWork(t, root, 'TEST-' + (i + 1));
    put(work.root, 'work-' + phase, phase);
    checkpoint(work, phase, { flowId: 'flow-' + phase });
    return work;
  });
  const empty = fixtureWork(t, root, 'TEST-9');
  checkpoint(empty, 'setup');
  await recoverWorkspaces(root);
  for (const work of works) {
    const after = stored(root, work);
    assert.deepEqual([after.phase, after.status], ['retained', 'failed']);
    assert.match(after.reason, /Its work is saved in the build folder\. Start the build again to go on, or discard it/);
    assert.equal(git(work.root, 'status', '--porcelain').startsWith('?? work-'), true);
  }
  const unused = stored(root, empty);
  assert.deepEqual([unused.phase, Boolean(unused.reclaimed)], ['removed', true]);
  assert.equal(existsSync(dirname(empty.root)), false);
});

test('a copy whose folder is gone says so, offers no merge and does not stop the others', async t => {
  const root = project(t);
  const lost = fixtureWork(t, root);
  checkpoint(lost, 'retained', { ready: { at: new Date().toISOString() }, status: 'complete' });
  const kept = fixtureWork(t, root, 'TEST-2');
  put(kept.root, 'work', 'mine');
  checkpoint(kept, 'running', { flowId: 'flow-2' });
  rmSync(dirname(lost.root), { recursive: true });
  await recoverWorkspaces(root);
  assert.match(workActions(stored(root, lost)).integrate, /is missing\. Its work cannot be merged/);
  assert.equal(workActions(stored(root, lost)).discard, null);
  const { retained } = await workSummary(root);
  assert.match(retained.find(row => row.id === lost.id).reason, /is missing/);
  assert.equal(stored(root, kept).phase, 'retained');
});

test('another branch, a stash and a full disk are named and leave the project alone', async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(work.root, 'app/first', 'built\n');
  sealWork(work);
  git(root, 'switch', '-qc', 'elsewhere');
  await assert.rejects(deliverWork(work), error => hold(work, error) && /Return to refs\/heads\/main/.test(error.message));
  git(root, 'switch', '-q', 'main');
  put(root, 'app/first', 'stashed\n');
  git(root, 'stash', '-q');
  await deliverWork(work);
  assert.equal(git(root, 'stash', 'list').split('\n').length, 1);
  assert.equal(git(root, 'show', 'stash@{0}:app/first'), 'stashed');
  assert.match(reasonOf(Object.assign(new Error('write'), { code: 'ENOSPC' })), /disk is full.*Free some space and retry/);
  assert.match(reasonOf(new Error('fatal: No space left on device')), /disk is full/);
});

test('a clash names both revisions, is tried again with a newer project and never undoes what the person began', async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(work.root, 'app/first', 'ours\n');
  sealWork(work);
  put(root, 'app/first', 'theirs\n');
  git(root, 'commit', '-qam', 'theirs');
  const verify = () => true;
  await assert.rejects(deliverWork(work, { verify }), error => hold(work, error));
  const held = stored(root, work);
  assert.deepEqual([held.conflict.files, held.conflict.ours, held.conflict.theirs], [['app/first'], work.seal.commit, git(root, 'rev-parse', 'HEAD')]);
  const marked = read(work.root, 'app/first');
  put(work.root, 'app/first', 'half resolved\n');
  await assert.rejects(deliverWork(held, { verify }), error => hold(held, error) && /You began to resolve/.test(error.message));
  assert.equal(read(work.root, 'app/first'), 'half resolved\n');
  put(work.root, 'app/first', marked);
  put(root, 'app/first', 'base\n');
  git(root, 'commit', '-qam', 'the project gives way');
  await deliverWork(held, { verify });
  assert.equal(read(root, 'app/first'), 'ours\n');
});
