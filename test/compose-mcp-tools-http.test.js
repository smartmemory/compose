/**
 * compose-mcp-tools-http.test.js — Verify the _httpRequest wrapper centralizes
 * http.request boilerplate and injects X-Compose-Workspace-Id from _binding.id.
 *
 * Strategy: stand up a small in-process http server that captures incoming
 * request method/path/headers/body, then drive the 4 callsites refactored in
 * COMP-WORKSPACE-HTTP T5 (toolGetCurrentSession, toolBindSession, _postLifecycle
 * via toolKillFeature, _postGate via toolApproveGate).
 */
import { test } from 'node:test';

import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  toolGetCurrentSession,
  toolBindSession,
  toolKillFeature,
  toolBackfillCompletion,
  toolApproveGate,
  toolSetWorkspace,
} from '../server/compose-mcp-tools.js';

// COMP-DOGFOOD-EVIDENCE-GATE-1: an approving approve_gate takes a receipt the
// server re-checks, stored here (never ~/.compose). The receipt is a fresh log
// file holding the claimed line.
const _EV_DIR = mkdtempSync(join(tmpdir(), 'mcp-http-ev-'));
process.on('exit', () => rmSync(_EV_DIR, { recursive: true, force: true }));
process.env.COMPOSE_EVIDENCE_STORE = join(_EV_DIR, 'evidence.jsonl');
function receipt() {
  const p = join(_EV_DIR, 'receipt.log');
  writeFileSync(p, 'gate checks 3/3\n');
  return { kind: 'log', path: p, line: 'gate checks 3/3', at: new Date().toISOString(), by: 'test' };
}

// Helper: spin up an http server that captures every request and replies 200 JSON.
function startCaptureServer(reply = { status: 200, body: { ok: true, session: null } }) {
  const captured = [];
  const server = http.createServer((req, res) => {
    let buf = '';
    req.on('data', (chunk) => { buf += chunk; });
    req.on('end', () => {
      captured.push({
        method: req.method,
        url: req.url,
        headers: { ...req.headers },
        body: buf,
      });
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port, captured });
    });
  });
}

// Reset the module-level _binding by importing a helper. Since we can't easily
// reset module state from outside, we control it via toolSetWorkspace (which
// requires a real workspace). For the "no header" case we rely on the fact that
// _binding starts as null until something sets it. To reset between tests we
// re-import via dynamic import with a cache-buster is overkill — instead we
// test the no-binding case first, then the with-binding case.

test('T5 _httpRequest: header absent when _binding is null (initial state)', async (t) => {
  const { server, port, captured } = await startCaptureServer();
  t.after(() => server.close());
  process.env.COMPOSE_PORT = String(port);

  // toolGetCurrentSession with featureCode hits GET /api/session/current
  await toolGetCurrentSession({ featureCode: 'TEST-1' });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].method, 'GET');
  assert.match(captured[0].url, /^\/api\/session\/current\?featureCode=TEST-1$/);
  assert.equal(captured[0].headers['x-compose-workspace-id'], undefined,
    'header must be absent when _binding is null');
});

test('T5 _httpRequest: GET callsite preserves path + method (no body)', async (t) => {
  const { server, port, captured } = await startCaptureServer();
  t.after(() => server.close());
  process.env.COMPOSE_PORT = String(port);

  await toolGetCurrentSession({ featureCode: 'F-2' });
  assert.equal(captured[0].method, 'GET');
  assert.equal(captured[0].body, '');
});

test('T5 _httpRequest: POST callsite (_postLifecycle via toolKillFeature) sends JSON body', async (t) => {
  const { server, port, captured } = await startCaptureServer();
  t.after(() => server.close());
  process.env.COMPOSE_PORT = String(port);

  await toolKillFeature({ id: 'ITEM-1', reason: 'no longer needed' });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].method, 'POST');
  assert.equal(captured[0].url, '/api/vision/items/ITEM-1/lifecycle/kill');
  assert.equal(captured[0].headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(captured[0].body), { reason: 'no longer needed' });
});

test('backfill lifecycle errors include both refusal reasons and the hint', async (t) => {
  const { server, port } = await startCaptureServer({
    status: 422,
    body: { error: 'backfill refused', reasons: ['signature did not verify'], hint: 'compose guard enrol' },
  });
  t.after(() => server.close());
  process.env.COMPOSE_PORT = String(port);
  await assert.rejects(
    () => toolBackfillCompletion({ id: 'ITEM-1', reason: 'r' }),
    /backfill refused.*signature did not verify.*hint: compose guard enrol/,
  );
});

test('T5 _httpRequest: POST callsite (_postGate via toolApproveGate) sends JSON body', async (t) => {
  const { server, port, captured } = await startCaptureServer();
  t.after(() => server.close());
  process.env.COMPOSE_PORT = String(port);

  await toolApproveGate({ gateId: 'G-1', outcome: 'approved', comment: 'ok', evidence: receipt() });
  // The gate is read first: the decision names the version it is about.
  assert.deepEqual(captured.map((c) => `${c.method} ${c.url}`), ['GET /api/vision/gates/G-1', 'POST /api/vision/gates/G-1/resolve']);
  // r2: a gate decision names its project (the bound or resolved workspace); the rest of the body is unchanged.
  const { workspaceId, ...rest } = JSON.parse(captured[1].body);
  assert.equal(typeof workspaceId, 'string');
  assert.deepEqual(rest, { outcome: 'approved', comment: 'ok' });
});

test('T5 _httpRequest: POST callsite (toolBindSession) sends JSON body', async (t) => {
  const { server, port, captured } = await startCaptureServer();
  t.after(() => server.close());
  process.env.COMPOSE_PORT = String(port);

  await toolBindSession({ featureCode: 'F-BIND' });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].method, 'POST');
  assert.equal(captured[0].url, '/api/session/bind');
  assert.deepEqual(JSON.parse(captured[0].body), { featureCode: 'F-BIND' });
});

test('T5 _httpRequest: header injected when _binding.id is set, on all 4 callsites', async (t) => {
  const { server, port, captured } = await startCaptureServer();
  t.after(() => {
    server.close();
    // Best-effort: nothing public to clear _binding; remaining tests in this
    // file are above this one. Subsequent test files run in isolation per node:test.
  });
  process.env.COMPOSE_PORT = String(port);

  const root = mkdtempSync(join(tmpdir(), 'compose-mcp-http-workspace-'));
  const previousTarget = process.env.COMPOSE_TARGET;
  process.env.COMPOSE_TARGET = root;
  t.after(() => {
    if (previousTarget === undefined) delete process.env.COMPOSE_TARGET;
    else process.env.COMPOSE_TARGET = previousTarget;
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(join(root, '.compose'));
  writeFileSync(join(root, '.compose', 'compose.json'), '{}');
  toolSetWorkspace({});

  await toolGetCurrentSession({ featureCode: 'F-A' });
  await toolKillFeature({ id: 'ITEM-A', reason: 'r' });
  await toolApproveGate({ gateId: 'G-A', outcome: 'approved', evidence: receipt() });
  await toolBindSession({ featureCode: 'F-B' });

  assert.equal(captured.length, 5); // the gate is read before it is answered
  for (const c of captured) {
    assert.ok(c.headers['x-compose-workspace-id'],
      `header missing on ${c.method} ${c.url}`);
    assert.match(c.headers['x-compose-workspace-id'], /.+/);
  }
});
