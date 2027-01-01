/**
 * Deleting a tracker item keeps its approvals: the waiting one and the decided one, with their reference to the item and
 * what it was, also after a restart of the server. Real store, real review writer, real routes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';

const { VisionStore } = await import('../server/vision-store.js');
const { attachVisionRoutes } = await import('../server/vision-routes.js');
const { withProjectContext } = await import('../server/project-root.js');
const { deriveId } = await import('../lib/discover-workspaces.js');

const artifact = 'docs/features/AX-1/design.md';

async function serve(t, root) {
  const dir = join(root, '.compose/data'), workspaceId = deriveId({ root }).id;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => withProjectContext({ targetRoot: root, dataDir: dir, workspaceId }, next));
  const store = new VisionStore(dir);
  const { requestDesignReview } = attachVisionRoutes(app, {
    store, projectRoot: root, scheduleBroadcast() {}, broadcastMessage() {},
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const stop = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  t.after(stop);
  const call = async (path, method = 'GET', body) => {
    const answer = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': workspaceId },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: answer.status, body: await answer.json() };
  };
  const gate = async (id) => (await call('/api/vision/gates/' + encodeURIComponent(id))).body;
  const answer = async (id, outcome, comment) => call('/api/vision/gates/' + encodeURIComponent(id) + '/resolve', 'POST',
    { outcome, comment, resolvedBy: 'human', reviewVersion: (await gate(id)).reviewVersion });
  return { store, call, gate, answer, stop, requestDesignReview };
}

test('deleting an item keeps its waiting and decided approvals, also after a restart', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'test_delete_keeps_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'docs/features/AX-1'), { recursive: true });
  writeFileSync(join(root, artifact), 'Design');
  const first = await serve(t, root);

  const task = first.store.createItem({ type: 'task', title: 'AX-1' });
  const review = { id: 'design-one', featureCode: 'AX-1', documentFile: artifact, document: 'Design' };
  const created = first.requestDesignReview(review);
  assert.equal(created.itemId, null, 'a new review no longer guesses by title');
  // Load the historical association that the earlier writer stored. The
  // current writer cannot create this accidental link, but deletion must
  // preserve any approvals already attached to this task in a saved project.
  const dataDir = join(root, '.compose/data');
  const file = join(dataDir, 'vision-state.json');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  saved.gates.find(g => g.id === created.id).itemId = task.id;
  writeFileSync(file, JSON.stringify(saved));
  first.store.reloadFrom(dataDir);
  const decided = first.store.getGateById(created.id);
  assert.equal(decided.itemId, task.id);
  assert.equal((await first.answer(decided.id, 'approve', 'Go ahead')).status, 200);
  const waiting = (await first.call('/api/vision/gates', 'POST', { flowId: 'flow-1', stepId: 'ship_gate', itemId: task.id })).body;
  const other = first.store.createItem({ type: 'task', title: 'Other' });
  const untouched = (await first.call('/api/vision/gates', 'POST', { flowId: 'flow-2', stepId: 'ship_gate', itemId: other.id })).body;
  const before = structuredClone(first.store.getGateById(decided.id));
  const shownBefore = await first.gate(waiting.id);

  assert.equal((await first.call('/api/vision/items/' + task.id, 'DELETE')).status, 200);
  assert.equal(first.store.items.has(task.id), false);

  const kept = first.store.getGateById(decided.id);
  assert.ok(kept, 'the decided approval is still stored');
  const { deletedItem, ...record } = kept;
  assert.deepEqual(record, before, 'who, when and what are as decided, and it still names the item it was about');
  assert.deepEqual({ ...deletedItem, deletedAt: typeof deletedItem.deletedAt },
    { title: 'AX-1', type: 'task', featureCode: null, deletedAt: 'string' });
  assert.equal(first.store.getGateById(waiting.id).status, 'pending');
  assert.equal(first.store.getGateById(waiting.id).itemId, task.id);
  assert.equal(first.store.getGateById(waiting.id).deletedItem.title, 'AX-1');
  assert.equal(first.store.getGateById(untouched.id).deletedItem, undefined, 'another item keeps its own approval as it was');
  assert.notEqual((await first.gate(waiting.id)).reviewVersion, shownBefore.reviewVersion, 'a page that read it before must read it again');

  await first.stop();
  const again = await serve(t, root);
  const listed = (await again.call('/api/vision/gates?status=all')).body.gates;
  const read = listed.find((g) => g.id === decided.id);
  assert.deepEqual([read.status, read.outcome, read.comment, read.resolvedBy, read.resolvedAt, read.itemId, read.deletedItem.title],
    ['resolved', 'approve', 'Go ahead', 'human', before.resolvedAt, task.id, 'AX-1']);
  assert.equal(listed.find((g) => g.id === waiting.id).status, 'pending');
  again.store.reloadFrom(join(root, '.compose/data'));
  assert.equal(again.store.getGateById(decided.id).deletedItem.title, 'AX-1');

  // No guessed reattachment: the feature filed afterwards gets none of the deleted item's approvals.
  const filed = again.store.createItem({ type: 'feature', title: 'AX-1', featureCode: 'AX-1' });
  assert.equal(again.requestDesignReview(review).itemId, task.id);
  assert.deepEqual(again.store.getGatesForItem(filed.id), []);

  // The waiting approval is answered as it could be before, and the answer is kept the same way.
  assert.equal((await again.answer(waiting.id, 'revise', 'Not yet')).status, 200);
  const answered = await again.gate(waiting.id);
  assert.deepEqual([answered.status, answered.outcome, answered.comment, answered.deletedItem.title], ['resolved', 'revise', 'Not yet', 'AX-1']);
});
