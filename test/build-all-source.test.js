// Preview and recheck disposable projects without starting a build or contacting a provider.
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import { once } from 'node:events';
import express from 'express';
import { claimBuildStart } from '../lib/build-start-claim.js';
import { attachBuildRoutes } from '../server/build-routes.js';
import { checkBuildAll, checkFeature, checkGsd, startBuild } from '../src/lib/startBuild.js';
import { forgetStart, startWords } from '../src/lib/startReceipts.js';
import { getSensitiveToken, setSensitiveToken } from '../src/lib/compose-api.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkBuildStart, openPrerequisites, planBuildAll } from '../lib/build-all-plan.js';
import { buildAllPayload } from '../src/components/cockpit/buildAllGsdControlState.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { projectRoadmap } from '../lib/roadmap-reader/relationships.js';
import { catalog } from '../src/components/roadmap/reader/model.js';
import { network } from '../src/components/roadmap/reader/network.js';

function write(root, name, data) {
  const path = join(root, name);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
}

function record(root, code, status, more = {}) {
  write(root, 'docs/features/' + code + '/feature.json', { code, status, description: code, ...more });
}

function project(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'test_build_source_')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const create = (folder, workspaceId, rows) => {
    const cwd = join(base, folder);
    write(cwd, '.compose/compose.json', { workspaceId, paths: { roadmap: 'ROADMAP.md' } });
    write(cwd, 'ROADMAP.md', rows.map(([code, status = 'PLANNED', needs]) =>
      '### ' + code + ' — Work\n**Status:** ' + status + (needs ? '\n**Depends On:** ' + needs : '') + '\n').join('\n'));
    for (const [code, status = 'PLANNED'] of rows) record(cwd, code, status);
    return cwd;
  };
  const rows = [['JOB-1'], ['JOB-2', 'PLANNED', 'JOB-1'], ['JOB-3'], ['JOB-4', 'COMPLETE']];
  return { cwd: create('copy', 'sample', rows), create, rows };
}

test('a confirmation binds each selected source, survives refresh and holds only changed work and dependents', t => {
  const { cwd, create, rows } = project(t);
  const before = planBuildAll({ cwd });
  const confirmed = buildAllPayload(before);
  assert.deepEqual(confirmed.features, ['JOB-1', 'JOB-3', 'JOB-2']);
  assert.deepEqual(confirmed.revisions, before.order.map(row => row.sourceRevision));
  assert.ok(confirmed.revisions.every(value => /^[a-f0-9]{64}$/.test(value)));
  assert.deepEqual(buildAllPayload(planBuildAll({ cwd })), confirmed);
  const check = (code, built) => openPrerequisites({ cwd, code, built, requireOpen: true,
    sourceRevision: before.order.find(row => row.code === code).sourceRevision });
  assert.equal(check('JOB-1'), null);
  const other = create('renamed', 'sample', rows);
  assert.deepEqual(planBuildAll({ cwd: other, ...confirmed }).order, [], 'a different root with identical records cannot inherit the preview');
  record(cwd, 'JOB-1', 'PLANNED', { depends_on: ['JOB-4'] });
  assert.ok(checkBuildStart({ cwd, code: 'JOB-1' }).ok, 'new dependency is complete but was never reviewed');
  const changed = planBuildAll({ cwd, ...confirmed });
  assert.deepEqual(changed.order.map(row => row.code), ['JOB-3']);
  assert.match(changed.held.get('JOB-1').why, /changed.*review/i);
  assert.deepEqual(changed.held.get('JOB-2').waitsFor, ['JOB-1']);
  assert.match(check('JOB-1'), /changed.*review/i);
  assert.equal(check('JOB-3'), null);
  record(cwd, 'JOB-1', 'COMPLETE');
  assert.equal(check('JOB-2', new Map([['JOB-1', 'PLANNED']])), null, 'the sweep may finish its own prerequisite');
  record(cwd, 'JOB-1', 'PARKED');
  assert.match(check('JOB-2', new Map([['JOB-1', 'PLANNED']])), /parked/);
});

