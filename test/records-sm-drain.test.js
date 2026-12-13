/**
 * records-sm-drain.test.js — COMP-RECORDS-SM-DRAIN-1
 *
 * The API server's records mirror drainer (server/records-mirror-drain.js), the one-time
 * backfill (lib/records-sm-mirror.js backfillMirror, records-cli mirror-backfill) and the
 * status route, against the shared SmartMemory stub on a reserved test port
 * (port_check.py --reserve-test; override RECORDS_DRAIN_TEST_PORT), 127.0.0.1 only.
 * Every store is a mkdtemp root; no hosted service, no live store.
 *
 * Run: node --test test/records-sm-drain.test.js
 */

import { test, describe, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

import { makeServer } from './helpers/smartmemory-stub.js';
import { openRecord, transitionRecord, voidRecord } from '../lib/records.js';
import { backfillMirror, drainMirror, mirrorStatus, readOutbox } from '../lib/records-sm-mirror.js';
import { run, postWriteDrain } from '../lib/records-cli.js';
import {
  attachRecordsMirrorDrain, drainRoots, intervalMs, startRecordsMirrorDrainer, MIRROR_STATUS_ROUTE,
} from '../server/records-mirror-drain.js';

const PORT = Number(process.env.RECORDS_DRAIN_TEST_PORT || 19328);
const BASE = `http://127.0.0.1:${PORT}`;
const KEY_ENV = 'RECORDS_DRAIN_TEST_KEY';
const BY = 'test';
const ON = { enabled: true, records_mirror: true, baseUrl: BASE, apiKeyEnv: KEY_ENV, timeoutMs: 1500 };

let root;
let dataDir;
let stub = null;

function workspace(smartmemory) {
  root = mkdtempSync(join(tmpdir(), 'records-sm-drain-'));
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  setBlock(smartmemory);
  dataDir = join(root, '.compose', 'data');
}
function setBlock(smartmemory) {
  writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify({ workspaceId: 'drain-ws', ...(smartmemory ? { smartmemory } : {}) }));
}
async function startStub() {
  stub = makeServer();
  await new Promise((resolve, reject) => { stub.server.once('error', reject); stub.server.listen(PORT, '127.0.0.1', resolve); });
  return stub;
}
async function stopStub() {
  if (!stub) return;
  stub.server.closeAllConnections();
  await new Promise((resolve) => stub.server.close(resolve));
  await new Promise((resolve) => setTimeout(resolve, 20));
  stub = null;
}
const noTimers = { setInterval: () => ({ unref() {} }), clearInterval: () => {} };
const itemFor = (s, id) => [...s.items.values()].filter((it) => it.metadata?.compose_record_id === id);

/** Records written while the mirror is off: nothing queued, as in the SmartMemory store today. */
function historyWhileOff() {
  openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'Use A', by: BY });
  openRecord(dataDir, { id: 'D-2', kind: 'decision', title: 'Use B', by: BY });
  voidRecord(dataDir, { id: 'D-1', why: 'owner picked B', by: BY, successor: 'D-2' });
  openRecord(dataDir, { id: 'A-1', kind: 'ask', title: 'Pick a seat', by: BY });
  transitionRecord(dataDir, { id: 'A-1', to: 'done', why: 'answered', by: BY });
  openRecord(dataDir, { id: 'J-1', kind: 'job', title: 'a job', by: BY });
}

before(() => { process.env[KEY_ENV] = 'stub-only-key'; });
after(() => { delete process.env[KEY_ENV]; });
afterEach(async () => {
  await stopStub();
  if (root) rmSync(root, { recursive: true, force: true });
  root = null;
});

