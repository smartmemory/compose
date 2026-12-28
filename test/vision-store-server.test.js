import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { VisionStore } from '../server/vision-store.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { LocalFileProvider } from '../lib/tracker/local-provider.js';

let dataDir;
let store;
let id;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-store-test-'));
  store = new VisionStore(dataDir);
  const item = store.createItem({ title: 'T', type: 'feature' });
  id = item.id;
});

afterEach(() => {
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
});

describe('VisionStore.updateLifecycle — lifecycle_ext preservation', () => {
  it('preserves prior lifecycle_ext when caller omits the key', () => {
    store.updateLifecycle(id, {
      currentPhase: 'design',
      featureCode: 'X',
      lifecycle_ext: { branch_lineage: { feature_code: 'X', branches: [] } },
    });
    store.updateLifecycle(id, { currentPhase: 'plan', featureCode: 'X' });
    const lc = store.items.get(id).lifecycle;
    assert.equal(lc.currentPhase, 'plan');
    assert.ok(lc.lifecycle_ext);
    assert.equal(lc.lifecycle_ext.branch_lineage.feature_code, 'X');
  });

  it('preserves lifecycle_ext across multiple partial updates', () => {
    store.updateLifecycle(id, {
      currentPhase: 'design',
      featureCode: 'X',
      lifecycle_ext: { branch_lineage: { feature_code: 'X' }, open_loops: [] },
    });
    store.updateLifecycle(id, { currentPhase: 'plan', featureCode: 'X' });
    store.updateLifecycle(id, { currentPhase: 'implement', featureCode: 'X' });
    const ext = store.items.get(id).lifecycle.lifecycle_ext;
    assert.ok(ext);
    assert.ok(ext.branch_lineage);
    assert.deepEqual(ext.open_loops, []);
  });

  it('replaces lifecycle_ext when caller passes it explicitly', () => {
    store.updateLifecycle(id, {
      currentPhase: 'design',
      featureCode: 'X',
      lifecycle_ext: { branch_lineage: { feature_code: 'X', branches: [{ id: 'b1' }] } },
    });
    store.updateLifecycle(id, {
      currentPhase: 'plan',
      featureCode: 'X',
      lifecycle_ext: { branch_lineage: { feature_code: 'X', branches: [] } },
    });
    const branches = store.items.get(id).lifecycle.lifecycle_ext.branch_lineage.branches;
    assert.equal(branches.length, 0);
  });

  it('passing lifecycle_ext: null explicitly clears it', () => {
    store.updateLifecycle(id, {
      currentPhase: 'design',
      featureCode: 'X',
      lifecycle_ext: { branch_lineage: { feature_code: 'X' } },
    });
    store.updateLifecycle(id, { currentPhase: 'plan', featureCode: 'X', lifecycle_ext: null });
    assert.equal(store.items.get(id).lifecycle.lifecycle_ext, null);
  });

  it('works when prior lifecycle had no lifecycle_ext', () => {
    store.updateLifecycle(id, { currentPhase: 'design', featureCode: 'X' });
    store.updateLifecycle(id, { currentPhase: 'plan', featureCode: 'X' });
    const lc = store.items.get(id).lifecycle;
    assert.equal(lc.lifecycle_ext, undefined);
  });
});

describe('VisionStore.updateLifecycleExt', () => {
  beforeEach(() => {
    store.updateLifecycle(id, { currentPhase: 'design', featureCode: 'X' });
  });

  it('sets a new key on empty lifecycle_ext', () => {
    store.updateLifecycleExt(id, 'branch_lineage', { feature_code: 'X', branches: [] });
    assert.deepEqual(
      store.items.get(id).lifecycle.lifecycle_ext,
      { branch_lineage: { feature_code: 'X', branches: [] } }
    );
  });

  it('merges multiple keys without touching each other', () => {
    store.updateLifecycleExt(id, 'branch_lineage', { feature_code: 'X' });
    store.updateLifecycleExt(id, 'open_loops', []);
    const ext = store.items.get(id).lifecycle.lifecycle_ext;
    assert.deepEqual(ext.branch_lineage, { feature_code: 'X' });
    assert.deepEqual(ext.open_loops, []);
  });

  it('overwrites the same key on repeated calls', () => {
    store.updateLifecycleExt(id, 'branch_lineage', { feature_code: 'X', branches: [{ id: 'a' }] });
    store.updateLifecycleExt(id, 'branch_lineage', { feature_code: 'X', branches: [{ id: 'b' }] });
    assert.deepEqual(
      store.items.get(id).lifecycle.lifecycle_ext.branch_lineage.branches,
      [{ id: 'b' }]
    );
  });

  it('persists to disk across store reloads', () => {
    store.updateLifecycleExt(id, 'branch_lineage', { feature_code: 'X' });
    const store2 = new VisionStore(dataDir);
    assert.deepEqual(
      store2.items.get(id).lifecycle.lifecycle_ext.branch_lineage,
      { feature_code: 'X' }
    );
  });

  it('survives a subsequent partial updateLifecycle that omits lifecycle_ext', () => {
    store.updateLifecycleExt(id, 'branch_lineage', { feature_code: 'X' });
    store.updateLifecycle(id, { currentPhase: 'plan', featureCode: 'X' });
    const ext = store.items.get(id).lifecycle.lifecycle_ext;
    assert.ok(ext);
    assert.deepEqual(ext.branch_lineage, { feature_code: 'X' });
  });

  it('throws when item does not exist', () => {
    assert.throws(() => store.updateLifecycleExt('nope', 'branch_lineage', {}), /not found/i);
  });
});

