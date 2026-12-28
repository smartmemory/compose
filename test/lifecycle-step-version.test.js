/**
 * lifecycle-step-version.test.js: every step of a feature's history keeps the version it is about (COMP-V2-GAPS-WAVE-1, B-LC1).
 * A real temporary Git project, the real routes and store, and a restart from the file on disk.
 */
import './helpers/git-env-scrub.js';
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import express from 'express';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { SchemaValidator } from '../server/schema-validator.js';

const CODE = 'VERS-1';
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

let ctx;
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: ctx.root, encoding: 'utf8' }).trim();
const commit = (name) => { writeFileSync(join(ctx.root, name), name); git('add', name); git('commit', '-qm', name); return git('rev-parse', 'HEAD'); };
const plan = (text) => { const dir = join(ctx.root, 'docs/features', CODE); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'plan.md'), text); };

async function serve() {
  const store = new VisionStore(ctx.dataDir);
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: ctx.root });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  Object.assign(ctx, { store, server, base: `http://127.0.0.1:${server.address().port}/api/vision/items` });
}
const stop = () => new Promise((done) => ctx.server.close(done));
async function call(method, path, body) {
  const res = await fetch(`${ctx.base}/${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() };
}

beforeEach(async () => {
  ctx = { root: realpathSync(mkdtempSync(join(tmpdir(), 'step-version-'))) };
  ctx.dataDir = join(ctx.root, '.compose', 'data');
  mkdirSync(ctx.dataDir, { recursive: true });
  await serve();
  ctx.item = ctx.store.createItem({ type: 'feature', title: 'Versions' });
});
afterEach(async () => { await stop(); rmSync(ctx.root, { recursive: true, force: true }); });

describe('the version of a step', () => {
  test('is stored when the step is written, survives a restart, and an old step stays about the old version', async () => {
    git('init', '-q');
    const first = commit('a.txt');
    plan('plan one');
    git('add', 'docs'); git('commit', '-qm', 'plan');
    const second = git('rev-parse', 'HEAD');
    assert.notEqual(first, second);
    assert.equal((await call('POST', `${ctx.item.id}/lifecycle/start`, { featureCode: CODE })).status, 200);

    plan('plan two'); // not committed
    assert.equal((await call('POST', `${ctx.item.id}/lifecycle/advance`, { targetPhase: 'blueprint', outcome: 'reviewed' })).status, 200);
    git('add', 'docs'); git('commit', '-qm', 'plan two');
    const third = commit('b.txt');

    await stop();
    await serve();
    const { body } = await call('GET', `${ctx.item.id}/lifecycle`);
    assert.deepEqual(body.phaseHistory.map((h) => h.version), [
      { commit: second, uncommitted: false, plan: sha256('plan one') },
      { commit: second, uncommitted: true, plan: sha256('plan two') },
    ]);
    assert.equal(body.phaseHistory[1].outcome, 'reviewed');
    assert.deepEqual(body.currentVersion, { commit: third, uncommitted: false, plan: sha256('plan two') });
    assert.equal('currentVersion' in ctx.store.items.get(ctx.item.id).lifecycle, false, 'the current version is read, not stored');
    const entry = new SchemaValidator(fileURLToPath(new URL('../contracts/lifecycle-backfill.schema.json', import.meta.url))).validate('StoredHistoryEntry', body.phaseHistory[0]);
    assert.deepEqual(entry.errors ?? [], []);
  });

  test('is unknown, not made up, where there is no Git and no plan', async () => {
    await call('POST', `${ctx.item.id}/lifecycle/start`, { featureCode: CODE });
    const { body } = await call('GET', `${ctx.item.id}/lifecycle`);
    assert.deepEqual(body.phaseHistory[0].version, { commit: null, uncommitted: null, plan: null });
  });

  test('an old step without a version is returned as it is, also after a restart', async () => {
    git('init', '-q'); commit('a.txt');
    await call('POST', `${ctx.item.id}/lifecycle/start`, { featureCode: CODE });
    const lifecycle = structuredClone(ctx.store.items.get(ctx.item.id).lifecycle);
    delete lifecycle.phaseHistory[0].version;
    ctx.store.updateLifecycle(ctx.item.id, lifecycle);
    await stop();
    await serve();
    await call('POST', `${ctx.item.id}/lifecycle/advance`, { targetPhase: 'blueprint' });
    const { body } = await call('GET', `${ctx.item.id}/lifecycle`);
    assert.equal('version' in body.phaseHistory[0], false);
    assert.match(body.phaseHistory[1].version.commit, /^[0-9a-f]{40}$/);
  });

  test('stopping a feature keeps it too', async () => {
    git('init', '-q');
    const sha = commit('a.txt');
    await call('POST', `${ctx.item.id}/lifecycle/start`, { featureCode: CODE });
    await call('POST', `${ctx.item.id}/lifecycle/kill`, { reason: 'no longer needed' });
    const { body } = await call('GET', `${ctx.item.id}/lifecycle`);
    assert.equal(body.phaseHistory.at(-1).to, 'killed');
    assert.equal(body.phaseHistory.at(-1).version.commit, sha);
  });
});

describe('workVersion', () => {
  test('a named commit is the version; one that does not exist is unknown', async () => {
    const { workVersion } = await import('../server/work-version.js');
    git('init', '-q');
    const first = commit('a.txt');
    commit('b.txt');
    assert.equal(workVersion(ctx.root, CODE, { named: first.slice(0, 10) }).commit, first);
    assert.equal(workVersion(ctx.root, CODE, { named: 'f'.repeat(40) }).commit, null);
    assert.equal(workVersion(ctx.root, CODE, { named: '--all' }).commit, null);
    assert.equal(workVersion(ctx.root, CODE).repo, undefined);
  });
  test('a feature code cannot name a file outside the feature folder', async () => {
    const { workVersion } = await import('../server/work-version.js');
    writeFileSync(join(ctx.root, 'plan.md'), 'outside');
    assert.equal(workVersion(ctx.root, '../..').plan, null);
  });
});
