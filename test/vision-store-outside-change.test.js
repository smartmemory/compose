/**
 * A command that ran while the server was starting has saved something the server did not read (G4). The server takes it in
 * before it saves; when both changed the same record, the server's change is refused where the person sees it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sendWriteError, VisionStore } from '../server/vision-store.js';
import { VisionWriter } from '../lib/vision-writer.js';

const REPO = resolve(import.meta.dirname, '..');
/** Nothing listens here, so the command writes straight to the file. */
const PORT = 19987;

/** A server store that has read one item and two waiting gates, and a command on the same file. */
async function setup(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'vision-outside-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const command = new VisionWriter(dataDir, { port: PORT });
  const itemId = await command.ensureFeatureItem('OUT-1', 'Outside');
  await command.createGate('flow', 'one', itemId);
  await command.createGate('flow', 'two', itemId);
  const store = new VisionStore(dataDir);
  const file = join(dataDir, 'vision-state.json');
  const gateOnDisk = (step) => JSON.parse(readFileSync(file, 'utf8')).gates.find((g) => g.stepId === step);
  return { dataDir, command, itemId, store, file, gateOnDisk, one: 'flow:one:1', two: 'flow:two:1' };
}
const answerOf = (err) => {
  const answer = {};
  sendWriteError({ status(code) { answer.status = code; return this; }, json(body) { answer.body = body; } }, err, 400);
  return answer;
};

test('a decision, a new gate and a new item saved by a command survive the next save of the server', async (t) => {
  const { command, itemId, store, dataDir, gateOnDisk, one } = await setup(t);
  const gate = store.getGateById(one);
  let told = 0;
  store.onTakenIn = () => { told++; };
  await command.resolveGate(one, 'approve', 'yes', 'human');
  await command.createGate('flow', 'three', itemId);
  const added = await command.ensureFeatureItem('OUT-2', 'Added');

  store.createItem({ type: 'task', title: 'from the server' });
  assert.deepEqual([gateOnDisk('one').status, gateOnDisk('one').outcome, gateOnDisk('three')?.status], ['resolved', 'approve', 'pending']);
  const saved = new VisionStore(dataDir);
  assert.equal(saved.items.size, 3);
  assert.ok(saved.items.has(added));
  assert.deepEqual(JSON.parse(JSON.stringify(store.getState())), JSON.parse(JSON.stringify(saved.getState())));
  assert.equal(gate.status, 'resolved', 'who holds the gate sees the decision');
  assert.equal(told, 1, 'the screens are told');
});

test('two answers to one gate: the first stays, the server refuses the second in words a person can use', async (t) => {
  const { command, store, gateOnDisk, one, two } = await setup(t);
  await command.resolveGate(one, 'approve', 'yes', 'human');
  let refused;
  try { store.resolveGate(one, { outcome: 'kill', comment: 'no' }); } catch (err) { refused = err; }
  assert.ok(refused, 'the server wrote over the decision');
  const { status, body } = answerOf(refused);
  assert.equal(status, 409);
  assert.equal(body.code, 'VisionStateChanged');
  assert.match(body.error, /^[A-Z].*not saved.*\.$/);
  assert.doesNotMatch(body.error, /flow:|\/|json|\[vision\]/);
  assert.equal(gateOnDisk('one').outcome, 'approve');
  assert.equal(store.getGateById(one).outcome, 'approve', 'the server shows the decision that counts');
  store.resolveGate(two, { outcome: 'approve' });
  assert.equal(gateOnDisk('two').status, 'resolved');
  assert.equal(gateOnDisk('one').outcome, 'approve');
});

test('a group a person gave an item: a command changes that item and the server another one, both changes stay', async (t) => {
  const { command, itemId, store, dataDir } = await setup(t);
  const other = store.createItem({ type: 'task', title: 'another' });
  store.updateItem(itemId, { group: 'By hand' });
  await command.updateItemStatus(itemId, 'review');
  store.updateItem(other.id, { title: 'another title' });
  const saved = new VisionStore(dataDir).items;
  assert.deepEqual([saved.get(itemId).status, saved.get(itemId).group, saved.get(other.id).title], ['review', 'By hand', 'another title']);
});

test('an item the next load reads differently is not taken for a change of the server', async (t) => {
  const { command, itemId, store, dataDir } = await setup(t);
  const other = store.createItem({ type: 'task', title: 'another' });
  const moved = store.createItem({ type: 'task', title: 'moved', featureCode: 'feature:MOVED-1' });
  await command.updateItemStatus(moved.id, 'review');
  store.updateItem(other.id, { title: 'another title' });
  const saved = new VisionStore(dataDir).items;
  assert.deepEqual([saved.get(moved.id).status, saved.get(other.id).title], ['review', 'another title']);
});

