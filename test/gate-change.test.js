/**
 * What an approval is about: the version before, the version after and the difference, each with an address that answers
 * the same text later. Real store, real routes, real files and a real Git repository.
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import express from 'express';
import Ajv from 'ajv';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VisionStore } from '../server/vision-store.js';
import { beforeWords } from '../src/lib/gateChange.js';
import { gateChange, gateVersion } from '../server/gate-change.js';
import { VisionServer } from '../server/vision-server.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { isolatedGitEnv } from './helpers/git-sandbox.js';

const FILE = 'docs/plan.md';
const ONE = '# Plan\nfirst line\nsame line\n';
const TWO = '# Plan\nsecond line\nsame line\nadded line\n';
const THREE = '# Plan\nthird line\n';
const contract = JSON.parse(readFileSync(new URL('../docs/features/COMP-ROOM-REVIEW/gate-change-contract.json', import.meta.url), 'utf8'));
const ajv = new Ajv({ allErrors: true });
ajv.addSchema(contract);
function meets(part, body) {
  const check = ajv.getSchema(`${contract.$id}#/definitions/${part}`);
  assert.ok(check(body), JSON.stringify(check.errors));
  return body;
}
let ctx;

async function listen(root) {
  const store = new VisionStore(join(root, '.compose', 'data'));
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast: () => {}, broadcastMessage: () => {}, projectRoot: root });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  return { root, store, server, port: server.address().port, ws: deriveId({ root }).id };
}
const close = (at) => new Promise((done) => at.server.close(done));

beforeEach(async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gate-change-')));
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, '.compose', 'compose.json'), '{}');
  ctx = await listen(root);
});
afterEach(async () => { await close(ctx); rmSync(ctx.root, { recursive: true, force: true }); });

const write = (text, name = FILE) => writeFileSync(join(ctx.root, name), text);
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args],
  { cwd: ctx.root, env: isolatedGitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const commit = (message) => { git('add', 'docs'); git('commit', '-qm', message); return git('rev-parse', 'HEAD'); };
async function http(method, path, body) {
  const res = await fetch(`http://127.0.0.1:${ctx.port}${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const get = async (path) => (await http('GET', path)).body;
const open = async (over = {}) => (await http('POST', '/api/vision/gates', { flowId: 'f', stepId: 'plan_gate', artifact: FILE, ...over })).body;
const change = async (id) => meets('change', await get(`/api/vision/gates/${encodeURIComponent(id)}/change`));
const answer = async (id, outcome = 'approve') => http('POST', `/api/vision/gates/${id}/resolve`,
  { outcome, workspaceId: ctx.ws, reviewVersion: (await get(`/api/vision/gates/${id}`)).reviewVersion });
async function restart() { await close(ctx); ctx = { ...ctx, ...await listen(ctx.root) }; }

// ---------------------------------------------------------------------------
// 1. Where the version before comes from
// ---------------------------------------------------------------------------

test('a changed file Git knows is compared with the commit the project was on', async () => {
  git('init', '-q');
  write(ONE);
  const base = commit('one');
  write(TWO);
  const seen = await change((await open()).id);
  assert.equal(seen.state, 'changed');
  assert.deepEqual([seen.before.source, seen.before.commit, seen.before.text], ['commit', base, ONE]);
  assert.equal(seen.after.text, TWO);
  assert.deepEqual([seen.difference.added, seen.difference.removed], [2, 1]);
  assert.match(seen.difference.patch, /^-first line$/m);
  assert.match(seen.difference.patch, /^\+second line$/m);
});

test('a file that is already committed is compared with the version before that commit', async () => {
  git('init', '-q');
  write(ONE);
  const base = commit('one');
  write(TWO);
  commit('two');
  write('other', 'docs/other.md');
  commit('another file');
  const seen = await change((await open()).id);
  assert.deepEqual([seen.state, seen.before.commit, seen.before.text], ['changed', base, ONE]);
});

test('a file with no earlier version is the first version, with no difference', async () => {
  git('init', '-q');
  write(ONE);
  commit('one');
  write(ONE, 'docs/new.md');
  for (const artifact of [FILE, 'docs/new.md']) {
    const seen = await change((await open({ flowId: artifact.slice(5, 8), artifact })).id);
    assert.deepEqual([seen.state, seen.before, seen.difference, seen.after.text], ['first', null, null, ONE]);
  }
});

test('a copy of the repository that ends at this commit does not call it the first version', async () => {
  git('init', '-q');
  write(ONE); commit('one');
  write(TWO); commit('two');
  writeFileSync(join(ctx.root, '.git', 'shallow'), git('rev-parse', 'HEAD') + '\n');
  assert.equal((await change((await open()).id)).state, 'unknown');
});

test('a document outside Git is compared with the text the earlier gate kept, the one that was answered', async () => {
  write(ONE);
  const first = await open({ itemId: 'i' });
  assert.equal((await change(first.id)).state, 'first');
  write(TWO);
  assert.equal((await answer(first.id, 'revise')).status, 200);
  write(THREE);
  const second = await open({ itemId: 'i', round: 2 });
  const seen = await change(second.id);
  assert.deepEqual([seen.state, seen.before.source, seen.before.text, seen.after.text], ['changed', 'gate', TWO, THREE]);
  assert.equal(seen.before.outcome, 'revise', 'the page must be able to say that the earlier version was sent back, not approved');
  assert.equal(seen.before.at, (await get(`/api/vision/gates/${encodeURIComponent(first.id)}`)).resolvedAt, 'the time it was answered, not asked for');
  const stranger = await open({ itemId: 'other', flowId: 'g' });
  assert.equal((await change(stranger.id)).state, 'first', 'the gate of another item is no earlier version');
});

test('a killed version and a version with no known outcome are never described as approved', async () => {
  write(ONE);
  const first = await open({ itemId: 'stopped' });
  assert.equal((await answer(first.id, 'kill')).status, 200);
  write(TWO);
  const second = await open({ itemId: 'stopped', round: 2 });
  const { before } = await change(second.id);
  assert.equal(before.outcome,'kill');
  assert.match(beforeWords(before),/stopped/);
  assert.doesNotMatch(beforeWords({source:'gate'}),/approv/);
  assert.match(beforeWords({source:'gate',outcome:'approve'}),/approval/);
});

test('a gate from before this was recorded says unknown', async () => {
  write(ONE);
  ctx.store.createGate({ id: 'old:plan_gate:1', flowId: 'old', stepId: 'plan_gate', round: 1, itemId: null, artifact: FILE,
    artifactSnapshot: ONE, status: 'resolved', outcome: 'approve', createdAt: new Date().toISOString() });
  write(TWO);
  const seen = await change('old:plan_gate:1');
  assert.deepEqual([seen.state, seen.before, seen.difference, seen.after.text], ['unknown', null, null, ONE]);
});

test('a gate about no file has nothing to compare, and an unknown gate is not found', async () => {
  const { id } = await open({ artifact: undefined });
  assert.equal((await change(id)).state, 'no_file');
  assert.equal((await http('GET', '/api/vision/gates/none/change')).status, 404);
});

test('a file outside the documents is compared too, and its text is not sent with every gate', async () => {
  git('init', '-q');
  writeFileSync(join(ctx.root, 'spec.yaml'), 'a: 1\n');
  git('add', 'spec.yaml'); git('commit', '-qm', 'one');
  writeFileSync(join(ctx.root, 'spec.yaml'), 'a: 2\n');
  const { id } = await open({ artifact: 'spec.yaml' });
  writeFileSync(join(ctx.root, 'spec.yaml'), 'a: 3\n');
  assert.deepEqual(((c) => [c.before.text, c.after.text])(await change(id)), ['a: 1\n', 'a: 3\n']);
  const page = VisionServer.prototype._stampedState.call({ store: ctx.store, _snapshotRoot: ctx.root });
  for (const sent of [page, await get('/api/vision/gates'), await get('/api/vision/items'), await get(`/api/vision/gates/${id}`)]) {
    assert.doesNotMatch(JSON.stringify(sent), /a: [123]/);
  }
});

// ---------------------------------------------------------------------------
// 2. Fixed addresses
// ---------------------------------------------------------------------------

test('every address answers the same text after a change, an answer and a restart', async () => {
  git('init', '-q');
  write(ONE);
  commit('one');
  write(TWO);
  const { id } = await open();
  const opened = await change(id);
  write(THREE);
  const later = await change(id);
  assert.equal(later.after.text, THREE);
  assert.notEqual(later.after.address, opened.after.address);
  assert.equal((await answer(id)).status, 200);
  write('# Plan\nafter the answer\n');
  commit('later');
  await restart();
  for (const seen of [opened, later]) {
    assert.equal((await get(seen.before.address)).text, ONE);
    assert.equal((await get(seen.after.address)).text, seen.after.text);
    assert.equal((await get(seen.difference.address)).difference.patch, seen.difference.patch);
  }
  const { after } = await change(id);
  assert.deepEqual([opened.after.role, later.after.role, after.role, after.text], ['opened', 'shown', 'answered', THREE], 'an answered gate shows the version that was answered');
  assert.equal((await http('GET', `/api/vision/gates/${id}/versions/${'0'.repeat(64)}`)).status, 404);
});

test('looking at the difference does not change the version an answer has to name', async () => {
  write(ONE);
  const { id } = await open();
  write(TWO);
  const before = (await get(`/api/vision/gates/${id}`)).reviewVersion;
  assert.equal((await change(id)).reviewVersion, before);
  assert.equal((await get(`/api/vision/gates/${id}`)).reviewVersion, before);
});

test('a version before that Git no longer has is said, never replaced', async () => {
  git('init', '-q');
  write(ONE);
  commit('one');
  write(TWO);
  const { id } = await open();
  rmSync(join(ctx.root, '.git'), { recursive: true });
  const seen = await change(id);
  assert.deepEqual([seen.state, seen.before.text, seen.difference, seen.after.text], ['gone', null, null, TWO]);
});

test('a file that went away shows the version the gate was opened with', async () => {
  write(ONE);
  const { id } = await open();
  rmSync(join(ctx.root, FILE));
  assert.deepEqual(((c) => [c.after.text, c.after.now])(await change(id)), [ONE, false]);
});

// ---------------------------------------------------------------------------
// 3. The item route, the writer without a server, the phone
// ---------------------------------------------------------------------------

test('the artifacts of an item name base, head and the difference of its files', async () => {
  git('init', '-q');
  write(ONE);
  const base = commit('one');
  write(TWO);
  const item = ctx.store.createItem({ type: 'feature', title: 'F' });
  ctx.store.items.get(item.id).lifecycle = { featureCode: 'F-1', currentPhase: 'plan' };
  mkdirSync(join(ctx.root, 'docs', 'features', 'F-1'), { recursive: true });
  const { id } = await open({ itemId: item.id });
  const { status, body } = await http('GET', `/api/vision/items/${item.id}/artifacts`);
  assert.equal(status, 200);
  assert.ok(body.artifacts, 'the assessment stays');
  assert.equal(body.changes.length, 1);
  const [row] = body.changes;
  meets('itemChange', row);
  meets('recorded', ctx.store.gates.get(id).artifactVersions);
  assert.deepEqual([row.gateId, row.file, row.state, row.before.commit], [id, FILE, 'changed', base]);
  assert.deepEqual([row.difference.added, row.difference.removed], [2, 1]);
  assert.equal(meets('text', await get(row.before.address)).text, ONE);
  assert.equal((await get(row.after.address)).text, TWO);
});

test('a gate opened and answered with no service records the same', async () => {
  git('init', '-q');
  write(ONE);
  const base = commit('one');
  write(TWO);
  const writer = new VisionWriter(join(ctx.root, '.compose', 'data'), { port: ctx.port, workspaceId: ctx.ws });
  writer._serverAvailable = async () => false;
  const id = await writer.createGate('f', 'plan_gate', null, { artifact: FILE });
  write(THREE);
  await writer.resolveGate(id, 'approve');
  await restart();
  const seen = await change(id);
  assert.deepEqual([seen.state, seen.before.commit, seen.after.text], ['changed', base, THREE]);
});

test('a file that may hold keys and is no document gives no text, and none is stored (the phone: phone-secret-files.test.js)', async () => {
  writeFileSync(join(ctx.root, '.env.local'), 'NAME=made-up key');
  const { id } = await open({ artifact: '.env.local' });
  const seen = await change(id);
  assert.deepEqual([seen.state, seen.file, seen.after], ['withheld', null, null]);
  assert.doesNotMatch(readFileSync(join(ctx.root, '.compose', 'data', 'vision-state.json'), 'utf8'), /made-up key/);
});

// COMP-V2-ACCEPTANCE-FIXES-1 F-1: an earlier version kept such texts and marked them. The file is ordinary again by now.
test('a text an earlier version kept and marked goes to no phone: under its address, as a difference, as the version before of a later gate', async () => {
  const text = 'kept by an earlier version\n', hash = createHash('sha256').update(text).digest('hex');
  write(ONE);
  const { id } = await open();
  const gate = ctx.store.gates.get(id);
  gate.artifactTexts = { [hash]: { text, at: gate.createdAt, keys: true } };
  gate.artifactVersions = { ...gate.artifactVersions, answered: hash };
  gate.status = 'resolved';
  const later = { ...gate, id: 'later', status: 'pending', artifactTexts: undefined, artifactVersions: { opened: gate.artifactVersions.opened, before: { source: 'gate', gate: id, version: hash, at: gate.createdAt } } };
  ctx.store.gates.set('later', later);
  const seen = (forPhone) => [gateVersion(ctx.store, gate, ctx.root, hash, forPhone), gateVersion(ctx.store, later, ctx.root, hash, forPhone),
    gateChange(ctx.store, gate, ctx.root, { to: hash, forPhone }), gateChange(ctx.store, later, ctx.root, { forPhone })].map((said) => JSON.stringify(said).includes('kept by an earlier'));
  assert.deepEqual(seen(true), [false, false, false, false], 'the phone');
  assert.deepEqual(seen(false), [true, true, true, true], 'the computer it was kept for');
  const shown = gateChange(ctx.store, gate, ctx.root, { forPhone: true });
  assert.deepEqual([shown.state, shown.reason], ['withheld', 'This file may hold keys, so it opens only on the computer.']);
});

test('a document that may hold keys is never copied into the gate: not opened, looked at, changed, answered or without a service', async () => {
  const [first, later] = ['MADE_UP_KEY=one-for-this-test\n', 'MADE_UP_KEY=two-for-this-test\n'];
  const clean = (text, when) => assert.doesNotMatch(text, /for-this-test/, when);
  const stored = () => readFileSync(join(ctx.root, '.compose', 'data', 'vision-state.json'), 'utf8');
  writeFileSync(join(ctx.root, '.env.local'), first);
  symlinkSync('../.env.local', join(ctx.root, 'docs', 'plain.md'));

  const { id, ...made } = await open({ artifact: 'docs/plain.md' });
  assert.deepEqual([made.artifact, made.artifactSnapshot, made.artifactHoldsKeys], ['docs/plain.md', null, true]);
  clean(JSON.stringify(made), 'the answer'); clean(stored(), 'opened');
  const seen = await change(id);
  assert.deepEqual([seen.state, seen.after], ['withheld', null]);
  assert.ok(seen.reason, 'the reader is told why');

  writeFileSync(join(ctx.root, '.env.local'), later);
  const waiting = await get('/api/vision/gates/' + id);
  assert.equal(waiting.artifactChange, 'changed');
  clean(JSON.stringify([waiting, await change(id)]), 'changed'); clean(stored(), 'looked at');
  assert.equal((await answer(id)).status, 200);
  clean(JSON.stringify([await get('/api/vision/gates?status=all'), await change(id)]), 'answered'); clean(stored(), 'answered');

  await close(ctx);
  const writer = new VisionWriter(join(ctx.root, '.compose', 'data'), { port: ctx.port, workspaceId: ctx.ws });
  const direct = await writer.createGate('g', 'plan_gate', null, { artifact: 'docs/plain.md' });
  clean(stored(), 'opened with no service');
  writeFileSync(join(ctx.root, '.env.local'), first);
  await writer.resolveGate(direct, 'approve');
  clean(stored(), 'answered with no service');
  ctx = { ...ctx, ...await listen(ctx.root) };
});
