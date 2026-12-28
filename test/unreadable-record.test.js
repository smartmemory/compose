/**
 * unreadable-record.test.js: "there is no record" and "the record cannot be read" are two answers (C9-G12-7).
 * With a feature.json nobody can read no build starts, at no door, and no writer puts another record in its place.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { attachBuildRoutes } from '../server/build-routes.js';
import { planBuildAll } from '../lib/build-all-plan.js';
import { runBuildAll } from '../lib/build-all.js';
import { runBuild } from '../lib/build.js';
import { runGsd } from '../lib/gsd.js';
import { applyFrontTriage } from '../lib/lane-gate.js';
import { writeFeature } from '../lib/feature-json.js';
import { addRoadmapEntry } from '../lib/feature-writer.js';
import { migrateRoadmap } from '../lib/migrate-roadmap.js';
import { getProvider } from '../lib/feature-writer.js';

const TOKEN = 'unreadable-record', FILE = 'docs/features/UR-2/feature.json';
const SAID = /docs\/features\/UR-2\/feature\.json is not valid JSON/;
const write = (path, value) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value)); };
const DAMAGE = {
  'merge marks': '{\n<<<<<<< HEAD\n  "code": "UR-2",\n  "description": "Mine"\n=======\n  "code": "UR-2",\n  "description": "Theirs"\n>>>>>>> side\n}\n',
  'a trailing comma': '{\n  "code": "UR-2",\n  "description": "Adds two numbers",\n  "status": "COMPLETE",\n}\n',
  'an empty file': '',
};

function project(t, damage = DAMAGE['a trailing comma']) {
  const root = mkdtempSync(join(tmpdir(), 'unreadable-record-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  write(join(root, '.compose/compose.json'), { capabilities: { stratum: false } });
  for (const [code, more] of [['UR-1', {}], ['UR-3', { depends_on: ['UR-2'] }]]) {
    write(join(root, 'docs/features', code, 'feature.json'), { code, description: `About ${code}`, status: 'PLANNED', ...more });
  }
  write(join(root, FILE), damage);
  write(join(root, 'ROADMAP.md'), `# Roadmap\n\n${['UR-1', 'UR-2', 'UR-3'].map((code) => `### ${code} — About ${code}\n**Status:** PLANNED\n`).join('\n')}`);
  return { root, same: () => assert.equal(readFileSync(join(root, FILE), 'utf8'), damage, 'the file is byte for byte what it was') };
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
  const send = async (path, body) => {
    const answer = await fetch(`http://127.0.0.1:${server.address().port}${path}`,
      body && { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-compose-token': TOKEN }, body: JSON.stringify(body) });
    return { status: answer.status, ...(await answer.json()) };
  };
  return { store, built, send, data };
}

for (const [name, damage] of Object.entries(DAMAGE)) {
  test(`the terminal, a fix, a plan, a retry, a resume and GSD refuse ${name}`, async (t) => {
    const { root, same } = project(t, damage);
    const refused = (start) => assert.rejects(start, (error) => error.code === 'FEATURE_RECORD_UNREADABLE' && SAID.test(error.message) && /Refusing to start/.test(error.message));
    await refused(runBuild('UR-2', { cwd: root }));
    await refused(runBuild('UR-2', { cwd: root, skipTriage: true }));
    await refused(runBuild('UR-2', { cwd: root, mode: 'bug', description: 'x' }));
    await refused(runBuild('UR-2', { cwd: root, mode: 'plan', description: 'x' }));
    await refused(runBuild('UR-2', { cwd: root, retryOf: { completedAt: 'x', flowId: null } }));
    write(join(root, '.compose/data/active-build.json'), { featureCode: 'UR-2', status: 'running', flowId: 'f1', mode: 'feature' });
    await refused(runBuild('UR-2', { cwd: root, resume: true, resumeFlowId: 'f1' }));
    await refused(runGsd('UR-2', { cwd: root }));
    await refused(runGsd('UR-2', { cwd: root, resume: true }));
    same();
  });
}

test('the page and a request are refused with the file and the reason', async (t) => {
  const { root, same } = project(t), { store, built, send } = await serve(t, root);
  const check = await send('/api/build/feature-check?featureCode=UR-2');
  assert.equal(check.state, 'held');
  assert.match(check.why, SAID);
  for (const mode of ['feature', 'bug', 'gsd']) {
    const start = await send('/api/build/start', { featureCode: 'UR-2', mode });
    assert.equal(start.status, 409, mode);
    assert.match(start.error, SAID, mode);
  }
  const item = store.createItem({ type: 'feature', title: 'Two' });
  assert.match((await send(`/api/vision/items/${item.id}/lifecycle/start`, { featureCode: 'UR-2' })).error, SAID);
  assert.deepEqual(built, []);
  same();
});

test('"Build all" leaves it out with the reason, and what waits for it too', async (t) => {
  const { root, same } = project(t);
  const { order, leftOut } = planBuildAll({ cwd: root });
  assert.deepEqual(order.map((row) => row.code), ['UR-1']);
  assert.match(leftOut.find((row) => row.code === 'UR-2').why, SAID);
  assert.match(leftOut.find((row) => row.code === 'UR-3').why, /waits for UR-2/);
  assert.deepEqual((await runBuildAll({ cwd: root, features: ['UR-2'] })).built, []);
  same();
});

test('no writer puts another record in its place', async (t) => {
  const { root, same } = project(t);
  const provider = await getProvider(root);
  const refused = (error) => error.code === 'FEATURE_RECORD_UNREADABLE' && SAID.test(error.message);
  const next = { code: 'UR-2', description: 'New', status: 'PLANNED' };
  assert.throws(() => writeFeature(root, next), refused);
  assert.throws(() => writeFeature(root, next, 'docs/features', { validate: false }), refused);
  await assert.rejects(provider.createFeature('UR-2', next), refused);
  await assert.rejects(provider.putFeature('UR-2', next), refused);
  await assert.rejects(provider.persistFeatureRaw('UR-2', next), refused);
  await assert.rejects(applyFrontTriage({ featureCode: 'UR-2', provider, cachedFeature: null, cwd: root, featuresDir: 'docs/features' }), refused);
  await assert.rejects(addRoadmapEntry(root, { code: 'UR-2', description: 'New', phase: 'Backlog' }));
  same();
});

test('a migration leaves it as it is, names it, and brings the others over', (t) => {
  const { root, same } = project(t);
  write(join(root, 'ROADMAP.md'), '# Roadmap\n\n## Phase 1\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n| 1 | UR-2 | Two | PLANNED |\n| 2 | UR-9 | Nine | PLANNED |\n');
  for (const overwrite of [false, true]) {
    const result = migrateRoadmap(root, { overwrite });
    assert.match(result.unreadable.join(), SAID);
    assert.ok(!result.created.includes('UR-2') && !result.updated.includes('UR-2'));
  }
  assert.ok(existsSync(join(root, 'docs/features/UR-9/feature.json')));
  same();
});

test('a record that lacks a needed field is not replaced either, and a good one is written as before', (t) => {
  const { root } = project(t, JSON.stringify({ code: 'UR-2', description: 'Typed by hand' }));
  assert.throws(() => writeFeature(root, { code: 'UR-2', description: 'UR-2', status: 'PLANNED' }), /field "status" is missing/);
  writeFeature(root, { code: 'UR-1', description: 'Changed', status: 'PLANNED' });
  assert.equal(JSON.parse(readFileSync(join(root, 'docs/features/UR-1/feature.json'), 'utf8')).description, 'Changed');
});

const compose = (root, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/compose.js', import.meta.url)), ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, COMPOSE_TARGET: root } });

test('the commands say which file it is: feature, triage, migrate', (t) => {
  const { root, same } = project(t);
  const feature = compose(root, 'feature', 'UR-2', 'New words'), triage = compose(root, 'triage', 'UR-2');
  for (const run of [feature, triage]) {
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, SAID);
  }
  assert.ok(!existsSync(join(root, 'docs/features/UR-2/design.md')));
  write(join(root, 'ROADMAP.md'), '# Roadmap\n\n## Phase 1\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n| 1 | UR-2 | Two | PLANNED |\n');
  assert.match(compose(root, 'roadmap', 'migrate', '--dry-run').stderr, SAID);
  same();
});

test('"compose feature" on a record without a design keeps what the record holds', (t) => {
  const { root } = project(t);
  const profile = { needs_verification: true, language: 'rust', custom: 'Keep my build configuration' };
  write(join(root, 'ROADMAP.md'), '# Roadmap\n\n## Features\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n| 1 | UR-3 | Existing | PLANNED |\n');
  write(join(root, 'docs/features/UR-1/feature.json'), { code: 'UR-1', description: 'Old', status: 'IN_PROGRESS', group: 'Core', profile });
  compose(root, 'feature', 'UR-1', 'New words');
  const now = JSON.parse(readFileSync(join(root, 'docs/features/UR-1/feature.json'), 'utf8'));
  assert.deepEqual([now.description, now.status, now.group], ['New words', 'IN_PROGRESS', 'Core']);
  assert.deepEqual(now.profile, profile);
  assert.match(readFileSync(join(root, 'docs/features/UR-1/design.md'), 'utf8'), /\*\*Status:\*\* IN_PROGRESS/);
  assert.match(readFileSync(join(root, 'ROADMAP.md'), 'utf8'), /UR-1 \| New words \| IN_PROGRESS/);
});
