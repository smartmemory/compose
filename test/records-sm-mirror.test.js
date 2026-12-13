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
// "hold": these cases pin the link rules as they were before COMP-RECORDS-SM-APPLY-SETTING-1 (a refused
// link stays refused, the workspace is never read); "apply" is covered in records-sm-drain.test.js.
const ON = () => ({ enabled: true, records_mirror: true, records_mirror_replacements: 'hold', baseUrl: BASE, apiKeyEnv: KEY_ENV, timeoutMs: 1500 });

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
const links = (s) => s.seen.filter((r) => r.method === 'POST' && r.path.endsWith('/supersede-link'));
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
    // fix r2: state and successor are content, never metadata; fix r1: the link is supersede-link.
    assert.equal(d1.metadata.state, undefined);
    assert.equal(d1.metadata.compose_successor, undefined);
    assert.equal(d1.metadata.superseded_by, d2.item_id);
    assert.equal(s.hidden.has(d1.item_id), true);
    assert.equal(d2.metadata.replaces, undefined);
    assert.deepEqual(r.links, { linked: 1, refused: 0, waiting: 0 });
    for (const add of s.seen.filter((x) => x.path === '/memory/add')) assert.equal(add.body.metadata.superseded_by, undefined);
    assert.match(a1.content, /record-ask:done A-1 Pick/);
    assert.match(d1.content, /record-decision:void D-1 Use A[\s\S]*replaced by D-2/);
    assert.equal(mirrorStatus(dataDir).pending, 0);
    const again = await drainMirror(dataDir);
    assert.equal(again.sent, 0);
    assert.equal(writes(s).length, 5); // 3 adds + 2 updates, none repeated
    assert.equal(links(s).length, 1); // one supersede-link, not repeated
  });

  test('a successor created after the void gets replaces on its own create', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'Use A', by: BY });
    voidRecord(dataDir, { id: 'D-1', why: 'superseded', by: BY, successor: 'D-9' });
    openRecord(dataDir, { id: 'D-9', kind: 'decision', title: 'Use C', by: BY });
    const s = await startStub();
    await drainMirror(dataDir);
    assert.equal(itemFor(s, 'D-1')[0].metadata.superseded_by, itemFor(s, 'D-9')[0].item_id);
    assert.equal(links(s).length, 1);
  });

  // ── fix r1: the supersede link through the service's replace path ──────────

  test('positive control: the stub refuses superseded_by on add exactly as the service does', async () => {
    const s = await startStub();
    const c = createSmartmemoryClient(ON());
    await assert.rejects(
      c.createItem({ content: 'x', memoryType: 'decision', metadata: { superseded_by: 'D-2' } }),
      (e) => e.status === 500 && /createItem failed \(HTTP 500\)/.test(e.message),
    );
    assert.equal(s.items.size, 0);
    const a = (await c.createItem({ content: 'a', memoryType: 'decision', metadata: {} })).id;
    const b = (await c.createItem({ content: 'b', memoryType: 'decision', metadata: {} })).id;
    // fix r2: on a decision the service's PATCH guard refuses it first (409 decision_history_protected);
    // on any other item core's without_caller_links drops it.
    await assert.rejects(c.updateItem(a, { metadata: { superseded_by: b } }), (e) => e.status === 409);
    const n = (await c.createItem({ content: 'n', memoryType: 'note', metadata: {} })).id;
    await c.updateItem(n, { metadata: { superseded_by: b } });
    assert.equal(s.items.get(n).metadata.superseded_by, undefined);
    assert.equal(s.items.get(a).metadata.superseded_by, undefined);
    await assert.rejects(c.supersedeLink(a, a), (e) => e.status === 400);
    const ok = await c.supersedeLink(a, b, 'why');
    assert.equal(ok.new_item_id, b);
    await assert.rejects(c.supersedeLink(a, b), (e) => e.status === 404); // a is hidden once linked
  });

  test('a free-text successor is kept as text and never linked', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'Use A', by: BY });
    voidRecord(dataDir, { id: 'D-1', why: 'superseded', by: BY, successor: 'ledger line 41234' });
    const s = await startStub();
    const r = await drainMirror(dataDir);
    assert.deepEqual({ sent: r.sent, left: r.left, failed: r.failed }, { sent: 2, left: 0, failed: undefined });
    const [d1] = itemFor(s, 'D-1');
    assert.match(d1.content, /replaced by ledger line 41234/);
    assert.equal(d1.metadata.superseded_by, undefined);
    assert.equal(links(s).length, 0);
  });

  test('a chain links the predecessor first, whatever the store order (D-1 -> D-2 -> D-3)', async () => {
    openRecord(dataDir, { id: 'D-2', kind: 'decision', title: 'two', by: BY });
    openRecord(dataDir, { id: 'D-3', kind: 'decision', title: 'three', by: BY });
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'one', by: BY });
    voidRecord(dataDir, { id: 'D-2', why: 'r', by: BY, successor: 'D-3' });
    voidRecord(dataDir, { id: 'D-1', why: 'r', by: BY, successor: 'D-2' });
    const s = await startStub();
    const warns = [];
    const r = await drainMirror(dataDir, { warn: (m) => warns.push(m) });
    assert.deepEqual(r.links, { linked: 2, refused: 0, waiting: 0 });
    assert.deepEqual(warns, []);
    const id = (rec) => itemFor(s, rec)[0].item_id;
    assert.deepEqual(links(s).map((x) => [x.path, x.body.new_item_id]), [
      [`/memory/${id('D-1')}/supersede-link`, id('D-2')],
      [`/memory/${id('D-2')}/supersede-link`, id('D-3')],
    ]);
  });

  test('a link the service refuses (409 held) is one WARNING, never blocks the queue, never retried', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'Use A', by: BY });
    openRecord(dataDir, { id: 'D-2', kind: 'decision', title: 'Use B', by: BY });
    voidRecord(dataDir, { id: 'D-1', why: 'r', by: BY, successor: 'D-2' });
    openRecord(dataDir, { id: 'A-1', kind: 'ask', title: 'later', by: BY });
    const s = await startStub();
    s.server.__linkMode = '409';
    const warns = [];
    const r = await drainMirror(dataDir, { warn: (m) => warns.push(m) });
    assert.deepEqual({ sent: r.sent, left: r.left, failed: r.failed }, { sent: 4, left: 0, failed: undefined });
    assert.deepEqual(r.links, { linked: 0, refused: 1, waiting: 0 });
    assert.equal(warns.length, 1);
    assert.match(warns[0], /refused the supersede link D-1 -> D-2 .*HTTP 409.*text only, not linked/);
    assert.match(itemFor(s, 'D-1')[0].content, /replaced by D-2/);
    assert.equal(mirrorStatus(dataDir).links_refused, 1);
    const again = await drainMirror(dataDir, { warn: (m) => warns.push(m) });
    assert.equal(again.sent, 0);
    assert.equal(links(s).length, 1);
    assert.equal(warns.length, 1);
  });

  test('a link lost to a network failure is retried next drain; one made before a crash is not redone', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'Use A', by: BY });
    openRecord(dataDir, { id: 'D-2', kind: 'decision', title: 'Use B', by: BY });
    voidRecord(dataDir, { id: 'D-1', why: 'r', by: BY, successor: 'D-2' });
    const s = await startStub();
    const real = createSmartmemoryClient(ON());
    const down = { ...real, async supersedeLink() { const e = new Error('smartmemory: supersedeLink request failed: ECONNRESET'); e.status = 0; throw e; } };
    const warns = [];
    const r1 = await drainMirror(dataDir, { client: down, warn: (m) => warns.push(m) });
    assert.deepEqual({ sent: r1.sent, failed: r1.failed }, { sent: 3, failed: 'links' });
    assert.match(warns[0], /supersede link failed .*retried on the next drain/);
    assert.equal(readMirrorState(dataDir).links['D-1'].status, 'attempted');
    // Now the link reaches the service but the process dies before the mark.
    const dies = { ...real, async supersedeLink(...a) { await real.supersedeLink(...a); throw Object.assign(new Error('process died'), { status: 0 }); } };
    await drainMirror(dataDir, { client: dies, warn: () => {} });
    assert.equal(links(s).length, 1);
    const r3 = await drainMirror(dataDir, { warn: (m) => warns.push(m) });
    assert.deepEqual(r3.links, { linked: 1, refused: 0, waiting: 0 });
    assert.match(warns.at(-1), /answered 404 after an earlier attempt; read as made then/);
    assert.equal(readMirrorState(dataDir).links['D-1'].status, 'linked');
    assert.equal(itemFor(s, 'D-1').length, 1);
    const r4 = await drainMirror(dataDir);
    assert.equal(r4.sent, 0);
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
    assert.match(itemFor(s, 'D-1')[0].content, /record-decision:done D-1/);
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