test('a completed prerequisite belongs to the registered source, even after disconnect and recovery', t => {
  const { cwd, create } = project(t);
  const source = create('copy-of-desk', 'desk', [['JOB-4', 'COMPLETE']]);
  const other = create('other-copy', 'desk', [['JOB-4', 'COMPLETE']]);
  write(cwd, '.compose/roadmap.json', { workspaces: [{ id: 'desk', links: ['JOB-4'] }], integrationItems: ['JOB-1', 'JOB-2', 'JOB-3'] });
  record(cwd, 'JOB-1', 'PLANNED', { links: [{ kind: 'depends_on', to_project: 'desk', to_code: 'JOB-4' }] });
  let root = source;
  const resolveWorkspace = id => id === 'desk' && root ? { root } : null;
  const plan = confirmed => planBuildAll({ cwd, resolveWorkspace, ...confirmed });
  const confirmed = buildAllPayload(plan());
  assert.deepEqual(confirmed.features, ['JOB-3', 'JOB-1', 'JOB-2']);
  const check = () => openPrerequisites({ cwd, code: 'JOB-1', resolveWorkspace, requireOpen: true, sourceRevision: confirmed.revisions[confirmed.features.indexOf('JOB-1')] });
  root = null;
  assert.deepEqual(plan(confirmed).order.map(row => row.code), ['JOB-3']);
  assert.match(check(), /desk.*not confirmed|not confirmed.*desk/);
  root = other;
  assert.match(check(), /changed.*review/i);
  assert.deepEqual(plan(confirmed).order.map(row => row.code), ['JOB-3']);
  root = source;
  assert.equal(check(), null);
  assert.deepEqual(buildAllPayload(plan(confirmed)), confirmed);
  record(cwd, 'JOB-3', 'COMPLETE');
  assert.deepEqual(plan().order.map(row => row.code), ['JOB-1', 'JOB-2'], 'recovery does not schedule completed branches again');
  record(source, 'JOB-4', 'COMPLETE', { description: 'Revised evidence' });
  assert.match(check(), /changed.*review/i);
});

// Send the desktop helper's real HTTP requests to a disposable loopback server.
async function serve(cwd) {
  const app = express();
  app.use(express.json());
  attachBuildRoutes(app, { getTargetRoot: () => cwd, getDataDir: () => join(cwd, '.compose/data') });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const original = globalThis.fetch, prior = process.env.COMPOSE_API_TOKEN, token = getSensitiveToken();
  process.env.COMPOSE_API_TOKEN = 'test-only';
  setSensitiveToken(process.env.COMPOSE_API_TOKEN);
  globalThis.fetch = (url, options) => original(new URL(url, origin), options);
  return () => {
    globalThis.fetch = original;
    setSensitiveToken(token);
    if (prior === undefined) delete process.env.COMPOSE_API_TOKEN;
    else process.env.COMPOSE_API_TOKEN = prior;
    server.close();
  };
}

test('an HTTP confirmation accounts for stale work, reaches the unchanged claim and replays the first receipt', async t => {
  const { cwd } = project(t);
  const stop = await serve(cwd);
  const releases = [];
  let result;
  try {
    const plan = await checkBuildAll();
    const confirmed = buildAllPayload(plan);
    assert.deepEqual(confirmed.features, ['JOB-1', 'JOB-3', 'JOB-2']);
    assert.doesNotMatch(JSON.stringify(plan), /test_build_source_/);
    // Even a regression cannot run an agent. The real launch claims are already held.
    for (const code of confirmed.features) releases.push(claimBuildStart(cwd, code, 'feature'));
    record(cwd, 'JOB-1', 'PLANNED', { depends_on: ['JOB-4'] });
    await assert.rejects(startBuild({ ...confirmed, revisions: [] }), error => error.status === 400);
    result = await startBuild(confirmed);
    assert.deepEqual(result.built, []);
    assert.deepEqual(result.busy, ['JOB-3']);
    assert.match(result.skippedReasons['JOB-1'], /changed.*review/i);
    assert.match(result.skippedReasons['JOB-2'], /waits for JOB-1/);
    const again = revisions => fetch('/api/build/start', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-compose-token': process.env.COMPOSE_API_TOKEN },
      body: JSON.stringify({ ...confirmed, request: result.request, revisions }),
    });
    const repeated = await (await again(confirmed.revisions)).json();
    assert.equal(repeated.repeated, true);
    assert.deepEqual(repeated.receipt.skipped, result.skipped);
    assert.equal((await again(confirmed.revisions.toReversed())).status, 409);
    assert.match(startWords({ state: result.startResult?.state, receipt: result.startResult }), /JOB-1.*changed.*review/i);
  } finally {
    for (const release of releases) release();
    if (result) forgetStart(result.request);
    stop();
  }
});

