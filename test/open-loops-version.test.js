/**
 * open-loops-version.test.js: a question keeps the version it is about and the discussion it refers to, when it is opened and
 * when it is closed (COMP-V2-GAPS-WAVE-1, B-OL1 to 3). Real Git project, routes and store, restart from disk, the real command.
 */
import './helpers/git-env-scrub.js';
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import express from 'express';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { SchemaValidator } from '../server/schema-validator.js';

const CODE = 'LOOP-1';
const BIN = fileURLToPath(new URL('../bin/compose.js', import.meta.url));
const TALK = 'https://example.org/talk/7';
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
let ctx;
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: ctx.root, encoding: 'utf8' }).trim();
const commit = (name, text = name) => { writeFileSync(join(ctx.root, name), text); git('add', '--', name); git('commit', '-qm', name); return git('rev-parse', 'HEAD'); };

async function serve() {
  const store = new VisionStore(ctx.dataDir);
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: ctx.root });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  Object.assign(ctx, { store, server, origin: `http://127.0.0.1:${server.address().port}` });
}
const stop = () => new Promise((done) => { ctx.server.close(done); ctx.server.closeAllConnections(); });
async function call(method, path, body) {
  const res = await fetch(`${ctx.origin}/api/vision/${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() };
}
const loops = () => `items/${ctx.item.id}/loops`;
const ask = (more) => call('POST', loops(), { kind: 'open_question', summary: 'Which store?', ...more });

beforeEach(async () => {
  ctx = { root: realpathSync(mkdtempSync(join(tmpdir(), 'loop-version-'))) };
  ctx.dataDir = join(ctx.root, '.compose', 'data');
  mkdirSync(ctx.dataDir, { recursive: true });
  mkdirSync(join(ctx.root, 'docs/features', CODE), { recursive: true });
  git('init', '-q');
  ctx.first = commit(`docs/features/${CODE}/plan.md`, 'plan one');
  await serve();
  ctx.item = ctx.store.createItem({ type: 'feature', title: 'Questions' });
  await call('POST', `items/${ctx.item.id}/lifecycle/start`, { featureCode: CODE });
});
afterEach(async () => { await stop(); rmSync(ctx.root, { recursive: true, force: true }); });

describe('a question', () => {
  test('keeps version and discussion of opening and of closing, also after a restart', async () => {
    const opened = await ask({ discussion: '/?view=sessions&pane=sessions' });
    assert.equal(opened.status, 201);
    const second = commit(`docs/features/${CODE}/plan.md`, 'plan two');
    const closed = await call('POST', `${loops()}/${opened.body.loop.id}/resolve`, { note: 'The small one.', resolved_by: 'Kim', discussion: TALK });
    assert.equal(closed.status, 200);

    await stop();
    await serve();
    const { body } = await call('GET', `${loops()}?includeResolved=true`);
    const [loop] = body.loops;
    assert.deepEqual(loop.version, { commit: ctx.first, uncommitted: false, plan: sha256('plan one') });
    assert.equal(loop.discussion, '/?view=sessions&pane=sessions');
    assert.deepEqual(loop.resolution.version, { commit: second, uncommitted: false, plan: sha256('plan two') });
    assert.equal(loop.resolution.discussion, TALK);
    assert.equal(loop.resolution.note, 'The small one.');
    assert.equal(loop.resolution.resolved_by, 'Kim (name not verified)');
    assert.ok(loop.resolution.resolved_at);
    assert.deepEqual(new SchemaValidator().validate('OpenLoop', loop).errors ?? [], []);
    assert.equal((await call('POST', `${loops()}/${loop.id}/resolve`, { note: 'again' })).status, 400, 'closing twice is refused');
  });

  test('a version in the request is not believed, and no discussion stays no discussion', async () => {
    const { body } = await ask({ version: { commit: 'f'.repeat(40) } });
    assert.equal(body.loop.version.commit, ctx.first);
    assert.equal('discussion' in body.loop, false);
  });

  test('a discussion that is no web address is refused and nothing is written', async () => {
    for (const discussion of ['javascript:alert(1)', '//evil.example', '/\\evil.example', 'see chat', 'https://user:pw@example.org/', 'ftp://example.org/x', 7, `https://example.org/${'x'.repeat(2100)}`]) {
      assert.equal((await ask({ discussion })).status, 400, String(discussion).slice(0, 40));
    }
    assert.deepEqual((await call('GET', loops())).body.loops, []);
    const { body } = await ask();
    assert.equal((await call('POST', `${loops()}/${body.loop.id}/resolve`, { note: 'done', discussion: 'data:text/html,x' })).status, 400);
    assert.equal((await call('GET', loops())).body.loops[0].resolution, null);
  });

  test('closing it answers no gate', async () => {
    ctx.store.createGate({ id: 'gate-1', itemId: ctx.item.id, flowId: 'flow', stepId: 'plan_review', status: 'pending', createdAt: new Date().toISOString() });
    const { body } = await ask();
    const gates = () => ctx.store.getPendingGates(ctx.item.id).map(({ id, status, outcome, resolvedAt }) => ({ id, status, outcome, resolvedAt }));
    const before = gates();
    assert.equal(before.length, 1);
    await call('POST', `${loops()}/${body.loop.id}/resolve`, { note: 'approved, go on' });
    assert.deepEqual(gates(), before);
  });

  test('the command passes the discussion on and prints the version', async () => {
    const run = (...args) => promisify(execFile)(process.execPath, [BIN, 'loops', ...args, '--feature', CODE], { cwd: ctx.root, env: { ...process.env, COMPOSE_URL: ctx.origin } });
    await run('add', '--kind', 'open_question', '--summary', 'By command', '--discussion', TALK);
    const [loop] = (await call('GET', loops())).body.loops;
    assert.equal(loop.discussion, TALK);
    await run('resolve', loop.id, '--note', 'ok', '--discussion', TALK);
    const { stdout } = await run('list', '--include-resolved');
    assert.match(stdout, new RegExp(`opened about version ${ctx.first.slice(0, 7)}.*${TALK}`));
    assert.match(stdout, new RegExp(`closed about version ${ctx.first.slice(0, 7)}`));
  });
});
