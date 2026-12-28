/** gate-answer.js: one approval, two places to answer it. The New run and the feature build both wait with it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Writable } from 'node:stream';

import { waitForGateAnswer } from '../lib/gate-answer.js';
import { pollGateResolution } from '../lib/build.js';
import { GateInputUnavailableError } from '../lib/gate-prompt.js';
import { VisionWriter } from '../lib/vision-writer.js';

const silent = () => new Writable({ write(_chunk, _enc, done) { done(); } });

test('an engine waiting for the old round never receives a replacement as an approval', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'test_compose_rounds_'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const writer = new VisionWriter(folder);
  const gates = [1, 2].map(round => ({ id: 'run:plan:' + round, itemId: 'i', stepId: 'plan',
    flowId: 'run', status: 'pending', round, createdAt: new Date().toISOString() }));
  writeFileSync(writer.filePath, JSON.stringify({ items: [], gates }));
  assert.equal((await writer.getGate(gates[0].id, {})).status, 'superseded');
  await assert.rejects(pollGateResolution(writer, gates[0].id, 5, null, { direct: true }),
    error => error.code === 'GATE_REPLACED' && error.supersededBy === gates[1].id);
  await assert.rejects(waitForGateAnswer({ step_id: 'plan' }, {
    writer, gateId: gates[0].id, poll: pollGateResolution, fromPage: true, signal: AbortSignal.timeout(1500),
  }), error => error.code === 'GATE_REPLACED' && error.supersededBy === gates[1].id);
  assert.equal((await writer.getGate(gates[1].id, {})).status, 'pending');
});

// The same wait, as a feature build uses it when its server did not answer for a moment.
test('with no terminal and a page that can answer, a closed input does not end the wait', async (t) => {
  const dataDir = join(mkdtempSync(join(tmpdir(), 'compose-gate-answer-')), '.compose', 'data');
  const before = { port: process.env.COMPOSE_PORT, tty: process.stdin.isTTY };
  process.env.COMPOSE_PORT = '1';
  t.after(() => {
    if (before.port === undefined) delete process.env.COMPOSE_PORT; else process.env.COMPOSE_PORT = before.port;
    process.stdin.isTTY = before.tty;
    rmSync(join(dataDir, '..', '..'), { recursive: true, force: true });
  });
  mkdirSync(dataDir, { recursive: true });
  process.stdin.isTTY = false;
  const writer = new VisionWriter(dataDir);
  const gateId = await writer.createGate('f', 'plan_gate', 'item', { round: 1 });
  const ask = (pageAlive) => waitForGateAnswer({ step_id: 'plan_gate' }, {
    prompt: { output: silent(), timeoutMs: 20 }, writer, gateId, poll: pollGateResolution, pageAlive: async () => pageAlive });
  await assert.rejects(ask(false), GateInputUnavailableError);
  const answer = ask(true);
  setTimeout(() => writer.resolveGate(gateId, 'revise', 'more detail'), 200);
  assert.deepEqual(await answer, { outcome: 'revise', rationale: 'more detail', from: 'page' });
});