test('a qualified child link cannot claim an explicitly local item with the same short code', t => {
  const { cwd, create } = project(t);
  const root = create('other', 'desk', [['JOB-4']]);
  write(cwd, '.compose/roadmap.json', { workspaces: [{ id: 'desk', links: ['desk:JOB-4'] }], integrationItems: ['JOB-1', 'JOB-2', 'JOB-3', 'JOB-4'] });
  record(cwd, 'JOB-1', 'PLANNED', { depends_on: ['sample:JOB-4'] });
  record(cwd, 'JOB-3', 'PLANNED', { depends_on: ['desk:JOB-4'] });
  const resolveWorkspace = id => id === 'desk' ? { root } : null;
  const plan = planBuildAll({ cwd, resolveWorkspace });
  assert.deepEqual(plan.order.map(row => row.code), ['JOB-1', 'JOB-2']);
  assert.match(plan.held.get('JOB-3').why, /not done yet in its own project desk/);
  assert.ok(checkBuildStart({ cwd, code: 'JOB-1', resolveWorkspace }).ok);
  assert.equal(checkBuildStart({ cwd, code: 'JOB-3', resolveWorkspace }).status, 409);
});

test('a parent cannot start a child copy and a completed child still satisfies a local consumer', async t => {
  const { cwd, create } = project(t);
  const root = create('other', 'desk', [['JOB-1', 'COMPLETE']]);
  write(cwd, '.compose/roadmap.json', { workspaces: [{ id: 'desk', links: ['JOB-1'] }], integrationItems: ['JOB-2', 'JOB-3', 'JOB-4'] });
  const resolveWorkspace = id => id === 'desk' ? { root } : null;
  for (const resolve of [undefined, resolveWorkspace]) {
    const opts = { cwd, resolveWorkspace: resolve };
    const plan = planBuildAll(opts);
    assert.deepEqual(plan.order.map(row => row.code), resolve ? ['JOB-3', 'JOB-2'] : ['JOB-3']);
    assert.match(plan.held.get('JOB-1').why, /desk/);
    assert.match(checkBuildStart({ ...opts, code: 'JOB-1' }).error, /desk/);
    assert.match(openPrerequisites({ ...opts, code: 'JOB-1', requireOpen: true }), /desk/);
  }
  const { runBuildAll } = await import('../lib/build-all.js');
  const releases = [];
  try {
    const features = ['JOB-1', 'JOB-2'];
    for (const code of features) releases.push(claimBuildStart(cwd, code, 'feature'));
    const result = await runBuildAll({ cwd, resolveWorkspace, features });
    assert.deepEqual(result.busy, ['JOB-2'], 'the completed copy must not block the independent launch check');
  } finally {
    for (const release of releases) release();
  }
});

test('the sweep rechecks the registered root between selection and the first launch', async t => {
  const { cwd, create } = project(t);
  const first = create('original', 'desk', [['JOB-4', 'COMPLETE']]);
  const next = create('replacement', 'desk', [['JOB-4', 'COMPLETE']]);
  write(cwd, '.compose/roadmap.json', { workspaces: [{ id: 'desk', links: ['JOB-4'] }], integrationItems: ['JOB-1'] });
  record(cwd, 'JOB-1', 'PLANNED', { depends_on: ['desk:JOB-4'] });
  let registered = first;
  const resolveWorkspace = () => {
    const root = registered;
    registered = next;
    return { root };
  };
  const { runBuildAll } = await import('../lib/build-all.js');
  const release = claimBuildStart(cwd, 'JOB-1', 'feature');
  try {
    const result = await runBuildAll({ cwd, features: ['JOB-1'], resolveWorkspace });
    assert.match(result.skippedReasons['JOB-1'], /changed.*review/i);
    assert.equal(result.busy, undefined);
  } finally {
    release();
  }
});