describe('backfill', () => {
  test('mirror off: nothing queued', () => {
    workspace(null);
    historyWhileOff();
    const b = backfillMirror(dataDir);
    assert.deepEqual({ enabled: b.enabled, queued: b.queued, records: b.records }, { enabled: false, queued: 0, records: 3 });
    assert.equal(readOutbox(dataDir).length, 0);
  });

  test('queues open, done and void decision/ask records once; a second run queues 0; after the drain still 0', async () => {
    workspace(null);
    historyWhileOff();
    setBlock(ON);
    const b1 = backfillMirror(dataDir);
    assert.equal(b1.queued, 3);
    assert.deepEqual(readOutbox(dataDir).map((e) => e.entry_id), ['D-1@2', 'D-2@1', 'A-1@2']);
    const b2 = backfillMirror(dataDir);
    assert.deepEqual({ queued: b2.queued, already_queued: b2.already_queued }, { queued: 0, already_queued: 3 });
    const s = await startStub();
    const r = await drainMirror(dataDir);
    assert.deepEqual({ sent: r.sent, left: r.left }, { sent: 3, left: 0 });
    const [d1] = itemFor(s, 'D-1');
    const [d2] = itemFor(s, 'D-2');
    assert.equal(d1.metadata.state, 'void');
    // fix r1: linked through supersede-link, never by add metadata.
    assert.equal(d1.metadata.compose_successor, 'D-2');
    assert.equal(d1.metadata.superseded_by, d2.item_id);
    assert.equal(d2.metadata.replaces, undefined);
    const b3 = backfillMirror(dataDir);
    assert.deepEqual({ queued: b3.queued, already_sent: b3.already_sent }, { queued: 0, already_sent: 3 });
  });

  test('a record changed while off after the backfill is queued again at its new count', () => {
    workspace(null);
    historyWhileOff();
    setBlock(ON);
    backfillMirror(dataDir);
    setBlock(null);
    transitionRecord(dataDir, { id: 'D-2', to: 'done', why: 'shipped', by: BY });
    setBlock(ON);
    const b = backfillMirror(dataDir);
    assert.equal(b.queued, 1);
    assert.equal(readOutbox(dataDir).at(-1).entry_id, 'D-2@2');
  });

  test('CLI mirror-backfill: refused to the implementer profile, allowed to the orchestrator', async () => {
    workspace(null);
    historyWhileOff();
    setBlock(ON);
    assert.throws(() => run(['mirror-backfill', '--root', root], { env: { COMPOSE_SESSION_PROFILE: 'implementer' } }), (e) => e.refused === true);
    assert.equal(readOutbox(dataDir).length, 0);
    const out = JSON.parse(await run(['mirror-backfill', '--root', root, '--json'], { env: {} }));
    assert.equal(out.queued, 3);
    const again = await run(['mirror-backfill', '--root', root], { env: {} });
    assert.match(again, /^mirror backfill: 0 queued, 3 already queued/);
  });
});

describe('shell write with no key', () => {
  test('postWriteDrain does not try a drain when the key env is unset (the server sends it)', async () => {
    workspace(ON);
    const s = await startStub();
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'x', by: BY });
    assert.equal(await postWriteDrain(['open', '--root', root], { env: {} }), null);
    assert.equal(s.seen.length, 0);
    assert.equal(mirrorStatus(dataDir).pending, 1);
  });
});

