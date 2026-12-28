/** The reading side of the private build folders, with real Git and real folders. */
import './helpers/git-env-scrub.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import express from 'express';
import { checkpoint } from '../lib/build-work/record.js';
import { sealWork } from '../lib/build-work/seal.js';
import { deliverWork } from '../lib/build-work/deliver.js';
import { cleanupWork } from '../lib/build-work/recovery.js';
import { attachBuildWorkReadRoutes, readBuildWork, readBuildWorkSizes, readWorkContents, readWorkStart } from '../server/build-work-read.js';
import { claimBuildStart } from '../lib/build-start-claim.js';
import { fixtureWork, git, project, put } from './helpers/build-work.js';

const receiptOf = (root, work) => join(root, '.compose/data/build-work', work.id + '.json');
const only = (root) => { const rows = readBuildWork(root); assert.equal(rows.length, 1); return rows[0]; };

test('a kept build shows phase and result as two things, and may be merged only when its run ended well', (t) => {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(work.root, 'app/new file', 'made here\n');
  checkpoint(work, 'retained', { status: 'failed', reason: 'The tests failed.' });
  let row = only(root);
  assert.equal(row.phase, 'retained');
  assert.equal(row.result, 'failed');
  assert.equal(row.reason, 'The tests failed.');
  assert.equal(row.branch, 'main');
  assert.equal(row.folder, true);
  assert.match(row.refused.integrate, /did not end well/);
  assert.equal(row.refused.discard, null);
  assert.deepEqual(readWorkContents(root, work.id).files, ['app/new file']);

  sealWork(work);
  checkpoint(work, 'retained', { status: 'complete', ready: { at: new Date().toISOString() }, reason: 'Keep your drafts in other.' });
  row = only(root);
  assert.deepEqual(row.refused, { integrate: null, discard: null });
  assert.deepEqual(row.seal.files, ['app/new file']);
  assert.equal(row.delivery, null, 'a complete run whose work is not merged is not shown as merged');
});

test('a merged build keeps its proof after the clean-up and offers no action', async (t) => {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(work.root, 'app/first', 'changed\n');
  sealWork(work);
  await deliverWork(work);
  let row = only(root);
  assert.equal(row.delivery.commit, git(root, 'rev-parse', 'HEAD'));
  assert.equal(row.result, null, 'a merge says nothing about the result of the attempt');
  assert.match(row.refused.integrate, /already merged/);
  assert.match(row.refused.discard, /already merged/);
  await cleanupWork(work);
  row = only(root);
  assert.equal(row.phase, 'removed');
  assert.equal(row.folder, false);
  assert.deepEqual(row.delivery.files, ['app/first']);
  assert.deepEqual((await readBuildWorkSizes(root)).sizes, {});
});

test('a live build blocks the actions on every folder of its code, and only the newest one is the live one', (t) => {
  const root = project(t);
  const old = fixtureWork(t, root);
  put(old.root, 'app/first', 'old\n');
  sealWork(old);
  checkpoint(old, 'retained', { ready: { at: 'x' }, createdAt: '2026-01-01T00:00:00.000Z' });
  const current = fixtureWork(t, root);
  assert.equal(readBuildWork(root).find((row) => row.id === current.id).interrupted, true, 'no program is behind it');
  const release = claimBuildStart(root, 'TEST-1', 'feature');
  const rows = readBuildWork(root);
  const [now, before] = [rows.find((row) => row.id === current.id), rows.find((row) => row.id === old.id)];
  assert.deepEqual([now.live, now.interrupted, before.live, before.busy], [true, false, false, true]);
  assert.match(before.refused.integrate, /is going on/);
  assert.match(before.refused.discard, /is going on/);
  release();
  assert.equal(readBuildWork(root).find((row) => row.id === old.id).refused.integrate, null);
});

test('an unreadable receipt and a missing folder are said, never left out', async (t) => {
  const root = project(t);
  const work = fixtureWork(t, root);
  sealWork(work);
  checkpoint(work, 'retained', { ready: { at: 'x' }, reason: 'kept' });
  rmSync(dirname(work.root), { recursive: true });
  put(root, '.compose/data/build-work/broken.json', '{');
  const rows = readBuildWork(root);
  assert.equal(rows.length, 2);
  assert.match(rows.find((row) => row.id === null).refused.discard, /cannot be read/);
  const gone = rows.find((row) => row.id === work.id);
  assert.equal(gone.folder, false);
  assert.match(gone.refused.integrate, /missing/);
  assert.throws(() => readWorkContents(root, work.id));
});

test('a begun merge is never offered for discard; a discarded copy says so', (t) => {
  const root = project(t);
  const work = fixtureWork(t, root);
  checkpoint(work, 'delivering', { incoming: { commit: work.base, previous: work.base, tree: work.base } });
  assert.match(only(root).refused.discard, /merge of this build has begun/);
  checkpoint(work, 'removed', { incoming: null, discarded: { at: '2026-12-27T00:00:00.000Z' } });
  assert.equal(only(root).discarded.at, '2026-12-27T00:00:00.000Z');
  assert.match(only(root).refused.discard, /was discarded/);
});

