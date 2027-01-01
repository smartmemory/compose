// A tracker code filed again after its item was deleted: an approval counts for the new item only when it is about the
// exact same design, and never because code, path, ID or title fit. Real store, designs, files and routes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { DesignSessionManager } from '../server/design-session.js';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { withProjectContext } from '../server/project-root.js';
import { attachDesignRoutes } from '../server/design-routes.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { catalog } from '../src/components/roadmap/reader/model.js';
import { gateItemFinder, gatesOfItem, openDecisions } from '../src/components/roadmap/reader/decisionPaths.js';

const PATH = 'docs/features/AX-1/design.md';
const CALENDAR = { type: 'feature', title: 'Calendar', featureCode: 'AX-1' };

async function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'test_design_reuse_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.compose/data'), workspaceId = deriveId({ root }).id;
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, 'docs/features/AX-1'), { recursive: true });
  const store = new VisionStore(dir), manager = new DesignSessionManager(dir);
  const app = express();
  app.use(express.json(), (req, res, next) => withProjectContext({ targetRoot: root, dataDir: dir, workspaceId }, next));
  const { requestDesignReview } = attachVisionRoutes(app, { store, projectRoot: root, scheduleBroadcast() {}, broadcastMessage() {} });
  attachDesignRoutes(app, { getSessionManager: () => manager, getProjectRoot: () => root, requestDesignReview });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const call = async (path, method = 'GET', body) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': workspaceId },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const design = (text) => {
    manager.startSession('feature', 'AX-1');
    const done = manager.completeSession('feature', 'AX-1', text, PATH, { write: (content) => writeFileSync(join(root, PATH), content) });
    return { done, gate: requestDesignReview(done) };
  };
  const answer = async (gate, outcome, comment) => {
    const at = 'vision/gates/' + encodeURIComponent(gate.id);
    assert.equal((await call(at + '/resolve', 'POST',
      { outcome, comment, resolvedBy: 'human', reviewVersion: (await call(at)).body.reviewVersion })).status, 200);
  };
  /** Delete the item while its folder is away, put the folder back, and file the code again. */
  const fileAgain = async (item, next = CALENDAR) => {
    const folder = join(root, 'docs/features/AX-1'), away = join(root, 'away');
    renameSync(folder, away);
    const gone = await call('vision/items/' + item.id, 'DELETE');
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
    renameSync(away, folder);
    return store.createItem(next);
  };
  const review = (done) => call('design/review', 'POST', { scope: 'feature', featureCode: 'AX-1', designId: done.id });
  /** What the pages get: every item and every approval, and the ones they place on `item`. */
  const shown = async (item) => {
    const { items } = (await call('vision/items')).body, { gates } = (await call('vision/gates?status=all')).body;
    return gatesOfItem(items.find((row) => row.id === item.id), items, gates).map((gate) => gate.id);
  };
  const planning = async () => openDecisions(catalog([{ id: 'AX-1', code: 'AX-1', project: 'demo', depends_on: [], status: 'PLANNED' }]), 'demo',
    { vision: { items: (await call('vision/items')).body.items, gates: (await call('vision/gates?status=all')).body.gates } });
  return { root, dir, store, manager, design, answer, fileAgain, review, shown, planning, call };
}

/** A gate without what the deletion and a reuse add to it. */
const original = ({ deletedItem: _deleted, reusedFor: _reused, ...gate }) => structuredClone(gate);

test('the approval of the exact same design counts for the new item and stays the approval it was', async (t) => {
  const p = await project(t);
  const first = p.store.createItem(CALENDAR);
  const { done, gate } = p.design('The calendar design');
  await p.answer(gate, 'approve', 'Go ahead');
  const before = original(gate);
  const next = await p.fileAgain(first);
  assert.deepEqual(await p.shown(next), [], 'nothing is verified yet');

  const reused = await p.review(done);
  assert.deepEqual([reused.status, reused.body], [200, { gateId: gate.id, status: 'resolved', outcome: 'approve' }]);
  assert.deepEqual(await p.shown(next), [gate.id], 'the new item shows the approval that counts for it');
  assert.equal((await p.review(done)).body.gateId, gate.id);

  const saved = new VisionStore(p.dir).getGateById(gate.id);
  assert.deepEqual(original(saved), before, 'who decided what, when and about which item is unchanged');
  assert.deepEqual([saved.itemId, saved.deletedItem.title, saved.reusedFor], [first.id, 'Calendar', [next.id]]);
  assert.equal(p.store.getAllGates().length, 1);

  // Filed a third time: the earlier reuse does not carry over by itself.
  const third = await p.fileAgain(next);
  assert.deepEqual(await p.shown(third), []);
});