describe('COMP-VISION-PERSIST-1 — state a map would collapse is not loaded, and never saved over', () => {
  const item = { id: 'i1', type: 'task', title: 'one', status: 'planned' };
  const conn = { id: 'c1', fromId: 'i1', toId: 'i1', type: 'informs' };
  const BAD = {
    'items[1] has the id i1, which is repeated': { items: [item, { ...item, title: 'two' }] },
    'items[1] has no id': { items: [item, { title: 'two' }] },
    'items[0] has no id': { items: [null] },
    'connections[1] has the id c1, which is repeated': { items: [item], connections: [conn, { ...conn, type: 'blocks' }] },
    'connections[0] has no id': { items: [item], connections: [{ ...conn, id: '' }] },
    'gates[0] has no id': { gates: [{ title: 'First' }, { title: 'Second' }] },
    'gates[1] has no id': { items: [item], gates: [{ id: 'g1' }, { id: 7 }] },
    'gates[2] is not a gate record': { items: [item], gates: [{ id: 'g1' }, { id: 'g1' }, null] },
  };
  const stateFile = () => path.join(dataDir, 'vision-state.json');

  for (const [reason, state] of Object.entries(BAD)) {
    it(`${reason}: every writer refuses and the bytes stay`, async () => {
      const bytes = JSON.stringify(state);
      fs.writeFileSync(stateFile(), bytes);
      const broken = new VisionStore(dataDir);
      assert.equal(broken.loadError?.code, 'VisionStateUnreadable');
      assert.ok(broken.loadError.message.includes(reason), broken.loadError.message);
      assert.equal(broken._save(), false, 'the maps are not the saved state');
      assert.equal(fs.readFileSync(stateFile(), 'utf8'), bytes);

      const writer = new VisionWriter(dataDir, { port: 1 });
      await assert.rejects(writer.ensureFeatureItem('NEW-1', 'new'), { code: 'VisionStateUnreadable' });
      assert.equal(fs.readFileSync(stateFile(), 'utf8'), bytes);
    });
  }

  it('the direct writer does not treat a corrupt file as an empty one', async () => {
    fs.writeFileSync(stateFile(), '{"items":[');
    await assert.rejects(new VisionWriter(dataDir, { port: 1 }).ensureFeatureItem('NEW-1', 'new'), { code: 'VisionStateUnreadable' });
    assert.equal(fs.readFileSync(stateFile(), 'utf8'), '{"items":[');
  });

  it('the local tracker reports an unreadable state and refuses to replace it or to store repeated ids', async () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-tracker-'));
    try {
      const file = path.join(cwd, '.compose/data/vision-state.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tracker = new LocalFileProvider();
      await tracker.init(cwd, {});
      await tracker.putVisionState({ items: [item], connections: [conn], gates: [] });
      const good = fs.readFileSync(file, 'utf8');
      assert.deepEqual((await tracker.getVisionState()).connections, [conn]);
      await assert.rejects(tracker.putVisionState({ items: [item, item] }), /which is repeated/);
      assert.equal(fs.readFileSync(file, 'utf8'), good);
      fs.writeFileSync(file, '{"items":[');
      await assert.rejects(tracker.getVisionState(), { code: 'VisionStateUnreadable' });
      await assert.rejects(tracker.putVisionState({ items: [item] }), { code: 'VisionStateUnreadable' });
      assert.equal(fs.readFileSync(file, 'utf8'), '{"items":[');
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
  });
});

describe('VisionStore.createItem — type: bug (#31)', () => {
  it('accepts type "bug" so a bug-mode build can create a bug item', () => {
    const item = store.createItem({ title: 'A bug', type: 'bug' });
    assert.equal(item.type, 'bug');
    assert.equal(store.items.get(item.id).type, 'bug');
  });
});

describe('a server start keeps every waiting gate (COMP-ROOM-ACCEPTANCE C3-N2)', () => {
  it('two runs of one step each keep their gate, in the store and on disk', () => {
    for (const flowId of ['run-1', 'run-2', 'run-3']) {
      store.createGate({ id: flowId + ':design_gate:1', flowId, stepId: 'design_gate', itemId: id, status: 'pending', createdAt: new Date().toISOString() });
    }
    const before = store.getPendingGates(id).map((g) => g.id);
    const restarted = new VisionStore(dataDir);
    assert.deepEqual(restarted.getPendingGates(id).map((g) => g.id), before);
    assert.equal(restarted.findPendingGate(id, 'design_gate', 'run-3').id, 'run-3:design_gate:1');
    const onDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'vision-state.json'), 'utf8')).gates;
    assert.deepEqual(onDisk.map((g) => g.id), before);
  });
});
