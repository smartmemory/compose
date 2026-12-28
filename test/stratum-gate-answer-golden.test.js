/**
 * Answering a gate over /api/stratum: router, client, Stratum CLI and engine are real.
 * The answer carries the `gate_token` the person was shown, and an old one is refused.
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

import { TS_CLI_BIN, TS_MCP_BIN } from './helpers/stratum-test-bin.js';

const stateRoot = mkdtempSync(join(tmpdir(), 'compose-gate-answer-'));
process.env.STRATUM_STATE_ROOT = stateRoot;
process.env.COMPOSE_STRATUM_TS_CLI_BIN = TS_CLI_BIN;

const { createStratumRouter } = await import('../server/stratum-api.js');
const { StratumMcpClient } = await import('../lib/stratum-mcp-client.js');

const SPEC = {
  version: 1,
  contracts: { Result: { value: 'string' } },
  flows: { entry: 'main', main: {
    max_rounds: 5,
    input: { name: 'string' },
    output: { from: '${work.output}', contract: 'Result' },
    steps: [
      { id: 'work', do: 'work ${input.name}', out: 'Result' },
      { id: 'review', after: ['work'], gate: { on_approve: null, on_revise: 'work', on_kill: null } },
    ],
  } },
};

const engine = new StratumMcpClient();
await engine.connect({
  command: process.env.COMPOSE_STRATUM_TS_NODE || process.execPath,
  args: [TS_MCP_BIN],
  env: { ...process.env },
});
const app = express().use(express.json()).use('/api/stratum', createStratumRouter());
const server = http.createServer(app);
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const base = `http://127.0.0.1:${server.address().port}/api/stratum`;

after(async () => {
  server.close();
  await engine.close();
  rmSync(stateRoot, { recursive: true, force: true });
});

const finishWork = async (runId) => {
  const { dispatchToken } = (await engine.resume(runId)).ready[0];
  await engine.stepDone(runId, 'work', { output: { value: 'done' } }, dispatchToken);
};
const openGate = async (runId) => (await (await fetch(`${base}/gates`)).json()).find((gate) => gate.flow_id === runId);
const answer = async (runId, action, body) => {
  const res = await fetch(`${base}/gates/${runId}/review/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

async function waitingRun() {
  const { runId } = await engine.plan(SPEC, 'main', { name: 'Ada' });
  await finishWork(runId);
  return runId;
}

test('approve, reject and revise go through with the code the person was shown', async () => {
  for (const action of ['approve', 'reject', 'revise']) {
    const runId = await waitingRun();
    const { gate_token: gateToken } = await openGate(runId);
    const res = await answer(runId, action, { gateToken, note: 'seen' });
    assert.equal(res.status, 200, `${action}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.ok, true);
    assert.equal(await openGate(runId), undefined, 'the gate is answered');
  }
});

test('an answer to an earlier round is refused and the gate stays open', async () => {
  const runId = await waitingRun();
  const { gate_token: seen } = await openGate(runId);
  assert.equal((await answer(runId, 'revise', { gateToken: seen, note: 'once more' })).status, 200);
  await finishWork(runId);

  const late = await answer(runId, 'approve', { gateToken: seen });
  assert.equal(late.status, 400);
  assert.match(late.body.error.message, /superseded/);
  assert.notEqual((await openGate(runId)).gate_token, seen);
});

test('an answer without the code says so, and is not called a conflict', async () => {
  const runId = await waitingRun();
  const res = await answer(runId, 'approve', { note: 'LGTM' });
  assert.equal(res.status, 400);
  assert.match(res.body.error.message, /Load the open questions again/);
  assert.ok(await openGate(runId), 'nothing was decided');
});