test('an edited section invalidates only its branch and damaged settings cannot select a fallback', t => {
  const { cwd } = project(t);
  const confirmed = buildAllPayload(planBuildAll({ cwd }));
  write(cwd, 'ROADMAP.md', [
    '### JOB-1 — Work\n**Status:** PLANNED\nA changed requirement.',
    '### JOB-2 — Work\n**Status:** PLANNED\n**Depends On:** JOB-1',
    '### JOB-3 — Work\n**Status:** PLANNED',
    '### JOB-4 — Work\n**Status:** COMPLETE\n',
  ].join('\n\n'));
  const changed = planBuildAll({ cwd, ...confirmed });
  assert.deepEqual(changed.order.map(row => row.code), ['JOB-3']);
  assert.match(changed.held.get('JOB-1').why, /changed.*review/i);
  write(cwd, '.compose/compose.json', '{');
  assert.throws(() => planBuildAll({ cwd }), /compose\.json.*cannot be read/);
});

test('reader and starts distinguish declared prerequisites from a legacy graph suggestion', async t => {
  const { cwd } = project(t);
  write(cwd, 'roadmap-graph.html', "const edges = [\n{ source: 'JOB-2', target: 'JOB-3', type: 'dep' },\n];");
  const declared = [{ kind: 'depends_on', to_code: 'JOB-4', to_project: 'sample' },
    { kind: 'depends_on', to_code: 'JOB-3', strength: 'soft' }, { kind: 'related', to_code: 'JOB-2' }];
  record(cwd, 'JOB-1', 'PLANNED', { links: declared });
  record(cwd, 'JOB-2', 'PLANNED', { depends_on: ['sample:JOB-1'], links: [...declared,
    { kind: 'depends_on', to_code: 'JOB-4', to_project: 'desk' }] });
  const data = projectRoadmap(capture(cwd).data);
  const index = catalog(data.features);
  const graph = network(data.blocks, index);
  const plan = planBuildAll({ cwd });
  assert.deepEqual(index.byId.get('JOB-3').review, [{ id: 'JOB-2', reason: 'graph-only' }]);
  assert.deepEqual(plan.entries.find(row => row.code === 'JOB-3').needs, []);
  assert.ok(checkBuildStart({ cwd, code: 'JOB-3' }).ok);
  assert.deepEqual(index.byId.get('JOB-2').review, [
    { id: 'JOB-4', reason: 'record-only' }, { id: 'desk:JOB-4', reason: 'record-only' },
  ]);
  assert.deepEqual(graph.links.map(({ from, to }) => [from, to]).sort(), [['JOB-1', 'JOB-2'], ['JOB-4', 'JOB-1']]);
  for (const row of plan.entries) assert.deepEqual(index.byId.get(row.code).prerequisites, row.needs);
  assert.deepEqual(plan.held.get('JOB-2').waitsFor, ['desk:JOB-4']);
  const stop = await serve(cwd);
  try {
    const build = await checkBuildAll();
    for (const row of build.order) {
      const about = await checkFeature({ featureCode: row.code });
      assert.deepEqual(about.prerequisites, row.prerequisites);
      assert.deepEqual(about.prerequisites, index.byId.get(row.code).prerequisites);
    }
    const held = await checkFeature({ featureCode: 'JOB-2' });
    assert.equal(held.state, 'held');
    assert.match(held.why, /desk:JOB-4/);
  } finally { stop(); }
});

