/**
 * records-sm-mirror.test.js — COMP-RECORDS-SM-MIRROR-1
 *
 * The records mirror against the shared SmartMemory stub (test/helpers/smartmemory-stub.js)
 * on a reserved test port (port_check.py --reserve-test; override RECORDS_MIRROR_TEST_PORT).
 * Every store is a mkdtemp root; no hosted service, no live store.
 *
 * Run: node --test test/records-sm-mirror.test.js
 */

import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { makeServer } from './helpers/smartmemory-stub.js';
import { openRecord, transitionRecord, voidRecord, readRecord, applyRecordOps } from '../lib/records.js';
import { drainMirror, mirrorStatus, readOutbox, readMirrorState, OUTBOX_FILE, rootOfDataDir } from '../lib/records-sm-mirror.js';
import { createSmartmemoryClient } from '../lib/smartmemory-client.js';
import { run, postWriteDrain } from '../lib/records-cli.js';

const PORT = Number(process.env.RECORDS_MIRROR_TEST_PORT || 19337);
const BASE = `http://127.0.0.1:${PORT}`;
const KEY_ENV = 'SM_RECORDS_MIRROR_TEST_KEY';
const BY = 'test';

let root;
let dataDir;
let stub = null;

function workspace(smartmemory) {
  root = mkdtempSync(join(tmpdir(), 'records-sm-mirror-'));
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  const cfg = { workspaceId: 'mirror-ws', ...(smartmemory ? { smartmemory } : {}) };
  writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify(cfg));
  dataDir = join(root, '.compose', 'data');
}
const ON = () => ({ enabled: true, records_mirror: true, baseUrl: BASE, apiKeyEnv: KEY_ENV, timeoutMs: 1500 });

async function startStub() {
  stub = makeServer();
  await new Promise((resolve, reject) => {
    stub.server.once('error', reject);
    stub.server.listen(PORT, '127.0.0.1', resolve);
  });
  return stub;
}
async function stopStub() {
  if (!stub) return;
  // Drop keep-alive sockets too, or the next test's fetch reuses a socket to this closed stub.
  stub.server.closeAllConnections();
  await new Promise((resolve) => stub.server.close(resolve));
  await new Promise((resolve) => setTimeout(resolve, 20));
  stub = null;
}

function captureWarn() {
  const lines = [];
  const orig = console.warn;
  console.warn = (...a) => { lines.push(a.join(' ')); };
  return { lines, restore: () => { console.warn = orig; } };
}

const writes = (s) => s.seen.filter((r) => r.path === '/memory/add' || r.method === 'PATCH');
const itemFor = (s, id) => [...s.items.values()].filter((it) => it.metadata?.compose_record_id === id);

before(() => { process.env[KEY_ENV] = 'stub-only-key'; });
after(() => { delete process.env[KEY_ENV]; });
afterEach(async () => {
  await stopStub();
  if (root) rmSync(root, { recursive: true, force: true });
  root = null;
});

describe('mirror off (no smartmemory block, today\'s state)', () => {
  beforeEach(() => workspace(null));

  test('records work, nothing is queued, nothing is sent', async () => {
    const s = await startStub();
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'Use B', by: BY });
    openRecord(dataDir, { id: 'A-1', kind: 'ask', title: 'Pick a seat', by: BY });
    assert.equal(readRecord(dataDir, 'D-1').state, 'open');
    assert.equal(existsSync(join(dataDir, OUTBOX_FILE)), false);
    const r = await drainMirror(dataDir);
    assert.equal(r.enabled, false);
    assert.equal(s.seen.length, 0);
    assert.equal(await postWriteDrain(['open', '--root', root]), null);
    assert.equal(s.seen.length, 0);
  });

  test('a block with enabled but no records_mirror stays off', () => {
    rmSync(root, { recursive: true, force: true });
    workspace({ enabled: true, baseUrl: BASE, apiKeyEnv: KEY_ENV });
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'x', by: BY });
    assert.equal(existsSync(join(dataDir, OUTBOX_FILE)), false);
  });
});

