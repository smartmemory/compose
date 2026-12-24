import path from 'node:path'; // r2: a gate decision names its project (deriveId of a bare tmp root = its basename)
/**
 * lifecycle-routes.test.js — Integration tests for lifecycle REST endpoints.
 *
 * Spins up Express with in-memory VisionStore on an ephemeral port,
 * hits endpoints via http.request, verifies responses and broadcasts.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { withGateVersion } from './helpers/gate-answer.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const { VisionStore } = await import(`${REPO_ROOT}/server/vision-store.js`);
const { attachVisionRoutes } = await import(`${REPO_ROOT}/server/vision-routes.js`);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function setupServer() {
  const tmpDir = mkdtempSync(join(tmpdir(), 'lr-test-'));
  const dataDir = join(tmpDir, 'data');
  mkdirSync(dataDir, { recursive: true });

  const featureRoot = join(tmpDir, 'docs', 'features');
  mkdirSync(join(featureRoot, 'TEST-1'), { recursive: true });

  const store = new VisionStore(dataDir);
  const item = store.createItem({ type: 'feature', title: 'Integration Test Feature' });

  const broadcasts = [];
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, {
    store,
    scheduleBroadcast: () => {},
    broadcastMessage: (msg) => broadcasts.push(msg),
    projectRoot: tmpDir,
  });

  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ tmpDir, store, item, server, port, broadcasts });
    });
  });
}

async function request(port, method, path, body) {
  body = await withGateVersion(port, path, body);
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : '';
    const req = http.request(
      { hostname: '127.0.0.1', port, path, method,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } },
      (res) => {
        let buf = '';
        res.on('data', (chunk) => buf += chunk);
        res.on('end', () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(buf) }); }
          catch { resolve({ status: res.statusCode, body: buf }); }
        });
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('lifecycle REST endpoints', () => {
  let ctx;
  beforeEach(async () => { ctx = await setupServer(); });
  afterEach(() => {
    ctx.server.close();
    rmSync(ctx.tmpDir, { recursive: true, force: true });
  });

  test('start lifecycle', async () => {
    const res = await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/start`,
      { featureCode: 'TEST-1' });
    assert.equal(res.status, 200);
    assert.equal(res.body.currentPhase, 'explore_design');
    assert.equal(res.body.featureCode, 'TEST-1');
  });

  test('start lifecycle — missing featureCode', async () => {
    const res = await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/start`, {});
    assert.equal(res.status, 400);
  });

  test('advance phase', async () => {
    await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/start`,
      { featureCode: 'TEST-1' });

    const res = await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/advance`,
      { targetPhase: 'blueprint', outcome: 'approved' });
    assert.equal(res.status, 200);
    assert.equal(res.body.from, 'explore_design');
    assert.equal(res.body.to, 'blueprint');
  });

  test('skip phase', async () => {
    await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/start`,
      { featureCode: 'TEST-1' });
    await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/advance`,
      { targetPhase: 'prd', outcome: 'approved' });

    const res = await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/skip`,
      { targetPhase: 'blueprint', reason: 'Internal feature' });
    assert.equal(res.status, 200);
    assert.equal(res.body.outcome, 'skipped');
  });

  test('kill feature', async () => {
    await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/start`,
      { featureCode: 'TEST-1' });

    const res = await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/kill`,
      { reason: 'No longer needed' });
    assert.equal(res.status, 200);
    assert.equal(res.body.phase, 'explore_design');

    const item = ctx.store.items.get(ctx.item.id);
    assert.equal(item.status, 'killed');
  });

  test('complete feature', async () => {
    await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/start`,
      { featureCode: 'TEST-1' });

    // Advance to ship
    for (const phase of ['blueprint', 'verification', 'plan', 'execute', 'docs', 'ship']) {
      await request(ctx.port, 'POST',
        `/api/vision/items/${ctx.item.id}/lifecycle/advance`,
        { targetPhase: phase, outcome: 'approved' });
    }

    const res = await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/complete`, {});
    assert.equal(res.status, 200);
    assert.ok(res.body.completedAt);

    const item = ctx.store.items.get(ctx.item.id);
    assert.equal(item.status, 'complete');
  });

  test('invalid transition → 400', async () => {
    await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/start`,
      { featureCode: 'TEST-1' });

    const res = await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/advance`,
      { targetPhase: 'execute', outcome: 'approved' });
    assert.equal(res.status, 400);
    assert.ok(res.body.error);
  });

  test('GET lifecycle', async () => {
    await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/start`,
      { featureCode: 'TEST-1' });

    const res = await request(ctx.port, 'GET',
      `/api/vision/items/${ctx.item.id}/lifecycle`);
    assert.equal(res.status, 200);
    assert.equal(res.body.currentPhase, 'explore_design');
  });

  test('GET lifecycle — no lifecycle → 404', async () => {
    const res = await request(ctx.port, 'GET',
      `/api/vision/items/${ctx.item.id}/lifecycle`);
    assert.equal(res.status, 404);
  });

  test('broadcasts emitted with correct shapes', async () => {
    ctx.broadcasts.length = 0;

    await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/start`,
      { featureCode: 'TEST-1' });

    // COMP-OBS-TIMELINE: lifecycle/start now emits lifecycleStarted + decisionEvent (dual-emission)
    const startedMsg = ctx.broadcasts.find(b => b.type === 'lifecycleStarted');
    assert.ok(startedMsg, 'lifecycleStarted must be present');
    assert.equal(startedMsg.itemId, ctx.item.id);
    assert.equal(startedMsg.phase, 'explore_design');
    assert.ok(startedMsg.timestamp);

    await request(ctx.port, 'POST',
      `/api/vision/items/${ctx.item.id}/lifecycle/advance`,
      { targetPhase: 'blueprint', outcome: 'approved' });

    // COMP-OBS-TIMELINE: lifecycle/advance also emits a decisionEvent alongside lifecycleTransition
    const transitionMsg = ctx.broadcasts.find(b => b.type === 'lifecycleTransition');
    assert.ok(transitionMsg, 'lifecycleTransition must be present');
    assert.equal(transitionMsg.from, 'explore_design');
    assert.equal(transitionMsg.to, 'blueprint');
    assert.equal(transitionMsg.outcome, 'approved');
  });
});

// ---------------------------------------------------------------------------
// MCP tool schema validation
// ---------------------------------------------------------------------------

describe('MCP tool schemas', () => {
  test('compose-mcp.js contains all lifecycle + gate tool names', async () => {
    const { readFileSync } = await import('node:fs');
    // COMP-COVERAGE-GATE: definitions live in mcp-tool-defs.js; the dispatch
    // switch stays in compose-mcp.js.
    const defs = readFileSync(join(REPO_ROOT, 'server', 'mcp-tool-defs.js'), 'utf-8');
    const source = readFileSync(join(REPO_ROOT, 'server', 'compose-mcp.js'), 'utf-8');
    const expected = [
      'get_feature_lifecycle',
      'kill_feature',
      'complete_feature',
      'approve_gate',
      'get_pending_gates',
    ];
    for (const name of expected) {
      assert.ok(defs.includes(`name: '${name}'`), `Missing tool definition: ${name}`);
      assert.ok(source.includes(`case '${name}'`), `Missing switch case: ${name}`);
    }
  });
});

// ---------------------------------------------------------------------------
// Gate REST endpoints
// ---------------------------------------------------------------------------

describe('gate REST endpoints', () => {
  let ctx;
  beforeEach(async () => { ctx = await setupServer(); });
  afterEach(() => {
    ctx.server.close();
    rmSync(ctx.tmpDir, { recursive: true, force: true });
  });

  /** Helper: start lifecycle and insert a pending gate directly. */
  function startAndCreateGate() {
    const now = new Date().toISOString();
    ctx.store.updateLifecycle(ctx.item.id, {
      currentPhase: 'explore_design',
      featureCode: 'TEST-1',
      startedAt: now,
      completedAt: null,
      killedAt: null,
      killReason: null,
    });
    const gateId = randomUUID();
    ctx.store.createGate({
      id: gateId,
      itemId: ctx.item.id,
      fromPhase: 'explore_design',
      toPhase: 'blueprint',
      status: 'pending',
      createdAt: now,
    });
    return gateId;
  }

  test('GET /api/vision/gates returns pending gates', async () => {
    const gateId = startAndCreateGate();

    const res = await request(ctx.port, 'GET', '/api/vision/gates');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.gates));
    assert.equal(res.body.gates.length, 1);
    assert.equal(res.body.gates[0].status, 'pending');
  });

  test('GET /api/vision/gates/:id returns single gate', async () => {
    const gateId = startAndCreateGate();

    const res = await request(ctx.port, 'GET',
      `/api/vision/gates/${gateId}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.id, gateId);
    assert.equal(res.body.status, 'pending');
    assert.equal(res.body.toPhase, 'blueprint');
  });

  test('POST resolve with approved normalizes outcome (AD-4: no lifecycle advance)', async () => {
    const gateId = startAndCreateGate();

    const res = await request(ctx.port, 'POST',
      `/api/vision/gates/${gateId}/resolve`,
      { workspaceId: path.basename(ctx.tmpDir), outcome: 'approved' });
    assert.equal(res.status, 200);
    assert.equal(res.body.gateOutcome, 'approve');

    // AD-4: server does NOT advance lifecycle — CLI owns transitions
    const lcRes = await request(ctx.port, 'GET',
      `/api/vision/items/${ctx.item.id}/lifecycle`);
    assert.equal(lcRes.body.currentPhase, 'explore_design');
  });

  test('POST resolve with revised normalizes outcome and keeps phase', async () => {
    const gateId = startAndCreateGate();

    const res = await request(ctx.port, 'POST',
      `/api/vision/gates/${gateId}/resolve`,
      { workspaceId: path.basename(ctx.tmpDir), outcome: 'revised', comment: 'Needs work' });
    assert.equal(res.status, 200);
    assert.equal(res.body.gateOutcome, 'revise');

    const lcRes = await request(ctx.port, 'GET',
      `/api/vision/items/${ctx.item.id}/lifecycle`);
    assert.equal(lcRes.body.currentPhase, 'explore_design');
  });

  test('POST resolve with killed normalizes outcome (AD-4: no item status change)', async () => {
    const gateId = startAndCreateGate();

    const res = await request(ctx.port, 'POST',
      `/api/vision/gates/${gateId}/resolve`,
      { workspaceId: path.basename(ctx.tmpDir), outcome: 'killed', comment: 'Cancelled' });
    assert.equal(res.status, 200);
    assert.equal(res.body.gateOutcome, 'kill');

    // AD-4: server does NOT kill item — CLI owns lifecycle
    const item = ctx.store.items.get(ctx.item.id);
    assert.notEqual(item.status, 'killed');
  });

  test('gateResolved broadcast emitted on resolve', async () => {
    const gateId = startAndCreateGate();
    ctx.broadcasts.length = 0;

    await request(ctx.port, 'POST',
      `/api/vision/gates/${gateId}/resolve`,
      { workspaceId: path.basename(ctx.tmpDir), outcome: 'approved' });

    const resolveBroadcast = ctx.broadcasts.find(b => b.type === 'gateResolved');
    assert.ok(resolveBroadcast, 'Expected gateResolved broadcast');
    assert.equal(resolveBroadcast.gateId, gateId);
    assert.equal(resolveBroadcast.itemId, ctx.item.id);
    assert.equal(resolveBroadcast.outcome, 'approve');
    assert.ok(resolveBroadcast.timestamp);
  });
});

// ---------------------------------------------------------------------------
// COMP-ROADMAP-MODES S04 — /lifecycle/start stamps the lifecycle mode (derived
// from the item type). Genesis-at-creation stays explore_design (byte-identical
// for build AND bug); per-mode genesis is deferred with the fix/plan UI wiring.
// ---------------------------------------------------------------------------

describe('lifecycle/start — mode stamping (COMP-ROADMAP-MODES)', () => {
  let ctx;
  beforeEach(async () => { ctx = await setupServer(); });
  afterEach(() => { ctx.server.close(); rmSync(ctx.tmpDir, { recursive: true, force: true }); });

  test('a feature item starts in build mode at explore_design (byte-identical)', async () => {
    const res = await request(ctx.port, 'POST', `/api/vision/items/${ctx.item.id}/lifecycle/start`, { featureCode: 'TEST-1' });
    assert.equal(res.status, 200);
    assert.equal(res.body.mode, 'build');
    assert.equal(res.body.currentPhase, 'explore_design');
  });

  test('a bug item is stamped fix mode; genesis stays explore_design (byte-identical)', async () => {
    const bug = ctx.store.createItem({ type: 'bug', title: 'A bug' });
    const res = await request(ctx.port, 'POST', `/api/vision/items/${bug.id}/lifecycle/start`, { featureCode: 'BUG-1' });
    assert.equal(res.status, 200);
    assert.equal(res.body.mode, 'fix', 'bug type → fix lifecycle mode (the new additive field)');
    assert.equal(res.body.currentPhase, 'explore_design', 'genesis-at-creation unchanged (per-mode genesis deferred)');
  });
});