test('single confirmation binds the reviewed documents, prerequisite evidence, project and mode', t => {
  const { cwd, create, rows } = project(t);
  const check = (opts = {}) => checkBuildStart({ cwd, code: 'JOB-1', evidence: true, ...opts });
  const file = 'docs/features/JOB-1/plan.md';
  write(cwd, file, '# Same title\nFirst');
  record(cwd, 'JOB-1', 'PLANNED', { depends_on: ['JOB-4'] });
  const { sourceRevision } = check();
  assert.match(sourceRevision, /^[0-9a-f]{64}$/);
  assert.deepEqual(check().prerequisites, ['JOB-4']);
  const stale = opts => assert.match(check({ sourceRevision, ...opts }).error, /changed.*review/i);
  record(cwd, 'JOB-3', 'PLANNED', { title: 'Independent change' });
  assert.ok(check({ sourceRevision }).ok);
  stale({ mode: 'bug' });
  const other = create('other', 'sample', rows);
  write(other, file, '# Same title\nFirst');
  record(other, 'JOB-1', 'PLANNED', { depends_on: ['JOB-4'] });
  stale({ cwd: other });
  write(cwd, file, '# Same title\nSecond');
  stale();
  write(cwd, file, '# Same title\nFirst');
  assert.ok(check({ sourceRevision }).ok);
  record(cwd, 'JOB-4', 'COMPLETE', { description: 'Replacement' });
  stale();
  record(cwd, 'JOB-4', 'PARKED');
  assert.match(check({ sourceRevision }).error, /parked/);
  assert.match(check().error, /parked/);
  assert.match(planBuildAll({ cwd }).held.get('JOB-1').why, /parked/);
  assert.match(openPrerequisites({ cwd, code: 'JOB-1' }), /parked/);
  rmSync(join(cwd, '.compose/compose.json'));
  stale();
});

test('single HTTP confirmations refuse stale work, preserve replay and never bypass a claim', async t => {
  const { cwd } = project(t);
  const featureCode = 'JOB-1';
  const file = 'docs/features/JOB-1/blueprint.md';
  write(cwd, file, '# Same heading\nFirst version');
  write(cwd, 'docs/features/JOB-1/plan.md', '# Unchanged plan');
  const stop = await serve(cwd);
  let release;
  try {
    const about = await checkFeature({ featureCode });
    const bug = await checkFeature({ featureCode, mode: 'bug' });
    const gsd = await checkGsd(featureCode);
    assert.doesNotMatch(JSON.stringify([about, bug, gsd]), /test_build_source_/);
    release = claimBuildStart(cwd, featureCode, 'feature');
    const { sourceRevision } = about;
    const send = (values = {}) => fetch('/api/build/start', { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-compose-token': process.env.COMPOSE_API_TOKEN },
      body: JSON.stringify({ featureCode, mode: 'feature', sourceRevision, ...values }) });
    const refusal = err => err.status === 409 && /changed.*review/i.test(err.message);
    write(cwd, file, '# Same heading\nSecond version');
    await assert.rejects(startBuild({ featureCode, sourceRevision }), refusal);
    await assert.rejects(startBuild({ featureCode, mode: 'bug', sourceRevision: bug.sourceRevision }), refusal);
    const stale = await send({ mode: 'gsd', sourceRevision: gsd.sourceRevision });
    assert.equal(stale.status, 409);
    assert.match((await stale.json()).error, /changed.*review/i);
    for (const bad of [{ sourceRevision: null }, { sourceRevision: [] }, { sourceRevision: 'broken' },
      { mode: 'bug', resume: true }, { again: {} }, { retryOf: {} }, { expectedFlowId: 'test-only' }]) {
      assert.equal((await send(bad)).status, 400);
    }
    const refused = await send();
    assert.equal(refused.status, 409);
    const { request, error } = await refused.json();
    assert.match(error, /changed.*review/i);
    write(cwd, file, '# Same heading\nFirst version');
    const replay = await (await send({ request })).json();
    assert.equal(replay.repeated, true);
    assert.equal(replay.receipt.reason, error);
    assert.equal((await send({ request, sourceRevision: bug.sourceRevision })).status, 409);
    assert.match((await (await send()).json()).error, /already running/i);
  } finally { release?.(); stop(); }
});

