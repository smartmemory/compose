/**
 * kill-stays.test.js: a feature a person killed is killed on its record too, with the guard off, and stays so through
 * restarts, a build that still runs, and in a shared roadmap (C5-A15-4).
 */
import './helpers/git-env-scrub.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { deriveId } from '../lib/discover-workspaces.js';
import { enroll, prepareEnrollment } from '../lib/roadmap-enrollment.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { journal } from '../lib/roadmap-journal.js';
import { roadmapService } from '../lib/roadmap-service.js';
import { followRoadmap, scanFeatures, seedFeatures } from '../server/feature-scan.js';
import { getTargetRoot, switchProject } from '../server/project-root.js';
import { writeActiveBuild } from '../lib/build-record.js';
import { noteStopRequest } from '../lib/build-stop.js';
import { claimBuildStart } from '../lib/build-start-claim.js';
import { setFeatureStatus } from '../lib/feature-writer.js';
import { readEvents } from '../lib/feature-events.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { _testOnly_setGuardClient, _testOnly_resetGuardCache } from '../server/lifecycle-guard.js';
import { VisionStore } from '../server/vision-store.js';

const made = [], open = [], start = getTargetRoot(), policy = process.env.COMPOSE_ROADMAP_POLICY;
after(() => {
  open.forEach((server) => server.close());
  made.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  switchProject(start);
  if (policy === undefined) delete process.env.COMPOSE_ROADMAP_POLICY; else process.env.COMPOSE_ROADMAP_POLICY = policy;
});
const put = (file, value) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };

/** A project with the feature KS-1, and its server as it stands after each start. */
async function project({ enrolled = false, status = 'IN_PROGRESS' } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kill-stays-')));
  made.push(root);
  put(join(root, '.compose/compose.json'), { paths: { roadmap: 'docs/ROADMAP.md' } });
  put(join(root, 'docs/ROADMAP.md'), enrolled ? `### KS-1 — Compare two prices\n**Status:** ${status}\n**Priority:** P2\n`
    : `# Roadmap\n\n## One\n\n| # | Feature | Item | Status |\n|---|---------|------|--------|\n| 1 | KS-1 | Compare two prices | ${status} |\n`);
  put(join(root, 'docs/features/KS-1/feature.json'), enrolled
    ? { code: 'KS-1', level: 'feature', status, description: 'Compare two prices', priority: 'P2', links: [] }
    : { code: 'KS-1', status, description: 'Compare two prices', priority: 'P2', phase: 'One', position: 1 });
  switchProject(root);
  if (enrolled) {
    const review = { decisions: { sourceRevision: capture(root).data.revision, links: [] }, work: [] };
    enroll(root, review, prepareEnrollment(root, review).receipt.digest);
    const { id, records } = JSON.parse(readFileSync(join(root, '.compose/roadmap-portfolio.json'), 'utf8')).products[0].projects[0];
    process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ root, workspace: deriveId({ root }).id, actor: 'planner', projects: { [id]: { records } } });
  }
  const at = { root, capabilities: { guard: false } };
  at.restart = async () => {
    const store = new VisionStore(join(root, '.compose/data'));
    store.derived(() => { seedFeatures(scanFeatures(), store); followRoadmap(store, { all: true }); });
    const app = express();
    app.use(express.json());
    attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root, capabilities: at.capabilities });
    const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
    open.push(server);
    at.store = store;
    at.item = () => [...store.items.values()].find((item) => (item.lifecycle?.featureCode ?? item.featureCode) === 'KS-1');
    at.send = async (method, path, body) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/vision/items/${at.item().id}${path}`, {
        method, headers: { 'Content-Type': 'application/json', Connection: 'close' }, body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    };
    at.gate = async (id, body) => (await fetch(`http://127.0.0.1:${server.address().port}/api/vision/gates/${id}/resolve`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' }, body: JSON.stringify(body),
    })).json();
  };
  at.record = () => (enrolled ? capture(root).data.features[0].status : JSON.parse(readFileSync(join(root, 'docs/features/KS-1/feature.json'), 'utf8')).status);
  at.says = () => ({ record: at.record(), item: at.item().status, phase: at.item().lifecycle.currentPhase, reason: at.item().lifecycle.killReason });
  await at.restart();
  if (!at.item().lifecycle) {
    const started = await at.send('POST', '/lifecycle/start', { featureCode: 'KS-1' });
    assert.equal(started.status, 200, started.body.error);
  }
  return at;
}
const KILLED = { record: 'KILLED', item: 'killed', phase: 'killed', reason: 'Not worth it' };
const kill = (at) => at.send('POST', '/lifecycle/kill', { reason: 'Not worth it' });

