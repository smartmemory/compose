/**
 * roadmap-sm-mirror.test.js — COMP-ROADMAP-SM-MIRROR-1
 *
 * Feature records mirrored to SmartMemory through the records mirror's outbox and drain, against the
 * shared stub (test/helpers/smartmemory-stub.js). Every workspace is a mkdtemp root; no live service.
 *
 * Run: node --test test/roadmap-sm-mirror.test.js
 */

import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { makeServer } from './helpers/smartmemory-stub.js';
import { backfillFeatures, drainMirror, mirrorStatus, readOutbox } from '../lib/records-sm-mirror.js';
import { fileNarrativeEntry, setNarrativeStatus } from '../lib/roadmap-narrative-write.js';
import { featureMetadata, featureEntryFor } from '../lib/roadmap-sm-mirror.js';
import { createSmartmemoryClient } from '../lib/smartmemory-client.js';

const PORT = Number(process.env.ROADMAP_MIRROR_TEST_PORT || 19338);
const BASE = `http://127.0.0.1:${PORT}`;
const KEY_ENV = 'COMPOSE_TEST_SM_KEY_ROADMAP_MIRROR';
let root, dataDir, featuresDir, roadmapPath, stub;

function feature(code, status, description, extra = {}) {
  const dir = join(featuresDir, code);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'feature.json'), JSON.stringify({ code, description, status, updated: '2026-12-13', roadmap: { kind: 'Bug', severity: 'MEDIUM', target: 'next point release', came_from: 'X-1', ...extra } }));
}
function workspace(mirror = true) {
  root = mkdtempSync(join(tmpdir(), 'roadmap-sm-mirror-'));
  dataDir = join(root, '.compose', 'data');
  mkdirSync(dataDir, { recursive: true });
  featuresDir = join(root, 'docs', 'features');
  roadmapPath = join(root, 'docs', 'ROADMAP.md');
  writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify({ workspaceId: 'ws', smartmemory: mirror ? { enabled: true, records_mirror: true, baseUrl: BASE, apiKeyEnv: KEY_ENV, timeoutMs: 1500 } : { enabled: false } }));
  feature('BUG-A-1', 'PLANNED', 'Vector map route still lists pending rows.');
  feature('BUG-B-1', 'PLANNED', 'Second one.');
  writeFileSync(roadmapPath, '# Roadmap\n\n### BUG-A-1 — A\n\n**Status:** `PLANNED` (filed 2026-12-13)\n\ntext\n\n### BUG-B-1 — B\n\n**Status:** `PLANNED` (filed 2026-12-13)\n\ntext\n');
}
const client = () => createSmartmemoryClient({ enabled: true, baseUrl: BASE, apiKeyEnv: KEY_ENV, timeoutMs: 1500, workspaceId: 'ws' });
const drain = () => drainMirror(dataDir, { client: client(), ingest: {}, warn: () => {} });
const featureItems = (code) => [...stub.items.values()].filter((it) => it.metadata?.compose_feature_code === code);
const writes = () => stub.seen.filter((r) => r.path === '/memory/add' || r.method === 'PATCH');

describe('feature record mirror', () => {
  before(async () => {
    process.env[KEY_ENV] = 'test-key';
    stub = makeServer();
    await new Promise((res, rej) => { stub.server.once('error', rej); stub.server.listen(PORT, '127.0.0.1', res); });
  });
  after(async () => {
    delete process.env[KEY_ENV];
    stub.server.closeAllConnections();
    await new Promise((res) => stub.server.close(res));
  });
  beforeEach(() => { stub.seen.length = 0; stub.items.clear(); workspace(); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test('backfill queues every record, a drain sends them, the second run sends 0', async () => {
    const b = backfillFeatures(root, featuresDir);
    assert.deepEqual([b.queued, b.records], [2, 2]);
    const r = await drain();
    assert.equal(r.sent, 2);
    assert.equal(featureItems('BUG-A-1').length, 1);
    const item = featureItems('BUG-A-1')[0];
    assert.match(item.content, /^BUG-A-1: Vector map route still lists pending rows\.\n\nStatus: PLANNED$/);
    assert.equal(item.metadata.compose_kind, 'feature');
    assert.equal(item.metadata.compose_status, 'PLANNED');
    assert.equal(item.metadata.status, undefined, 'never a caller status key');
    const st = mirrorStatus(dataDir);
    assert.deepEqual([st.features_sent, st.pending], [2, 0]);
    const w = writes().length;
    assert.equal(backfillFeatures(root, featuresDir).queued, 0);
    assert.equal((await drain()).sent, 0);
    assert.equal(writes().length, w, 'second run sends nothing');
  });

  test('a status change through set-status queues one entry and sends one update, never a second item', async () => {
    backfillFeatures(root, featuresDir);
    await drain();
    const before = writes().length;
    setNarrativeStatus({ roadmapPath, featuresDir, code: 'BUG-A-1', status: 'IN_PROGRESS', mirrorRoot: root });
    assert.equal(readOutbox(dataDir).filter((e) => e.code === 'BUG-A-1').length, 2);
    assert.equal((await drain()).sent, 1);
    const w = writes().slice(before);
    assert.equal(w.length, 1);
    assert.equal(w[0].method, 'PATCH');
    assert.equal(featureItems('BUG-A-1').length, 1);
    assert.equal(featureItems('BUG-A-1')[0].metadata.compose_status, 'IN_PROGRESS');
    assert.match(featureItems('BUG-A-1')[0].content, /Status: IN_PROGRESS$/);
    assert.equal(featureItems('BUG-B-1')[0].metadata.compose_status, 'PLANNED');
  });

  test('several queued entries for one code send only the newest', async () => {
    setNarrativeStatus({ roadmapPath, featuresDir, code: 'BUG-A-1', status: 'IN_PROGRESS', mirrorRoot: root });
    setNarrativeStatus({ roadmapPath, featuresDir, code: 'BUG-A-1', status: 'PARTIAL', mirrorRoot: root });
    assert.equal(mirrorStatus(dataDir).pending, 1);
    assert.equal((await drain()).sent, 1);
    assert.equal(featureItems('BUG-A-1')[0].metadata.compose_status, 'PARTIAL');
  });

  test('fileNarrativeEntry queues the new record', async () => {
    fileNarrativeEntry({ roadmapPath, featuresDir, code: 'BUG-C-1', title: 'Third', priority: 'P2', mirrorRoot: root });
    assert.equal((await drain()).sent, 1);
    assert.equal(featureItems('BUG-C-1').length, 1);
  });

  test('a mirror that is off, or no mirrorRoot, queues nothing', () => {
    rmSync(root, { recursive: true, force: true });
    workspace(false);
    assert.equal(backfillFeatures(root, featuresDir).enabled, false);
    setNarrativeStatus({ roadmapPath, featuresDir, code: 'BUG-A-1', status: 'IN_PROGRESS', mirrorRoot: root });
    assert.deepEqual(readOutbox(dataDir), []);
    workspace();
    setNarrativeStatus({ roadmapPath, featuresDir, code: 'BUG-A-1', status: 'IN_PROGRESS' });
    assert.deepEqual(readOutbox(dataDir), []);
  });

  test('the metadata never names status (SmartMemory refuses a status outside its lifecycle words)', () => {
    const e = featureEntryFor({ code: 'X-1', description: 'd', status: 'PLANNED', roadmap: {} }, 'now');
    assert.equal('status' in featureMetadata(e), false);
  });
});