test('typed features use the configured identity for validation and never borrow a local namesake', t => {
  const { cwd } = project(t);
  write(cwd, 'ROADMAP.md', [
    '| # | Feature | Description | Status |', '|---|---|---|---|',
    '| 1 | JOB-1 | Build | PLANNED |', '| 2 | JOB-2 | Other | PLANNED |',
    '| 3 | JOB-3 | Later | PLANNED |', '| 4 | JOB-4 | Ready | COMPLETE |',
  ].join('\n'));
  const link = (to_project, strength = 'hard') => ({ kind: 'depends_on', to_code: 'JOB-4', to_project, strength });
  const put = (code, ...links) => record(cwd, code, code === 'JOB-4' ? 'COMPLETE' : 'PLANNED', { level: 'feature', links });
  put('JOB-1', link('sample'));
  put('JOB-2', link('copy'));
  put('JOB-3', link('sample', 'soft'));
  put('JOB-4');
  const index = catalog(projectRoadmap(capture(cwd).data).features);
  const plan = planBuildAll({ cwd });
  assert.equal(index.byId.get('JOB-1').linkFaults, undefined);
  assert.deepEqual(index.byId.get('JOB-1').depends_on, ['JOB-4']);
  assert.deepEqual(index.byId.get('JOB-2').depends_on, ['copy:JOB-4']);
  assert.deepEqual(index.byId.get('JOB-3').suggestions, ['JOB-4']);
  for (const row of plan.entries) assert.deepEqual(index.byId.get(row.code).prerequisites, row.needs);
  assert.deepEqual(plan.order.map(row => row.code), ['JOB-1', 'JOB-3']);
  assert.deepEqual(plan.held.get('JOB-2').waitsFor, ['copy:JOB-4']);
  assert.match(checkBuildStart({ cwd, code: 'JOB-2' }).error, /copy:JOB-4/);
});

test('loose item and off-roadmap document changes invalidate a single start without a table', t => {
  const { cwd } = project(t);
  rmSync(join(cwd, 'ROADMAP.md'));
  write(cwd, '.compose/compose.json', { workspaceId: 'sample' });
  const item = { id: 'LOOSE-1', title: 'First name', status: 'planned' };
  const save = title => write(cwd, '.compose/data/vision-state.json', { items: [{ ...item, title }] });
  const check = opts => checkBuildStart({ cwd, code: item.id, evidence: true, ...opts });
  save(item.title);
  const { sourceRevision, title } = check();
  assert.equal(title, item.title);
  assert.match(sourceRevision, /^[a-f0-9]{64}$/);
  save('Second name');
  assert.match(check({ sourceRevision }).error, /changed.*review/i);
  save(item.title);
  assert.ok(check({ sourceRevision }).ok);
  record(cwd, item.id, 'PLANNED', { depends_on: ['JOB-4'] });
  assert.match(check({ sourceRevision }).error, /changed.*review/i);
  const plan = 'docs/features/LOOSE-1/plan.md';
  write(cwd, plan, '# Same title\nOne');
  const ready = check();
  assert.deepEqual(ready.prerequisites, ['JOB-4']);
  write(cwd, plan, '# Same title\nTwo');
  assert.match(check({ sourceRevision: ready.sourceRevision }).error, /changed.*review/i);
  write(cwd, plan, '# Same title\nOne');
  record(cwd, 'JOB-4', 'COMPLETE', { description: 'Evidence changed' });
  assert.match(check({ sourceRevision: ready.sourceRevision }).error, /changed.*review/i);
});