for (const target of ['record', 'roadmap']) {
  test(`a hand edit to the ${target} before its swap refuses the save without losing work`, async t => {
    const at = await project();
    const before = at.says();
    const record = join(at.root, 'docs/features/KS-1/feature.json');
    const roadmap = join(at.root, 'docs/ROADMAP.md');
    const file = target === 'record' ? record : roadmap;
    const prior = readFileSync(file, 'utf8');
    const manual = prior.replace('Compare two prices', 'Handwritten text');
    const write = fs.writeFileSync;
    let changed = false;
    t.after(() => { fs.writeFileSync = write; });
    fs.writeFileSync = (path, ...args) => {
      write(path, ...args);
      if (!changed && String(path).startsWith(file + '.tmp.')) {
        changed = true;
        write(file, manual);
      }
    };
    const answer = await kill(at);
    assert.equal(changed, true);
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /changed.*try again/i);
    assert.doesNotMatch(answer.body.error, /could not be fully undone/);
    assert.deepEqual(at.says(), before);
    assert.equal(readFileSync(file, 'utf8'), manual);
    assert.deepEqual(readEvents(at.root, { tool: 'set_feature_status' }), []);
  });
}

test('a later roadmap edit before the tracker save cannot turn an incomplete save into success', async t => {
  const at = await project();
  const text = join(at.root, 'docs/ROADMAP.md');
  const prior = readFileSync(text, 'utf8');
  const rename = fs.renameSync;
  t.after(() => { fs.renameSync = rename; });
  let changed = false;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (to !== text || changed) return;
    changed = true;
    writeFileSync(text, readFileSync(text, 'utf8') + '\nHandwritten note.\n');
  };
  const answer = await kill(at);
  assert.equal(changed, true);
  assert.equal(answer.status, 409);
  assert.equal(at.record(), 'IN_PROGRESS');
  assert.equal(readFileSync(text, 'utf8'), prior + '\nHandwritten note.\n');
  assert.deepEqual(readEvents(at.root, { tool: 'set_feature_status' }), []);
});

test('a refused kill leaves the new row, restores the phase and does not log a phantom transition', async () => {
  const at = await project();
  const text = join(at.root, 'docs/ROADMAP.md');
  const before = readFileSync(text, 'utf8');
  const sibling = '| 2 | KS-2 | Other work | PLANNED |\n';
  const save = at.store.batch;
  at.store.batch = () => {
    put(join(at.root, 'docs/features/KS-2/feature.json'),
      { code: 'KS-2', status: 'PLANNED', description: 'Other work', priority: 'P2', phase: 'One', position: 2 });
    writeFileSync(text, readFileSync(text, 'utf8') + sibling);
    throw new Error('Storage full');
  };
  assert.equal((await kill(at)).status, 400);
  assert.equal(at.record(), 'IN_PROGRESS');
  assert.equal(readFileSync(text, 'utf8'), before + sibling);
  assert.deepEqual(readEvents(at.root, { tool: 'set_feature_status' }), []);
  at.store.batch = save;
  assert.equal((await kill(at)).status, 200);
  assert.deepEqual(readEvents(at.root, { tool: 'set_feature_status' }).map(e => e.to), ['KILLED']);
});

test('a refused kill reports both the guard decision and the concurrent edit', async (t) => {
  const at = await project();
  const text = join(at.root, 'docs/ROADMAP.md');
  at.capabilities.guard = true;
  _testOnly_resetGuardCache();
  const priorClient = _testOnly_setGuardClient({
    register: async () => ({ status: 'registered', checksum: 'c', guard_id: 'g' }),
    policy: async () => ({ status: 'ok' }),
    transition: async () => {
      writeFileSync(text, readFileSync(text, 'utf8').replace('Compare two prices', 'Written by hand'));
      return { status: 'refused', verdict: 'hold' };
    },
  });
  t.after(() => { _testOnly_resetGuardCache(); _testOnly_setGuardClient(priorClient); });
  const answer = await kill(at);
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /guard.*refused.*roadmap/i);
  assert.equal(answer.body.verdict, 'hold');
  assert.equal(at.record(), 'IN_PROGRESS');
  assert.match(readFileSync(text, 'utf8'), /Written by hand.*IN_PROGRESS/);
  assert.deepEqual(readEvents(at.root, { tool: 'set_feature_status' }), []);
});

