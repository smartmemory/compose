/**
 * release-hold.test.js: a feature on a release hold is not started, whoever asks (C9-G04-1): the check of the page, a start by
 * a request, a retry, its preview, GSD, the item, "Build all" (its list and the sweep) and the command line. A run that has
 * begun may go on. Both kinds of project: records in feature.json and a shared (enrolled) roadmap.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { attachBuildRoutes } from '../server/build-routes.js';
import { planBuildAll } from '../lib/build-all-plan.js';
import { runBuildAll } from '../lib/build-all.js';
import { runBuild } from '../lib/build.js';
import { runGsd } from '../lib/gsd.js';
import { refuseNotHere } from '../lib/item-place.js';
import { refuseOnReleaseHold, releaseHolds } from '../lib/release-hold.js';
import { enroll, prepareEnrollment } from '../lib/roadmap-enrollment.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';

const TOKEN = 'release-hold', HELD = /RH-2 is on release hold\. .*Nothing was started/;
const write = (path, value) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value)); };

function project(t, release = 'hold') {
  const root = mkdtempSync(join(tmpdir(), 'release-hold-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  write(join(root, '.compose/compose.json'), { capabilities: { stratum: false } });
  const set = (code, more = {}) => write(join(root, 'docs/features', code, 'feature.json'), { code, title: `Title of ${code}`, description: `About ${code}`, status: 'PLANNED', ...more });
  set('RH-1');
  set('RH-2', { planningFactors: { version: 1, release } });
  set('RH-3', { depends_on: ['RH-2'] });
  write(join(root, 'ROADMAP.md'), `# Roadmap\n\n${['RH-1', 'RH-2', 'RH-3'].map((code) => `### ${code} — About ${code}\n**Status:** PLANNED\n`).join('\n')}`);
  return { root, set };
}

async function serve(t, root) {
  const saved = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = TOKEN;
  const data = join(root, '.compose/data');
  mkdirSync(data, { recursive: true });
  const store = new VisionStore(data), built = [], app = express();
  app.use(express.json());
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root });
  const run = async (code) => { built.push(code); return { ok: true }; };
  attachBuildRoutes(app, { runBuild: run, runGsd: run, previewRetry: async () => ({ state: 'ready', digest: 'd' }), getTargetRoot: () => root, getDataDir: () => data });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  t.after(() => { server.close(); if (saved === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = saved; });
  const send = async (path, body) => (await fetch(`http://127.0.0.1:${server.address().port}${path}`,
    body && { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-compose-token': TOKEN }, body: JSON.stringify(body) })).json();
  return { store, built, send, data };
}

test('every start of the page and of a request is refused with the hold as the reason', async (t) => {
  const { root, set } = project(t), { store, built, send, data } = await serve(t, root);
  const check = await send('/api/build/feature-check?featureCode=RH-2');
  assert.equal(check.state, 'held');
  assert.match(check.why, HELD);
  for (const mode of ['feature', 'bug']) assert.match((await send('/api/build/start', { featureCode: 'RH-2', mode })).error, HELD);
  const item = store.createItem({ type: 'feature', title: 'Two' });
  assert.match((await send(`/api/vision/items/${item.id}/lifecycle/start`, { featureCode: 'RH-2' })).error, HELD);

  write(join(root, 'docs/features/RH-2/blueprint.md'), '# Plan\n');
  assert.match((await send('/api/build/start', { featureCode: 'RH-2', mode: 'gsd' })).error, HELD);

  const past = { featureCode: 'RH-2', mode: 'feature', status: 'failed', completedAt: '2026-12-26T01:00:00.000Z', flowId: null, workflow: 'build' };
  write(join(data, 'build-history.json'), [past]);
  writeFileSync(join(data, 'build-history.jsonl'), `${JSON.stringify(past)}\n`);
  assert.deepEqual(built, []);

  // Set to clear, it starts.
  set('RH-2', { planningFactors: { version: 1, release: 'clear' } });
  assert.equal((await send('/api/build/feature-check?featureCode=RH-2')).state, 'ready');
  await send('/api/build/start', { featureCode: 'RH-2', mode: 'feature' });
  assert.deepEqual(built, ['RH-2']);
});

test('"Build all" leaves it out with its reason, and what waits for it too', (t) => {
  const { root } = project(t);
  const { order, leftOut } = planBuildAll({ cwd: root });
  assert.deepEqual(order.map((row) => row.code), ['RH-1']);
  assert.deepEqual(leftOut.map((row) => [row.code, row.why]), [['RH-2', 'on release hold'], ['RH-3', 'waits for RH-2 (on release hold)']]);
});

test('"Build all" with nothing but a held feature starts nothing', async (t) => {
  const { root } = project(t);
  assert.deepEqual((await runBuildAll({ cwd: root, features: ['RH-2'] })).built, []);
});

test('the command line, a retry and GSD are refused before anything runs', async (t) => {
  const { root } = project(t);
  const refused = (start) => assert.rejects(start, (error) => error.code === 'RELEASE_HOLD' && HELD.test(error.message));
  await refused(runBuild('RH-2', { cwd: root }));
  await refused(runBuild('RH-2', { cwd: root, mode: 'bug', description: 'x' }));
  await refused(runBuild('RH-2', { cwd: root, retryOf: { completedAt: 'x', flowId: null } }));
  await refused(runGsd('RH-2', { cwd: root }));
  // Asked to go on, but its start never became a run.
  await refused(runBuild('RH-2', { cwd: root, resume: true }));
  write(join(root, '.compose/data/active-build.json'), { featureCode: 'RH-2', status: 'running', flowId: null, mode: 'feature' });
  await refused(runBuild('RH-2', { cwd: root, resume: true }));
});

test('a run that has begun goes on, one that ended or never began does not', (t) => {
  const { root } = project(t);
  const ask = (active, how) => () => refuseOnReleaseHold(root, 'RH-2', active && { featureCode: 'RH-2', flowId: 'run-1', ...active }, how);
  for (const status of ['running', 'waiting_gate', 'interrupted']) assert.doesNotThrow(ask({ status }), status);
  assert.doesNotThrow(ask({ status: 'failed' }, { resume: true }));
  assert.doesNotThrow(ask(null, { resumeFlowId: 'run-1' }));
  for (const status of ['complete', 'aborted', 'killed', 'failed']) assert.throws(ask({ status }), HELD, status);
  assert.throws(ask({ status: 'running' }, { retryOf: {} }), HELD);
  assert.throws(ask({ status: 'running' }, { fresh: true }), HELD);
  assert.throws(ask({ status: 'running', featureCode: 'RH-1' }), HELD);
});

test('in a shared (enrolled) roadmap the hold is read from the record there', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'release-hold-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  write(join(root, '.compose/compose.json'), { paths: { roadmap: 'docs/ROADMAP.md' } });
  write(join(root, 'docs/ROADMAP.md'), '### RH-1 — One\n**Status:** PLANNED\n\n### RH-2 — Two\n**Status:** PLANNED\n');
  for (const [code, more] of [['RH-1', {}], ['RH-2', { planningFactors: { version: 1, release: 'hold' } }]]) {
    write(join(root, 'docs/features', code, 'feature.json'), { code, level: 'feature', status: 'PLANNED', description: code, links: [], ...more });
  }
  const review = { decisions: { sourceRevision: capture(root).data.revision, links: [] }, work: [] };
  enroll(root, review, prepareEnrollment(root, review).receipt.digest);
  const held = releaseHolds(root);
  assert.deepEqual([held('RH-1'), held('RH-2')], [false, true]);
  assert.throws(() => refuseOnReleaseHold(root, 'RH-2', null), HELD);
});

test('with several products the hold stands, also when another listed product has no folder', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'release-hold-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  write(join(root, '.compose/compose.json'), { version: 1 });
  write(join(root, '.compose/roadmap-portfolio.json'), { version: 1, products: [{ id: 'one', name: 'One', root: 'one' }, { id: 'gone', name: 'Gone', root: 'gone' }] });
  write(join(root, 'one/docs/features/RH-2/feature.json'), { code: 'RH-2', description: 'Two', level: 'feature', status: 'PLANNED', planningFactors: { version: 1, release: 'hold' }, links: [] });
  write(join(root, 'one/docs/features/RH-4/feature.json'), { code: 'RH-4', description: 'Four', level: 'feature', status: 'PLANNED', links: [] });
  assert.throws(() => refuseOnReleaseHold(root, 'RH-2', null), HELD);
  const warned = t.mock.method(console, 'warn', () => {});
  const asked = (code) => { warned.mock.resetCalls(); refuseOnReleaseHold(root, code, null); return warned.mock.calls.map((c) => c.arguments[0]).join('\n'); };
  assert.equal(asked('RH-4'), '', 'its own record is there and has no hold');
  // The other way round: the folder that is missing may be the one that holds it. Nobody can tell, and that is said.
  assert.throws(() => releaseHolds(root)('RH-9'), /Gone/);
  assert.match(asked('RH-9'), /whether RH-9 is on release hold could not be read.*Gone/);
  // The same for an item that was dropped for good: another missing folder does not open it again.
  const sum = 'a'.repeat(64), enrollment = { project: 'one', workspace: 'ws', revision: sum, digest: sum, evidence: sum };
  write(join(root, '.compose/roadmap-portfolio.json'), { version: 1, enrollment, products: [{ id: 'one', name: 'One', root: 'one' }, { id: 'gone', name: 'Gone', root: 'gone' }] });
  write(join(root, 'one/docs/features/RH-5/feature.json'), { code: 'RH-5', description: 'Five', level: 'feature', status: 'KILLED', links: [] });
  assert.throws(() => refuseNotHere(root, 'RH-5'), /RH-5 is dropped from the plan/);
  warned.mock.resetCalls();
  refuseNotHere(root, 'RH-9');
  assert.match(warned.mock.calls.map((c) => c.arguments.join(' ')).join(), /whether RH-9 was dropped.*Gone/);
});