test('a single start rechecks the registered owner and the heading as well as the record', t => {
  const { cwd, create } = project(t);
  const child = create('first', 'desk', [['EXT-1', 'COMPLETE']]);
  const replacement = create('second', 'desk', [['EXT-1', 'COMPLETE']]);
  write(cwd, '.compose/roadmap.json', { workspaces: [{ id: 'desk', links: ['desk:EXT-1'] }],
    integrationItems: ['JOB-1', 'JOB-2', 'JOB-3', 'JOB-4'] });
  record(cwd, 'JOB-1', 'COMPLETE');
  record(cwd, 'JOB-2', 'PLANNED', { links: [{ kind: 'depends_on', to_project: 'desk', to_code: 'EXT-1' }] });
  const row = projectRoadmap(capture(cwd).data).features.find(row => row.id === 'JOB-2');
  assert.deepEqual(row.depends_on, []);
  assert.deepEqual(row.review, [{ id: 'JOB-1', reason: 'roadmap-only' }, { id: 'desk:EXT-1', reason: 'record-only' }]);
  const check = (root, sourceRevision) => checkBuildStart({ cwd, code: 'JOB-2', evidence: true, sourceRevision,
    resolveWorkspace: id => root && id === 'desk' ? { root } : null });
  const ready = check(child);
  assert.deepEqual(ready.prerequisites, ['desk:EXT-1', 'JOB-1']);
  assert.deepEqual(ready.prerequisites, row.prerequisites);
  assert.match(check(null, ready.sourceRevision).error, /desk.*not confirmed/);
  assert.match(check(replacement, ready.sourceRevision).error, /changed.*review/i);
  assert.ok(check(child, ready.sourceRevision).ok);
  record(cwd, 'JOB-1', 'PARKED');
  assert.match(check(child, ready.sourceRevision).error, /JOB-1.*parked/);
});

test('a bad typed declaration stays visible without turning its complete record into evidence', t => {
  const { cwd } = project(t);
  write(cwd, 'ROADMAP.md', '| # | Feature | Description | Status |\n|---|---|---|---|\n' +
    '| 1 | JOB-1 | Build | PLANNED |\n| 2 | JOB-2 | Other | PLANNED |\n| 4 | JOB-4 | Ready | COMPLETE |\n');
  record(cwd, 'JOB-1', 'PLANNED', { level: 'feature', links: [{ kind: 'depends_on', to_code: 'JOB-4' }] });
  record(cwd, 'JOB-2', 'PLANNED', { level: 'feature', links: [] });
  record(cwd, 'JOB-3', 'PLANNED', { level: 'feature', links: [] });
  record(cwd, 'JOB-4', 'COMPLETE', { level: 'feature', links: [null] });
  const index = catalog(projectRoadmap(capture(cwd).data).features);
  assert.match(index.byId.get('JOB-4').recordFault, /Invalid link/);
  assert.deepEqual(index.byId.get('JOB-1').review, [{ id: 'JOB-4', reason: 'invalid-record' }]);
  assert.deepEqual(index.byId.get('JOB-1').prerequisites, ['JOB-4']);
  assert.deepEqual(planBuildAll({ cwd }).order.map(row => row.code), ['JOB-2']);
  assert.match(checkBuildStart({ cwd, code: 'JOB-1', evidence: true }).error, /JOB-4.*invalid/i);
});

test('a large confirmed batch keeps an individual reason for every skipped feature after a lost reply', async t => {
  const codes = Array.from({ length: 18 }, (_, i) => 'CHECK-' + (i + 1));
  const { create } = project(t);
  const cwd = create('review', 'test-checks', codes.map(code => [code]));
  const stop = await serve(cwd);
  const releases = [];
  let result;
  try {
    const preview = await checkBuildAll();
    assert.equal(preview.order.length, codes.length);
    for (const code of codes) {
      releases.push(claimBuildStart(cwd, code, 'feature'));
      record(cwd, code, 'PLANNED', { depends_on: ['OPEN-' + code] });
    }
    result = await startBuild(buildAllPayload(preview));
    const status = await (await fetch('/api/build/start-status?request=' + result.request)).json();
    assert.equal(status.state, 'ended');
    assert.equal(status.receipt.outcome, 'partial');
    assert.deepEqual(status.receipt.skipped, codes);
    assert.ok(status.receipt.reason.length <= 500);
    assert.deepEqual(status.receipt.skippedReasons, result.skippedReasons);
    assert.deepEqual(status.receipt.skippedReasons, result.startResult.skippedReasons);
    for (const code of codes) assert.match(status.receipt.skippedReasons[code], new RegExp('OPEN-' + code + ' '));
  } finally {
    for (const release of releases) release();
    if (result) forgetStart(result.request);
    stop();
  }
});