test('a refused card save never rewrites a new description in the same roadmap row', async () => {
  const at = await project();
  const text = join(at.root, 'docs/ROADMAP.md');
  at.store.updateItem = () => {
    writeFileSync(text, readFileSync(text, 'utf8').replace('Compare two prices', 'Written by hand'));
    throw new Error('Storage full');
  };
  const answer = await at.send('PATCH', '', { status: 'parked' });
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /roadmap/i);
  assert.equal(at.record(), 'IN_PROGRESS');
  assert.match(readFileSync(text, 'utf8'), /Written by hand.*IN_PROGRESS/);
  assert.deepEqual(readEvents(at.root, { tool: 'set_feature_status' }), []);
});

test('a refused kill when the project cannot take a write lock explains how to recover', async () => {
  const at = await project();
  const before = at.says();
  const dir = join(at.root, '.compose/data/locks');
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o555);
  try {
    const answer = await kill(at);
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /write permissions/);
    assert.doesNotMatch(answer.body.error, /EACCES|mkdir|\//);
    assert.deepEqual(at.says(), before);
  } finally { chmodSync(dir, 0o755); }
});

for (const enrolled of [false, true]) {
  test(`killed stays killed after two restarts and against a build that still runs (${enrolled ? 'shared roadmap' : 'own records'})`, async () => {
    const at = await project({ enrolled });
    const answer = await kill(at);
    assert.equal(answer.status, 200, answer.body.error);
    assert.deepEqual(at.says(), KILLED);
    // What the program of a running build sends (lib/vision-writer.js).
    for (const status of ['in_progress', 'blocked']) await at.send('PATCH', '', { status, recordKept: true });
    assert.deepEqual(at.says(), KILLED);
    for (let i = 0; i < 2; i++) { await at.restart(); assert.deepEqual(at.says(), KILLED); }
    if (!enrolled) assert.match(readFileSync(join(at.root, 'docs/ROADMAP.md'), 'utf8'), /KS-1.*KILLED/);
  });
}

for (const enrolled of [false, true]) {
  test(`beside a build that is not over Kill is refused at every door, and works once the stop is confirmed (${enrolled ? 'shared roadmap' : 'own records'})`, async () => {
    const at = await project({ enrolled }), data = join(at.root, '.compose/data');
    const build = { featureCode: 'KS-1', flowId: 'run-1', mode: 'feature', status: 'running', currentStepId: 'review_gate', startedAt: new Date().toISOString() };
    const refused = async (says) => {
      const before = at.says();
      for (const answer of [await kill(at), await at.send('PATCH', '', { status: 'killed' })]) {
        assert.deepEqual([answer.status, answer.body.code], [409, 'KILL_BESIDE_BUILD'], JSON.stringify(answer.body));
        assert.match(answer.body.error, says);
      }
      if (!enrolled) await assert.rejects(setFeatureStatus(at.root, { code: 'KS-1', status: 'KILLED' }), { message: says });
      assert.deepEqual(at.says(), before, 'nothing was changed');
    };
    writeActiveBuild(data, build);
    await refused(/^KS-1 was not killed, because its build \(at step review_gate\) is still open .* stop it first in Live build, or with "compose build KS-1 --abort"/);
    writeActiveBuild(data, { ...build, status: 'aborted' });
    noteStopRequest(data, JSON.parse(readFileSync(join(data, 'active-build.json'), 'utf8')), { agentsLeft: true });
    await refused(/was asked to stop and its end is not confirmed yet/);
    writeActiveBuild(data, { ...build, featureCode: 'OTHER-1', flowId: 'run-2' });
    rmSync(join(data, 'build-records'), { recursive: true, force: true });
    const giveBack = claimBuildStart(at.root, 'KS-1', 'feature');
    await refused(/just starting or ending/);
    giveBack();
    const done = await kill(at);
    assert.equal(done.status, 200, done.body.error);
    assert.deepEqual(at.says(), KILLED, 'the build of another feature does not hold it');
  });
}