test('a group a person gave an item is there after a restart, and after a new title', async (t) => {
  const { store, dataDir } = await setup(t);
  const again = (id) => new VisionStore(dataDir).items.get(id).group;
  const plain = store.createItem({ type: 'task', title: 'Write the letter' });
  const code = store.createItem({ type: 'task', title: 'API-2 the letter' });
  assert.equal(again(code.id), 'API', 'nobody chose a group: it is worked out');
  for (const { id } of [plain, code]) {
    store.updateItem(id, { group: 'By hand' });
    assert.equal(again(id), 'By hand');
    store.updateItem(id, { title: 'WEB-3 the letter' });
    assert.equal(again(id), 'By hand');
  }
  store.updateItem(plain.id, { group: null });
  assert.equal(again(plain.id), null, 'a group taken away stays away');
});

test('an item made by a command has the group the server works out', async (t) => {
  const { itemId, command, store, dataDir } = await setup(t);
  assert.equal(store.items.get(itemId).group, 'OUT');
  const id = await command.ensureFeatureItem('COMP-MAP-LINE-2', 'Lines');
  assert.equal(new VisionStore(dataDir).items.get(id).group, 'COMP-MAP');
});

test('a refused change can be made again', async (t) => {
  const { command, itemId, store, dataDir } = await setup(t);
  await command.updateItemStatus(itemId, 'review');
  assert.throws(() => store.updateItem(itemId, { title: 'New title' }), (err) => answerOf(err).status === 409);
  assert.equal(store.items.get(itemId).status, 'review');
  store.updateItem(itemId, { title: 'New title' });
  const saved = new VisionStore(dataDir).items.get(itemId);
  assert.deepEqual([saved.status, saved.title], ['review', 'New title']);
});

test('deleting an item does not take a decision away that was saved meanwhile', async (t) => {
  const { command, itemId, store, gateOnDisk, one } = await setup(t);
  await command.resolveGate(one, 'approve', 'yes', 'human');
  assert.throws(() => store.deleteItem(itemId), (err) => answerOf(err).status === 409);
  assert.equal(gateOnDisk('one').outcome, 'approve');
  store.deleteItem(itemId);
  assert.equal(gateOnDisk('one').outcome, 'approve');
  assert.equal(gateOnDisk('one').deletedItem.type, 'feature');
  assert.equal(store.gates.size, 2, 'both approvals stay');
});

test('a gate that ran out in the server but was answered by a command is answered', async (t) => {
  const { command, store, gateOnDisk, one, two } = await setup(t);
  await command.resolveGate(one, 'approve', 'yes', 'human');
  store.expireGates([store.getGateById(one), store.getGateById(two)]);
  assert.deepEqual([gateOnDisk('one').status, gateOnDisk('two').status], ['resolved', 'expired']);
  assert.equal(store.getGateById(one).status, 'resolved');
  assert.equal(store.saveError, null);
});

test('a file that became unreadable is left as it is, and the change is refused', async (t) => {
  const { store, file, itemId } = await setup(t);
  const good = readFileSync(file, 'utf8');
  writeFileSync(file, '{ half');
  assert.throws(() => store.updateItem(itemId, { title: 'x' }), { code: 'VisionStateNotSaved' });
  assert.equal(readFileSync(file, 'utf8'), '{ half');
  writeFileSync(file, good);
  store.updateItem(itemId, { title: 'x' });
});

test('a command that answers gates while the server saves: every answer and every save is kept', { timeout: 60000 }, async (t) => {
  const { command, itemId, dataDir } = await setup(t);
  const N = 30;
  for (let i = 0; i < N; i++) await command.createGate('many', 'step-' + i, itemId);
  const store = new VisionStore(dataDir);
  const script = `import { VisionWriter } from ${JSON.stringify(join(REPO, 'lib', 'vision-writer.js'))};
    const w = new VisionWriter(process.argv[1], { port: ${PORT} });
    for (let i = 0; i < ${N}; i++) await w.resolveGate('many:step-' + i + ':1', 'approve', 'yes', 'human');`;
  const other = spawn(process.execPath, ['--input-type=module', '-e', script, dataDir], { cwd: REPO, stdio: ['ignore', 'ignore', 'inherit'] });
  let code = null, made = 0;
  other.on('exit', (c) => { code = c; });
  while (code === null) {
    store.createItem({ type: 'task', title: 'server ' + made++ });
    await new Promise((done) => setTimeout(done, 5));
  }
  store.createItem({ type: 'task', title: 'server ' + made++ });
  assert.equal(code, 0);
  const saved = new VisionStore(dataDir);
  assert.equal(saved.getAllGates().filter((g) => g.flowId === 'many' && g.outcome === 'approve').length, N);
  assert.equal([...saved.items.values()].filter((i) => i.title.startsWith('server ')).length, made);
  assert.deepEqual(readdirSync(dataDir).filter((name) => /\.(lock|tmp)/.test(name)), []);
});