describe('mirror on', () => {
  beforeEach(() => workspace(ON()));

  test('only decision and ask records are queued; a job is not', () => {
    openRecord(dataDir, { id: 'J-1', kind: 'job', title: 'a job', by: BY });
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'd', by: BY });
    openRecord(dataDir, { id: 'A-1', kind: 'ask', title: 'a', by: BY });
    assert.deepEqual(readOutbox(dataDir).map((e) => e.entry_id), ['D-1@1', 'A-1@1']);
  });

  test('stub down: the write succeeds, the entry stays queued, one WARNING', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'Use B', by: BY });
    openRecord(dataDir, { id: 'A-1', kind: 'ask', title: 'Pick', by: BY });
    const warns = [];
    const r = await drainMirror(dataDir, { warn: (m) => warns.push(m) });
    assert.equal(r.sent, 0);
    assert.equal(r.left, 2);
    assert.equal(r.failed, 'D-1@1');
    assert.equal(warns.length, 1);
    assert.match(warns[0], /WARNING: SmartMemory send of D-1@1 failed .* 2 entries stay queued/);
    assert.equal(mirrorStatus(dataDir).pending, 2);
    assert.equal(readRecord(dataDir, 'D-1').state, 'open');
  });

  test('stub up: drained in order, one item per record, supersede mapped', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'Use A', by: BY });
    openRecord(dataDir, { id: 'A-1', kind: 'ask', title: 'Pick', by: BY });
    openRecord(dataDir, { id: 'D-2', kind: 'decision', title: 'Use B', by: BY });
    voidRecord(dataDir, { id: 'D-1', why: 'owner picked B', by: BY, successor: 'D-2' });
    transitionRecord(dataDir, { id: 'A-1', to: 'done', why: 'answered', by: BY });
    const s = await startStub();
    const r = await drainMirror(dataDir);
    assert.deepEqual({ sent: r.sent, left: r.left }, { sent: 5, left: 0 });
    const adds = s.seen.filter((x) => x.path === '/memory/add').map((x) => x.body.metadata.compose_record_id);
    assert.deepEqual(adds, ['D-1', 'A-1', 'D-2']);
    for (const id of ['D-1', 'A-1', 'D-2']) assert.equal(itemFor(s, id).length, 1, id);
    const [d1] = itemFor(s, 'D-1');
    const [d2] = itemFor(s, 'D-2');
    const [a1] = itemFor(s, 'A-1');
    assert.equal(d1.memory_type, 'decision');
    assert.equal(d1.metadata.state, 'void');
    assert.equal(d1.metadata.superseded_by, 'D-2');
    assert.deepEqual(d2.metadata.replaces, ['D-1']);
    assert.equal(a1.metadata.state, 'done');
    assert.match(d1.content, /record-decision:void D-1 Use A[\s\S]*replaced by D-2/);
    assert.equal(mirrorStatus(dataDir).pending, 0);
    const again = await drainMirror(dataDir);
    assert.equal(again.sent, 0);
    assert.equal(writes(s).length, 6); // 3 adds + 2 updates + 1 replaces update, none repeated
  });

  test('a successor created after the void gets replaces on its own create', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'Use A', by: BY });
    voidRecord(dataDir, { id: 'D-1', why: 'superseded', by: BY, successor: 'D-9' });
    openRecord(dataDir, { id: 'D-9', kind: 'decision', title: 'Use C', by: BY });
    const s = await startStub();
    await drainMirror(dataDir);
    assert.deepEqual(itemFor(s, 'D-9')[0].metadata.replaces, ['D-1']);
    assert.equal(itemFor(s, 'D-1')[0].metadata.superseded_by, 'D-9');
  });

  test('restart mid-drain sends nothing twice', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'one', by: BY });
    openRecord(dataDir, { id: 'D-2', kind: 'decision', title: 'two', by: BY });
    openRecord(dataDir, { id: 'D-3', kind: 'decision', title: 'three', by: BY });
    const s = await startStub();
    const real = createSmartmemoryClient(ON());
    // The process "dies" right after the service accepted D-2, before the mark is written.
    const dying = {
      ...real,
      async createItem(args) {
        const res = await real.createItem(args);
        if (args.metadata.compose_record_id === 'D-2') throw new Error('process died');
        return res;
      },
    };
    const first = await drainMirror(dataDir, { client: dying, warn: () => {} });
    assert.deepEqual({ sent: first.sent, failed: first.failed }, { sent: 1, failed: 'D-2@1' });
    assert.equal(readMirrorState(dataDir).items['D-2'], undefined);
    const second = await drainMirror(dataDir);
    assert.deepEqual({ sent: second.sent, left: second.left }, { sent: 2, left: 0 });
    for (const id of ['D-1', 'D-2', 'D-3']) assert.equal(itemFor(s, id).length, 1, id);
    assert.equal(s.seen.filter((x) => x.path === '/memory/add').length, 3);
    const third = await drainMirror(dataDir);
    assert.equal(third.sent, 0);
  });

  test('an older line after a newer one for the same record is skipped, not resent', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'one', by: BY });
    transitionRecord(dataDir, { id: 'D-1', to: 'done', why: 'done', by: BY });
    const lines = readFileSync(join(dataDir, OUTBOX_FILE), 'utf8').trim().split('\n');
    writeFileSync(join(dataDir, OUTBOX_FILE), `${lines[1]}\n${lines[0]}\n`);
    const s = await startStub();
    const r = await drainMirror(dataDir);
    assert.deepEqual({ sent: r.sent, skipped: r.skipped }, { sent: 1, skipped: 1 });
    assert.equal(itemFor(s, 'D-1')[0].metadata.state, 'done');
    assert.equal(writes(s).length, 1);
  });

  test('the enqueue never throws into a write: a broken outbox is one WARNING and the record is kept', () => {
    mkdirSync(join(dataDir, OUTBOX_FILE)); // a dir where the file should be
    const w = captureWarn();
    try {
      const res = openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'kept', by: BY });
      assert.equal(res.record.id, 'D-1');
    } finally { w.restore(); }
    assert.equal(readRecord(dataDir, 'D-1').state, 'open');
    assert.equal(w.lines.length, 1);
    assert.match(w.lines[0], /WARNING: could not queue D-1 .* not mirrored/);
  });

  test('a void record stays void: the mirror never writes the store', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'one', by: BY });
    voidRecord(dataDir, { id: 'D-1', why: 'gone', by: BY });
    const before = readFileSync(join(dataDir, 'records.json'), 'utf8');
    await startStub();
    await drainMirror(dataDir);
    assert.equal(readFileSync(join(dataDir, 'records.json'), 'utf8'), before);
    assert.throws(() => transitionRecord(dataDir, { id: 'D-1', to: 'open', why: 'x', by: BY }), /void/);
  });

  test('applyRecordOps (migration) queues the decision records it touched', () => {
    applyRecordOps(dataDir, [
      { op: 'insert', record: { id: 'D-1', kind: 'decision', title: 'm1', by: BY } },
      { op: 'insert', record: { id: 'D-2', kind: 'decision', title: 'm2', by: BY } },
      { op: 'transition', id: 'D-1', to: 'void', why: 'replaced', by: BY, successor: 'D-2' },
    ]);
    assert.deepEqual(readOutbox(dataDir).map((e) => e.entry_id), ['D-1@2', 'D-2@1']);
  });

  test('CLI: mirror-status and mirror-drain', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'one', by: BY });
    assert.match(run(['mirror-status', '--root', root]), /^mirror on: 1 queued, 1 pending, 0 record\(s\) sent\nD-1@1$/);
    await startStub();
    assert.equal(await run(['mirror-drain', '--root', root]), 'mirror: 1 sent, 0 skipped, 0 left');
    assert.equal(JSON.parse(run(['mirror-status', '--root', root, '--json'])).pending, 0);
  });

  test('a store outside a workspace has no root and so no mirror', () => {
    assert.equal(rootOfDataDir(join(tmpdir(), 'x')), null);
    assert.equal(rootOfDataDir(dataDir), root);
  });
});
