/**
 * StratumMcpClient.gateResolve passes what the person typed on to the engine as `note`.
 * The last test talks to the real installed engine, whichever version that is.
 */
process.env.NODE_ENV = 'test';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { StratumMcpClient } from '../lib/stratum-mcp-client.js';
import { TS_MCP_BIN } from './helpers/stratum-test-bin.js';

const TODAY = { runId: 'f1', stepId: 'review', decision: 'revise', gateToken: 't1' };

/** A client on a stand-in engine; `listTools` is the engine's answer to "which fields do you take". */
function clientOn(listTools) {
  const calls = [];
  const client = new StratumMcpClient();
  let listed = 0;
  Object.defineProperty(client, '_testClient', { value: {
    callTool: async ({ arguments: args }) => {
      calls.push(args);
      return { content: [{ type: 'text', text: '{"status":"ready"}' }] };
    },
    listTools: async () => { listed += 1; return listTools(); },
  } });
  return { client, calls, listed: () => listed };
}

const engine = (...fields) => () => ({ tools: [
  { name: 'stratum_gate_resolve', inputSchema: { properties: Object.fromEntries(fields.map((field) => [field, {}])) } },
] });
const answer = (client, remark) => client.gateResolve('f1', 'review', 'revise', remark, 'human', 't1');

async function warningsOf(run) {
  const real = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try { await run(); } finally { console.warn = real; }
  return warnings;
}

test('a remark is sent word for word as note, and the engine is asked for its fields once', async () => {
  const { client, calls, listed } = clientOn(engine('runId', 'note'));
  const warnings = await warningsOf(async () => {
    await answer(client, ' Name the refund case, ${input.x} ');
    await answer(client, 'again');
  });
  assert.deepEqual(calls, [{ ...TODAY, note: ' Name the refund case, ${input.x} ' }, { ...TODAY, note: 'again' }]);
  assert.equal(listed(), 1);
  assert.deepEqual(warnings, []);
});

test('no remark: the call is the same as before and the engine is asked nothing', async () => {
  const { client, calls, listed } = clientOn(engine('runId', 'note'));
  for (const remark of [undefined, null, '', '  \n']) await answer(client, remark);
  assert.deepEqual(calls, [TODAY, TODAY, TODAY, TODAY]);
  assert.equal(listed(), 0);
});

test('an engine without the field still gets the decision, and a warning says what was lost', async () => {
  const { client, calls } = clientOn(engine('runId'));
  const warnings = await warningsOf(() => answer(client, 'rework'));
  assert.deepEqual(calls, [TODAY]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /remark on "review" was not passed on .* takes the decision only/);
});

test('an engine that cannot list its fields gets the decision and is asked again next time', async () => {
  let fail = true;
  const { client, calls } = clientOn(() => {
    if (fail) throw new Error('timed out');
    return engine('note')();
  });
  const warnings = await warningsOf(() => answer(client, 'rework'));
  assert.match(warnings.join(), /was not passed on .* did not say/);
  fail = false;
  await answer(client, 'rework');
  assert.deepEqual(calls, [TODAY, { ...TODAY, note: 'rework' }]);
});

const SPEC = {
  version: 1,
  contracts: { Result: { value: 'string' } },
  flows: { entry: 'main', main: {
    max_rounds: 2,
    input: { name: 'string' },
    output: { from: '${work.output}', contract: 'Result' },
    steps: [
      { id: 'work', do: 'work ${input.name}', out: 'Result' },
      { id: 'review', after: ['work'], gate: { on_approve: null, on_revise: 'work', on_kill: null } },
    ],
  } },
};

test('the installed engine accepts a remark, and hands it to the reopened step when it knows the field', async (t) => {
  const stateRoot = await mkdtemp(join(tmpdir(), 'compose-gate-note-'));
  const client = new StratumMcpClient();
  try {
    await client.connect({
      command: process.env.COMPOSE_STRATUM_TS_NODE || process.execPath,
      args: [TS_MCP_BIN],
      env: { ...process.env, STRATUM_STATE_ROOT: stateRoot },
    });
    const planned = await client.plan(SPEC, 'main', { name: 'Ada' });
    await client.stepDone(planned.runId, 'work', { output: { value: 'one' } }, planned.ready[0].dispatchToken);
    const { gateToken } = (await client.audit(planned.runId)).steps.review;
    let revised;
    const warnings = await warningsOf(async () => {
      revised = await client.gateResolve(planned.runId, 'review', 'revise', 'use ${input.name}', 'human', gateToken);
    });
    assert.equal(revised.ready[0].id, 'work');
    if (warnings.length > 0) {
      assert.match(warnings[0], /takes the decision only/);
      t.diagnostic('this engine has no note field: only the decision was checked');
      return;
    }
    assert.deepEqual(revised.ready[0].gateNote, { gate: 'review', note: 'use ${input.name}' });
  } finally {
    await client.close();
    await rm(stateRoot, { recursive: true, force: true });
  }
});