test('a waiting review of the exact same design waits on the new item', async (t) => {
  const p = await project(t);
  const { done, gate } = (p.store.createItem(CALENDAR), p.design('The calendar design'));
  const next = await p.fileAgain([...p.store.items.values()][0]);
  assert.equal((await p.planning()).unclear, 1);
  assert.deepEqual((await p.review(done)).body, { gateId: gate.id, status: 'pending' });
  assert.deepEqual(await p.shown(next), [gate.id]);
  const held = await p.planning();
  assert.deepEqual([held.unclear, held.list.map((d) => d.key)], [0, ['approval:' + gate.id]]);
});

test('a review opened before its item existed does not move to a new item with the code', async (t) => {
  const p = await project(t);
  const { done, gate } = p.design('The calendar design');
  assert.equal(gate.itemId, null);
  const first = p.store.createItem(CALENDAR);
  assert.deepEqual(await p.shown(first), [gate.id], 'it is the review of this item');
  const other = p.store.createItem({ type: 'task', title: 'AX-1' });
  assert.equal((await p.call('vision/items/' + other.id, 'DELETE')).status, 200);
  assert.deepEqual(await p.shown(first), [gate.id], 'deleting an item with that title changes nothing');

  const next = await p.fileAgain(first);
  assert.deepEqual(await p.shown(next), [], 'the same code is not the same item');
  const plan = await p.planning();
  assert.deepEqual([plan.list, plan.unclear], [[], 1]);
  assert.equal(p.store.getGateById(gate.id).deletedItem.title, 'Calendar');

  assert.equal((await p.review(done)).body.gateId, gate.id);
  assert.deepEqual(await p.shown(next), [gate.id], 'the verified design is');
});

test('an approval recorded for another text is not reused, whatever its ID says', async (t) => {
  const p = await project(t);
  const first = p.store.createItem(CALENDAR);
  const { done, gate } = p.design('The calendar design');
  await p.answer(gate, 'approve');
  gate.artifactSnapshot = 'Another design';
  const before = original(gate);
  const next = await p.fileAgain(first);
  const asked = await p.review(done);
  assert.equal(asked.body.status, 'pending');
  assert.notEqual(asked.body.gateId, gate.id);
  assert.equal(p.store.getGateById(asked.body.gateId).itemId, next.id);
  assert.deepEqual(await p.shown(next), [asked.body.gateId]);
  assert.deepEqual(original(p.store.getGateById(gate.id)), before);
});

test('a document changed since is not the same design', async (t) => {
  const p = await project(t);
  const first = p.store.createItem(CALENDAR);
  const { done, gate } = p.design('The calendar design');
  await p.answer(gate, 'approve');
  const next = await p.fileAgain(first);
  writeFileSync(join(p.root, PATH), 'The calendar design, edited');
  assert.equal((await p.review(done)).status, 409);
  assert.equal(p.store.getAllGates().length, 1);
  assert.deepEqual(await p.shown(next), []);
});

test('an approval that records no design is not reused for equal code, path and text', async (t) => {
  const p = await project(t);
  const first = p.store.createItem(CALENDAR);
  const { done, gate } = p.design('The calendar design');
  await p.answer(gate, 'approve');
  delete gate.designId;
  const saved = join(p.dir, 'design-sessions.json');
  writeFileSync(saved, JSON.stringify(JSON.parse(readFileSync(saved, 'utf8'), (key, value) => (key === 'documentFile' ? undefined : value))));
  const next = await p.fileAgain(first);
  const asked = await p.review(done);
  assert.deepEqual([asked.status, asked.body.status], [200, 'pending']);
  assert.notEqual(asked.body.gateId, gate.id);
  assert.deepEqual(await p.shown(next), [asked.body.gateId]);
  assert.equal(p.store.getGateById(gate.id).outcome, 'approve');
});

test('a new design with the same words gets its own review', async (t) => {
  const p = await project(t);
  const first = p.store.createItem(CALENDAR);
  const { gate } = p.design('The calendar design');
  await p.answer(gate, 'approve');
  const next = await p.fileAgain(first);
  const again = p.design('The calendar design');
  assert.notEqual(again.gate.id, gate.id);
  assert.deepEqual([again.gate.status, await p.shown(next)], ['pending', [again.gate.id]]);
});

test('an item that only has the title, and one of two with the code, get no reused approval', async (t) => {
  const p = await project(t);
  const first = p.store.createItem(CALENDAR);
  const { done, gate } = p.design('The calendar design');
  await p.answer(gate, 'approve');
  const titled = await p.fileAgain(first, { type: 'task', title: 'AX-1' });
  assert.equal((await p.review(done)).body.gateId, gate.id);
  assert.deepEqual(await p.shown(titled), []);
  const one = p.store.createItem(CALENDAR), two = p.store.createItem({ ...CALENDAR, title: 'Another calendar' });
  await p.review(done);
  assert.deepEqual([await p.shown(one), await p.shown(two)], [[], []]);
});
