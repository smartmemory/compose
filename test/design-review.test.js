// Consecutive designs must have separate decisions, bound to the exact item and document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { DesignSessionManager } from '../server/design-session.js';
import { supersession } from '../server/gate-standing.js';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { withProjectContext } from '../server/project-root.js';
import { attachDesignRoutes, _getDesignStratumForTest, closeDesignStratum } from '../server/design-routes.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { VisionWriter } from '../lib/vision-writer.js';

function project(t, features = 'docs/features') {
  const root = mkdtempSync(join(tmpdir(), 'test_design_review_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.compose/data');
  const path = features + '/AX-1/design.md';
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, features, 'AX-1'), { recursive: true });
  if (features !== 'docs/features') writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ paths: { features } }));
  const store = new VisionStore(dir);
  const manager = new DesignSessionManager(dir);
  const app = express();
  const workspaceId = deriveId({ root }).id;
  app.use(express.json(), (req, res, next) => withProjectContext({ targetRoot: root, dataDir: dir, workspaceId }, next));
  const { requestDesignReview } = attachVisionRoutes(app, {
    store, projectRoot: root, scheduleBroadcast() {}, broadcastMessage() {},
  });
  function complete(text) {
    manager.startSession('feature', 'AX-1');
    const done = manager.completeSession('feature', 'AX-1', text, path, {
      write: content => writeFileSync(join(root, path), content),
    });
    return { done, gate: requestDesignReview(done) };
  }
  async function listen() {
    attachDesignRoutes(app, { getSessionManager: () => manager, getProjectRoot: () => root, requestDesignReview });
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    t.after(() => server.close());
    return async (url, body) => {
      const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + url, {
        headers: { 'content-type': 'application/json', 'X-Compose-Workspace-Id': workspaceId },
        ...(body && { method: 'POST', body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    };
  }
  return { root, dir, store, complete, requestDesignReview, manager, listen, reload: () => new VisionStore(dir) };
}

test('the review includes a document under the configured local feature folder', t => {
  const p = project(t, 'specifications');
  const { gate } = p.complete('Current specification');
  assert.equal(gate.artifact, 'specifications/AX-1/design.md');
  assert.match(gate.artifactSnapshot, /Current specification/);
});

test('the next design gets its own review, replays reuse it and the original approval survives', t => {
  const p = project(t);
  const item = p.store.createItem({ type: 'feature', title: 'Calendar', featureCode: 'AX-1' });
  const first = p.complete('First design');
  p.store.resolveGate(first.gate.id, { outcome: 'approve', root: p.root });
  const next = p.complete('Replacement design');
  assert.notEqual(next.gate.id, first.gate.id);
  assert.equal(next.gate.status, 'pending');
  assert.equal(p.requestDesignReview(next.done).id, next.gate.id);
  const restarted = p.reload();
  assert.equal(restarted.getAllGates().length, 2);
  assert.equal(restarted.getGateById(first.gate.id).outcome, 'approve');
  assert.match(restarted.getGateById(first.gate.id).artifactSnapshot, /First design/);
  assert.match(restarted.getPendingGates(item.id)[0].artifactSnapshot, /Replacement design/);
});

test('the request belongs to AX-1 even if AX-10 precedes it in the tracker', t => {
  const p = project(t);
  const wrong = p.store.createItem({ type: 'feature', title: 'AX-10', featureCode: 'AX-10' });
  const correct = p.store.createItem({ type: 'feature', title: 'Calendar', featureCode: 'AX-1' });
  assert.equal(p.complete('Calendar details').gate.itemId, correct.id);
  assert.equal(p.store.getPendingGates(wrong.id).length, 0);
});

test('a newer design supersedes a pending review without recycling its identity', t => {
  const p = project(t);
  const item = p.store.createItem({ type: 'feature', title: 'Calendar', featureCode: 'AX-1' });
  const first = p.complete('First design');
  const next = p.complete('Second design');
  assert.equal(next.gate.itemId, item.id);
  assert.equal(next.gate.round, first.gate.round + 1);
  assert.equal(supersession(p.store.getAllGates())(first.gate), next.gate.id);
  assert.equal(p.requestDesignReview(first.done).id, first.gate.id);
  assert.equal(p.store.getAllGates().length, 2);
});

test('a replaced round remains readable but cannot be answered, even with its current version', async t => {
  const p = project(t);
  const item = p.store.createItem({ type: 'feature', title: 'Calendar', featureCode: 'AX-1' });
  const first = p.complete('First design');
  const next = p.complete('Second design');
  const api = await p.listen();
  const path = 'vision/gates/' + first.gate.id;
  const earlier = (await api(path)).body;
  assert.equal(earlier.supersededBy, next.gate.id);
  const answer = await api(path + '/resolve', { outcome: 'approve', reviewVersion: earlier.reviewVersion });
  assert.equal(answer.status, 409);
  assert.equal(answer.body.code, 'ReviewReplaced');
  assert.equal(earlier.answer.allowed, false);
  assert.match(earlier.answer.why, /newer review/i);
  assert.equal(earlier.status, 'superseded');
  assert.equal(VisionWriter.forProject(p.root)._directGetGate(first.gate.id).status, 'superseded');
  assert.equal(p.store.findPendingGate(item.id, first.gate.stepId, first.gate.flowId).id, next.gate.id);
  assert.throws(() => VisionWriter.forProject(p.root)._directResolveGate(first.gate.id, 'approve'), /newer review/i);
  assert.throws(() => p.store.resolveGate(first.gate.id, { outcome: 'approve' }), /newer review/i);
  assert.deepEqual((await api('vision/gates')).body.gates.map(g => g.id), [next.gate.id]);
  assert.deepEqual(p.reload().getPendingGates(item.id).map(g => g.id), [next.gate.id]);
  assert.equal(p.reload().getGateById(first.gate.id).outcome, undefined);
  const fresh = (await api('vision/gates/' + next.gate.id)).body;
  assert.equal(fresh.answer.allowed, true);
  assert.equal((await api('vision/gates/' + fresh.id + '/resolve', { outcome: 'approve', reviewVersion: fresh.reviewVersion })).status, 200);
});

for (const expired of ['on disk', 'by age']) {
  test(`a saved design renews its last unanswered review once when expired ${expired}`, async t => {
    const p = project(t);
    const { done, gate } = p.complete('# Design\nA calendar.\n');
    const api = await p.listen();
    if (expired === 'on disk') p.store.expireGates([gate]);
    else gate.createdAt = '2001-01-01T00:00:00Z';
    const file = join(p.root, done.documentFile);
    const text = '\uFEFF' + done.document.replace(/\n/g, '\r\n');
    writeFileSync(file, text);
    const request = { scope: 'feature', featureCode: 'AX-1', designId: done.id };
    const retry = () => api('design/review', request);
    const [one, two] = await Promise.all([retry(), retry()]);
    assert.equal(one.status, 200, JSON.stringify(one.body));
    assert.equal(one.body.status, 'pending');
    assert.equal(two.body.gateId, one.body.gateId);
    assert.notEqual(one.body.gateId, gate.id);
    const loaded = p.reload();
    assert.equal(loaded.getAllGates().length, 2);
    assert.equal(loaded.getGateById(gate.id).status, 'expired');
    assert.equal(loaded.getGateById(one.body.gateId).designId, done.id);
    assert.equal(readFileSync(file, 'utf8'), text);
    p.store.resolveGate(one.body.gateId, { outcome: 'revise', comment: 'More detail' });
    const decided = await retry();
    assert.equal(decided.body.status, 'resolved');
    assert.equal(decided.body.outcome, 'revise');
    assert.equal(p.reload().getAllGates().length, 2);
    writeFileSync(file, text + 'New requirement');
    assert.equal((await retry()).status, 409);
  });
}

test('a saved design with no path can only be reviewed from its matching project file', async t => {
  const p = project(t);
  const api = await p.listen();
  const { done } = p.complete('The original');
  const saved = join(p.dir, 'design-sessions.json');
  const text = readFileSync(saved, 'utf8');
  const stripped = JSON.parse(text, (key, value) => key === 'documentFile' ? undefined : value);
  writeFileSync(saved, JSON.stringify(stripped));
  const request = { scope: 'feature', featureCode: 'AX-1', designId: done.id, documentFile: 'other.md' };
  const retry = await api('design/review', request);
  assert.equal(retry.status, 200);
  assert.equal(p.store.getGateById(retry.body.gateId).artifact, done.documentFile);
  writeFileSync(join(p.root, done.documentFile), 'changed');
  writeFileSync(join(p.root, 'other.md'), done.document);
  assert.equal((await api('design/review', request)).status, 409);
});

for (const decided of [true, false]) {
  test('a matching earlier review without IDs is reused, decided: ' + decided, async t => {
    const p = project(t);
    const api = await p.listen();
    const { done, gate } = p.complete('Saved plan');
    if (decided) p.store.resolveGate(gate.id, { outcome: 'approve', root: p.root });
    delete gate.designId;
    delete gate.round;
    const saved = join(p.dir, 'design-sessions.json');
    const stripped = JSON.parse(readFileSync(saved, 'utf8'), (key, value) => key === 'documentFile' ? undefined : value);
    writeFileSync(saved, JSON.stringify(stripped));
    const retry = await api('design/review', { scope: 'feature', featureCode: 'AX-1', designId: done.id });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.gateId, gate.id);
    assert.equal(retry.body.status, decided ? 'resolved' : 'pending');
    assert.equal(p.store.getAllGates().length, 1);
  });
}

test('a review cannot renew when its text is no longer readable by the project viewer', async t => {
  const p = project(t);
  const api = await p.listen();
  const { done, gate } = p.complete('Saved plan');
  p.store.expireGates([gate]);
  const elsewhere = mkdtempSync(join(tmpdir(), 'test_design_elsewhere_'));
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
  const file = join(p.root, done.documentFile);
  const outside = join(elsewhere, 'design.md');
  renameSync(file, outside);
  symlinkSync(outside, file);
  const retry = await api('design/review', { scope: 'feature', featureCode: 'AX-1', designId: done.id });
  assert.equal(retry.status, 409);
  assert.equal(p.reload().getAllGates().length, 1);
  assert.equal(readFileSync(outside, 'utf8'), done.document);
});

test('a saved design can retry just its review after a failed write, without regenerating or changing the document', async t => {
  const p = project(t);
  const api = await p.listen();
  const session = p.manager.startSession('feature', 'AX-1');
  const request = { scope: 'feature', featureCode: 'AX-1', designId: session.id };
  let generations = 0;
  // Deterministic response at the model boundary. Exercise the real HTTP, file and review paths.
  await _getDesignStratumForTest(p.root, { factory: () => ({
    connect: async () => {}, close: async () => {},
    runAgentText: async () => { generations++; return '# Calendar design'; },
  }) });
  t.after(() => closeDesignStratum(p.root));
  const before = { NODE_ENV: process.env.NODE_ENV, COMPOSE_DESIGN_DISPATCH: process.env.COMPOSE_DESIGN_DISPATCH };
  t.after(() => { for (const [key, value] of Object.entries(before)) {
    if (value == null) delete process.env[key]; else process.env[key] = value;
  } });
  process.env.NODE_ENV = 'production';
  process.env.COMPOSE_DESIGN_DISPATCH = '1';
  // Only the tracker is unwritable. The separate document and session still save.
  const unavailable = join(p.dir, 'vision-state.json');
  mkdirSync(unavailable);
  const saved = await api('design/complete', request);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.match(saved.body.error, /review/i);
  const document = join(p.root, saved.body.designDocPath);
  const original = readFileSync(document, 'utf8');
  assert.match(original, /Calendar design/);
  rmSync(unavailable, { recursive: true });
  assert.equal(p.store.getAllGates().length, 0);
  assert.equal((await api('design/review', { ...request, designId: '' })).status, 400);
  assert.equal((await api('design/review', { ...request, designVersion: 'outdated' })).status, 409);
  const sessions = join(p.dir, 'design-sessions.json');
  const savedSessions = readFileSync(sessions);
  writeFileSync(sessions, '{');
  assert.equal((await api('design/review', request)).status, 503);
  assert.equal(readFileSync(sessions, 'utf8'), '{');
  writeFileSync(sessions, savedSessions);
  writeFileSync(document, '# Edited after completion');
  assert.equal((await api('design/review', request)).status, 409);
  assert.equal(p.store.getAllGates().length, 0);
  writeFileSync(document, original);
  const retry = await api('design/review', request);
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.equal(retry.body.status, 'pending');
  assert.equal((await api('design/review', request)).body.gateId, retry.body.gateId);
  assert.equal(p.reload().getAllGates().length, 1);
  assert.equal(p.reload().getGateById(retry.body.gateId).designId, session.id);
  assert.equal(readFileSync(document, 'utf8'), original);
  p.manager.startSession('feature', 'AX-1');
  assert.equal((await api('design/review', request)).status, 409);
  assert.equal(generations, 1);
});