test('a question of a killed feature is closed, and a later answer hears that it does not count', async () => {
  const at = await project(), itemId = at.item().id;
  const gate = (id, item) => at.store.createGate({ id, flowId: 'run-1', stepId: id, itemId: item, status: 'pending', createdAt: new Date().toISOString() });
  gate('mine', itemId); gate('of-another', 'other-item');
  const before = at.store.revision.number;
  assert.equal((await kill(at)).status, 200);
  assert.equal(at.store.revision.number - before, 1, 'the lifecycle, tracker and answers have one durable revision');
  await at.restart();
  const mine = at.store.getGateById('mine');
  assert.deepEqual([mine.status, mine.outcome, mine.resolvedBy], ['resolved', 'kill', 'system']);
  assert.equal(at.store.getGateById('of-another').status, 'pending');
  const late = await at.gate('mine', { outcome: 'approve', workspaceId: deriveId({ root: at.root }).id });
  assert.deepEqual([late.alreadyResolved, late.gateOutcome], [true, 'kill']);
});

test('a kill the record does not take is refused in words, and nothing changed', async () => {
  const at = await project({ enrolled: true });
  delete process.env.COMPOSE_ROADMAP_POLICY;
  const before = at.says(), answer = await kill(at);
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /cannot be changed from this computer/);
  assert.deepEqual(at.says(), before);
});

test('when the item cannot be saved the record goes back to what it said', async () => {
  for (const enrolled of [false, true]) {
    const at = await project({ enrolled });
    const before = at.says();
    at.store.batch = () => { throw new Error('Disk is full'); };
    assert.equal((await kill(at)).status, 400);
    assert.equal(at.record(), 'IN_PROGRESS');
    assert.deepEqual(at.says(), before);
  }
});

test('a refused kill with a later file edit reports that the record could not be restored', async () => {
  const at = await project();
  const file = join(at.root, 'docs/features/KS-1/feature.json');
  at.store.batch = () => {
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file)), priority: 'P0' }));
    throw new Error('Disk is full');
  };
  const answer = await kill(at);
  assert.equal(answer.status, 409);
  assert.equal(answer.body.code, 'ItemRollbackIncomplete');
  assert.match(answer.body.error, /check.*record/i);
  assert.equal(JSON.parse(readFileSync(file)).priority, 'P0');
});

test('a roadmap command of a program cannot kill an item, nor take a kill back', async () => {
  const at = await project({ enrolled: true });
  const { project: plan } = JSON.parse(readFileSync(join(at.root, '.compose/roadmap-portfolio.json'), 'utf8')).enrollment;
  const command = { workspace: deriveId({ root: at.root }).id, project: plan, code: 'KS-1', reason: 'x', request: 'r-1' };
  assert.throws(() => roadmapService(at.root, 'preview', { ...command, operation: 'kill', values: {} }));
  await kill(at);
  const { request } = journal(at.root).events.at(-1);
  assert.throws(() => roadmapService(at.root, 'preview', { ...command, operation: 'undo', undo: request }), /final/);
  assert.equal(at.record(), 'KILLED');
});

test('parked, taken up again and a skipped step stay after a restart as well', async () => {
  const at = await project();
  assert.equal((await at.send('PATCH', '', { status: 'parked' })).status, 200);
  await at.restart();
  assert.deepEqual([at.record(), at.item().status], ['PARKED', 'parked']);
  assert.equal((await at.send('PATCH', '', { status: 'planned' })).status, 200);
  await at.restart();
  assert.deepEqual([at.record(), at.item().status], ['PLANNED', 'planned']);
  await at.send('POST', '/lifecycle/advance', { targetPhase: 'prd' });
  const skipped = await at.send('POST', '/lifecycle/skip', { targetPhase: 'architecture', reason: 'Small' });
  assert.equal(skipped.status, 200, skipped.body.error);
  await at.restart();
  assert.equal(at.item().lifecycle.currentPhase, 'architecture');
});