// COMP-RECORDS-SM-DRAIN-1 fix r2: the stub refuses what the service refuses on a decision
// (lib/smartmemory-decision-guards.js), and no mirror send path trips it.
describe('fix r2: SmartMemory-guarded decision fields', () => {
  beforeEach(() => workspace(ON()));

  test('the stub refuses a decision PATCH that changes a non-editable field, and allows content and echoes', async () => {
    const s = await startStub();
    const c = createSmartmemoryClient(ON());
    const { id } = await c.createItem({ content: 'x', memoryType: 'decision', metadata: { compose_record_id: 'D-9', state: 'open' } });
    await assert.rejects(c.updateItem(id, { metadata: { state: 'done' } }), (e) => e.status === 409);
    await assert.rejects(c.updateItem(id, { metadata: { compose_state: 'done' } }), (e) => e.status === 409);
    await assert.rejects(c.updateItem(id, { content: 'y', writeMode: 'replace' }), (e) => e.status === 409);
    assert.deepEqual(s.server.__decisionRefusals.map((r) => r.name), ['state', 'compose_state', '-']);
    await c.updateItem(id, { content: 'y' });
    await c.updateItem(id, { metadata: { state: 'open' } }); // an echo of the stored value changes nothing
    assert.equal(s.items.get(id).content, 'y');
    const note = await c.createItem({ content: 'n', memoryType: 'note', metadata: {} });
    await c.updateItem(note.id, { metadata: { state: 'done' } }); // only decisions are guarded
  });

  test('every send path (create, state update, void, backfill, link) passes the guards', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'Use A', by: BY });
    openRecord(dataDir, { id: 'A-1', kind: 'ask', title: 'Pick', by: BY });
    const s = await startStub();
    assert.equal((await drainMirror(dataDir)).sent, 2);
    transitionRecord(dataDir, { id: 'A-1', to: 'done', why: 'answered', by: BY });
    openRecord(dataDir, { id: 'D-2', kind: 'decision', title: 'Use B', by: BY });
    voidRecord(dataDir, { id: 'D-1', why: 'owner picked B', by: BY, successor: 'D-2' });
    const warns = [];
    const r = await drainMirror(dataDir, { warn: (m) => warns.push(m) });
    assert.deepEqual({ sent: r.sent, left: r.left, failed: r.failed }, { sent: 3, left: 0, failed: undefined }, warns.join('\n'));
    assert.equal(s.server.__decisionRefusals, undefined);
    for (const p of s.seen.filter((x) => x.method === 'PATCH')) assert.deepEqual(Object.keys(p.body), ['content']);
    for (const a of s.seen.filter((x) => x.path === '/memory/add')) {
      for (const k of ['state', 'status', 'seq', 'superseded', 'superseded_by', 'compose_successor']) assert.equal(a.body.metadata[k], undefined, k);
    }
    assert.match(itemFor(s, 'A-1')[0].content, /record-ask:done A-1 Pick[\s\S]*why: answered/);
    assert.deepEqual(r.links, { linked: 1, refused: 0, waiting: 0 });
    assert.equal(mirrorStatus(dataDir).pending, 0);
  });

  test('an update held for review is marked sent with one WARNING, never sent twice', async () => {
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'Use A', by: BY });
    const s = await startStub();
    await drainMirror(dataDir);
    transitionRecord(dataDir, { id: 'D-1', to: 'done', why: 'done', by: BY });
    const c = { updateItem: async () => ({ status: 'held', review_id: 'rv-1' }), listItems: async () => ({ items: [] }) };
    const warns = [];
    const r = await drainMirror(dataDir, { client: c, warn: (m) => warns.push(m) });
    assert.equal(r.sent, 1);
    assert.equal(warns.length, 1);
    assert.match(warns[0], /held the update of D-1@2 for review \(review rv-1\)/);
    assert.equal(readMirrorState(dataDir).items['D-1'].held_review, 'rv-1');
    assert.equal((await drainMirror(dataDir, { client: c })).sent, 0);
    void s;
  });
});