test('a hold never stops a new try; an unexplained deletion can be finished; a changed document is named', (t) => {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(work.root, 'new.js', '1\n');
  sealWork(work);
  checkpoint(work, 'retained', { ready: { at: 'x' }, hold: { kind: 'commands' }, inputsChanged: [{ file: 'plan.md', now: 'x' }] });
  assert.deepEqual(only(root).refused, { integrate: null, discard: null });
  assert.deepEqual(only(root).inputsChanged, ['plan.md']);
  checkpoint(work, 'removing', { hold: null });
  assert.match(only(root).refused.integrate, /nothing says why/);
  assert.equal(only(root).refused.discard, null);
  checkpoint(work, 'removing', { discarded: { at: 'x' } });
  assert.match(only(root).refused.discard, /being deleted/);
});

test('files a commit hook changed are named, and an item that stays open after its merge says why', async (t) => {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(work.root, 'app/first', 'made here\n');
  put(work.root, '.git/hooks/pre-commit', '#!/bin/sh\necho formatted > app/first && git add app/first\n');
  chmodSync(join(work.root, '.git/hooks/pre-commit'), 0o755);
  sealWork(work);
  assert.deepEqual(only(root).hook, { count: 1, files: ['app/first'], unchecked: true });
  checkpoint(work, 'checked', { hookChanged: null });
  await deliverWork(work);
  assert.deepEqual([only(root).hook.unchecked, only(root).completion], [false, null]);
  checkpoint(work, work.phase, { completion: { held: true, reason: 'The tests were not confirmed.', at: 'x' } });
  assert.deepEqual(only(root).completion, { held: true, reason: 'The tests were not confirmed.' });
});

test('sizes are summed, and reading changes neither receipt nor folder', async (t) => {
  const root = project(t);
  const work = fixtureWork(t, root);
  writeFileSync(join(work.root, 'big'), Buffer.alloc(300_000));
  checkpoint(work, 'retained');
  const before = [readFileSync(receiptOf(root, work), 'utf8'), statSync(work.root).mtimeMs, git(work.root, 'status', '--porcelain')];
  readBuildWork(root);
  readWorkContents(root, work.id);
  const { sizes, bytes, unread } = await readBuildWorkSizes(root);
  assert.ok(sizes[work.id] >= 300_000);
  assert.equal(bytes, sizes[work.id]);
  assert.equal(unread, 0);
  assert.deepEqual([readFileSync(receiptOf(root, work), 'utf8'), statSync(work.root).mtimeMs, git(work.root, 'status', '--porcelain')], before);
});

test('before a start: branch, commit, drafts that stay, local settings by name, kept folders', (t) => {
  const root = project(t);
  put(root, '.gitignore', '.compose/data/\n.env\n');
  git(root, 'commit', '-qam', 'ignore settings');
  put(root, '.env', 'NAME_ONLY=not shown\n');
  put(root, '.env.example', 'NAME_ONLY=\n');
  put(root, 'app/first', 'my edit\n');
  put(root, 'app/draft', 'new\n');
  git(root, 'add', 'app/first');
  const kept = fixtureWork(t, root);
  checkpoint(kept, 'retained');
  const start = readWorkStart(root);
  assert.equal(start.state, 'ready');
  assert.equal(start.branch, 'main');
  assert.equal(start.subject, 'ignore settings');
  assert.equal(start.base, git(root, 'rev-parse', 'HEAD'));
  assert.deepEqual(start.drafts.files, ['.env.example', 'app/draft', 'app/first']);
  assert.equal(start.staged, 1);
  assert.deepEqual(start.settings, ['.env']);
  assert.ok(!JSON.stringify(start).includes('not shown'));
  assert.deepEqual(start.kept.map((row) => row.id), [kept.id]);
});

test('what stops a start is said in words with the next step', (t) => {
  const root = project(t);
  git(root, 'checkout', '-q', '--detach');
  assert.match(readWorkStart(root).why, /No branch is checked out.*Check out/);
  git(root, 'checkout', '-q', 'main');
  put(root, '.git/objects/info/alternates', '/nowhere\n');
  assert.match(readWorkStart(root).why, /borrows its Git objects/);
  const bare = join(root, 'cache', 'empty');
  mkdirSync(bare, { recursive: true });
  git(bare, 'init', '-q');
  assert.match(readWorkStart(bare).why, /Commit the project once/);
});

test('the routes answer with the project of the request; a failure is not an empty list', async (t) => {
  const root = project(t);
  const work = fixtureWork(t, root);
  checkpoint(work, 'retained');
  let where = root;
  const app = express();
  attachBuildWorkReadRoutes(app, { getProject: () => where });
  const server = app.listen(0, '127.0.0.1');
  after(() => server.close());
  await once(server, 'listening');
  const get = async (path) => { const res = await fetch('http://127.0.0.1:' + server.address().port + path); return [res.status, await res.json()]; };
  assert.equal((await get('/api/build/work'))[1].work[0].id, work.id);
  assert.equal((await get('/api/build/work/' + work.id + '/contents'))[0], 200);
  assert.equal((await get('/api/build/work/..%2F..%2Fx/contents'))[0], 409);
  assert.equal((await get('/api/build/work-start'))[1].state, 'ready');
  where = null;
  const [status, body] = await get('/api/build/work');
  assert.equal(status, 503);
  assert.match(body.error, /could not be read/);
});