describe('drainer', () => {
  test('stub down: one WARNING per failure streak; stub up: drains, says ok again, next failure warns again', async () => {
    workspace(ON);
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'a', by: BY });
    openRecord(dataDir, { id: 'A-1', kind: 'ask', title: 'b', by: BY });
    const warns = [];
    const infos = [];
    const d = startRecordsMirrorDrainer({ roots: [root], interval: 60_000, warn: (m) => warns.push(m), info: (m) => infos.push(m), timers: noTimers, runAtStart: false });
    await d.tick();
    await d.tick();
    await d.tick();
    assert.equal(warns.length, 1, warns.join('\n'));
    assert.match(warns[0], /WARNING: SmartMemory send of D-1@1 failed/);
    assert.equal(d.state.stores[root].failing, true);
    const s = await startStub();
    await d.tick();
    assert.equal(d.state.stores[root].failing, false);
    assert.match(infos.join('\n'), /drain ok again \(2 sent, 0 left\)/);
    assert.equal(itemFor(s, 'D-1').length, 1);
    assert.equal(mirrorStatus(dataDir).pending, 0);
    await stopStub();
    openRecord(dataDir, { id: 'D-3', kind: 'decision', title: 'c', by: BY });
    await d.tick();
    assert.equal(warns.length, 2);
  });

  test('one pass at a time: a tick during a running pass is skipped', async () => {
    workspace(ON);
    let release;
    let calls = 0;
    const drain = async () => { calls += 1; await new Promise((r) => { release = r; }); return { enabled: true, sent: 0, skipped: 0, left: 0 }; };
    const d = startRecordsMirrorDrainer({ roots: [root], interval: 60_000, drain, warn: () => {}, info: () => {}, timers: noTimers, runAtStart: false });
    const first = d.tick();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(await d.tick(), { busy: true });
    release();
    await first;
    assert.equal(calls, 1);
  });

  test('a drain is capped at max entries; the rest stay queued for the next tick', async () => {
    workspace(ON);
    for (let i = 1; i <= 5; i++) openRecord(dataDir, { id: `D-${i}`, kind: 'decision', title: `d${i}`, by: BY });
    await startStub();
    const d = startRecordsMirrorDrainer({ roots: [root], interval: 60_000, max: 2, warn: () => {}, info: () => {}, timers: noTimers, runAtStart: false });
    await d.tick();
    assert.deepEqual({ sent: d.state.stores[root].last.sent, left: d.state.stores[root].last.left }, { sent: 2, left: 3 });
    await d.tick();
    await d.tick();
    assert.equal(mirrorStatus(dataDir).pending, 0);
  });

  test('a store with the mirror off is not drained; switching it on needs no restart', async () => {
    workspace(null);
    let calls = 0;
    const drain = async () => { calls += 1; return { enabled: true, sent: 0, skipped: 0, left: 0 }; };
    const d = startRecordsMirrorDrainer({ roots: [root], interval: 60_000, drain, warn: () => {}, info: () => {}, timers: noTimers, runAtStart: false });
    await d.tick();
    assert.equal(calls, 0);
    setBlock(ON);
    await d.tick();
    assert.equal(calls, 1);
  });

  test('a drain that throws is one WARNING and never escapes the tick', async () => {
    workspace(ON);
    const warns = [];
    const drain = async () => { throw new Error('boom'); };
    const d = startRecordsMirrorDrainer({ roots: [root], interval: 60_000, drain, warn: (m) => warns.push(m), info: () => {}, timers: noTimers, runAtStart: false });
    await d.tick();
    await d.tick();
    assert.equal(warns.length, 1);
    assert.match(warns[0], /WARNING: drain of .* failed \(boom\)/);
  });

  test('roots and interval', () => {
    assert.deepEqual(drainRoots('/a', { COMPOSE_RECORDS_ROOT: '/b' }), ['/a', '/b']);
    assert.deepEqual(drainRoots('/a', { COMPOSE_RECORDS_ROOT: '/a/' }), ['/a']);
    assert.deepEqual(drainRoots('/a', {}), ['/a']);
    assert.equal(intervalMs({}), 60_000);
    assert.equal(intervalMs({ records_mirror_interval_s: 30 }), 30_000);
    assert.equal(intervalMs({ records_mirror_interval_s: 1 }), 5_000);
    assert.equal(intervalMs({ records_mirror_interval_s: 'x' }), 60_000);
  });
});

describe('GET /api/records/mirror/status', () => {
  async function get(app, path = MIRROR_STATUS_ROUTE) {
    const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
      return { status: res.status, body: await res.json().catch(() => null) };
    } finally { server.close(); }
  }

  test('per store counts and drain state; corrupt mark is an error row, not a 500', async () => {
    workspace(ON);
    openRecord(dataDir, { id: 'D-1', kind: 'decision', title: 'a', by: BY });
    const other = mkdtempSync(join(tmpdir(), 'records-sm-drain-b-'));
    mkdirSync(join(other, '.compose', 'data'), { recursive: true });
    writeFileSync(join(other, '.compose', 'data', 'records-sm-mirror-state.json'), '{not json');
    try {
      const app = express();
      const { mounted } = attachRecordsMirrorDrain(app, { startupRoot: root, env: { COMPOSE_RECORDS_ROOT: other }, deps: { timers: noTimers, runAtStart: false, warn: () => {}, info: () => {} } });
      assert.equal(mounted, true);
      const { status, body } = await get(app);
      assert.equal(status, 200);
      assert.equal(body.stores.length, 2);
      assert.deepEqual({ enabled: body.stores[0].enabled, queued: body.stores[0].queued, pending: body.stores[0].pending }, { enabled: true, queued: 1, pending: 1 });
      assert.match(body.stores[1].error, /JSON|Unexpected|position/);
    } finally { rmSync(other, { recursive: true, force: true }); }
  });

  test('remote mode: route absent', async () => {
    workspace(ON);
    const app = express();
    const { mounted } = attachRecordsMirrorDrain(app, { remote: true, startupRoot: root, env: {}, deps: { timers: noTimers, runAtStart: false, warn: () => {}, info: () => {} } });
    assert.equal(mounted, false);
    const { status } = await get(app);
    assert.equal(status, 404);
  });
});
