/**
 * An approval answered outside of the program that waits for it (acceptance fault A07-X13): on the Stratum page, straight in
 * the engine. The engine is real, only the agents are stand-ins. The answer counts, the run goes on by itself, the approval
 * is closed in Compose's list, and a second answer never ends the run as failed.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PassThrough, Writable } from 'node:stream';

import { runNew } from '../lib/new.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { VALID_STATUSES } from '../server/vision-store.js';
import { TS_MCP_BIN } from './helpers/stratum-test-bin.js';
import { pollUntil } from './helpers/poll-until.js';

const LIMIT = { timeout: 30000 };
const SPEC = `
version: 1
contracts:
  Result:
    summary: string
flows:
  entry: new
  new:
    max_rounds: 5
    input:
      projectName: string
      intent: string
    output:
      from: "\${scaffold.output}"
      contract: Result
    steps:
      - id: brainstorm
        agent: claude
        do: "Write docs/discovery/brainstorm.md"
        out: Result
      - id: review_gate
        after: [brainstorm]
        gate:
          on_approve: scaffold
          on_revise: brainstorm
          on_kill: null
      - id: scaffold
        after: [review_gate]
        agent: claude
        do: "Create the folders"
        out: Result
`;

const saved = {};
let stateRoot;
let other; // the second program that answers: what the Stratum page does

async function connect() {
  const client = new StratumMcpClient();
  await client.connect({ command: process.execPath, args: [TS_MCP_BIN], env: { ...process.env, STRATUM_STATE_ROOT: stateRoot } });
  return client;
}

before(async () => {
  for (const key of ['STRATUM_STATE_ROOT', 'COMPOSE_PORT']) saved[key] = process.env[key];
  stateRoot = mkdtempSync(join(tmpdir(), 'compose-gate-elsewhere-state-'));
  process.env.STRATUM_STATE_ROOT = stateRoot;
  process.env.COMPOSE_PORT = '1'; // no server: the stored record is read from the project
  other = await connect();
});
after(async () => {
  await other?.close();
  for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  rmSync(stateRoot, { recursive: true, force: true });
});

async function startNew(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'compose-gate-elsewhere-'));
  const tty = process.stdin.isTTY;
  let stratum;
  process.stdin.isTTY = false;
  t.after(async () => { process.stdin.isTTY = tty; await stratum?.close().catch(() => {}); rmSync(cwd, { recursive: true, force: true }); });
  for (const dir of ['.compose/data', 'pipelines', 'docs/discovery']) mkdirSync(join(cwd, dir), { recursive: true });
  writeFileSync(join(cwd, '.compose', 'compose.json'), JSON.stringify({ version: 1 }));
  writeFileSync(join(cwd, 'pipelines', 'new.stratum.yaml'), SPEC);
  writeFileSync(join(cwd, 'docs', 'discovery', 'brainstorm.md'), '# Ideas\n');
  const dataDir = join(cwd, '.compose', 'data');
  const prompts = [];
  stratum = await connect();
  stratum.agentRun = async (...args) => { prompts.push(args.find((arg) => typeof arg === 'string' && arg.length > 40) ?? ''); return { text: JSON.stringify({ summary: 'done' }) }; };
  const input = new PassThrough();
  const run = runNew('Build it', { cwd, projectName: 'SHOP', stratum,
    gateOpts: { input, output: new Writable({ write(_chunk, _enc, done) { done(); } }) } });
  run.catch(() => {});
  const state = () => { try { return JSON.parse(readFileSync(join(dataDir, 'vision-state.json'), 'utf8')); } catch { return null; } };
  const waiting = () => pollUntil(() => state()?.gates?.find((g) => g.status === 'pending'), 'the approval', { timeoutMs: 20000 });
  const breakWorker = () => { stratum.agentRun = async () => { throw new Error('the worker is gone'); }; };
  return { cwd, dataDir, breakWorker, run, input, state, waiting, prompts, gate: await waiting() };
}

/** The Stratum page: it reads the open approval and answers it in the engine. */
async function answerInEngine(gate, decision, note = '') {
  const { steps } = await other.audit(gate.flowId);
  return other.gateResolve(gate.flowId, gate.stepId, decision, note, 'human', steps[gate.stepId].gateToken);
}
const buildRecord = (dataDir) => JSON.parse(readFileSync(join(dataDir, 'active-build.json'), 'utf8'));

test('approved elsewhere: a New goes on by itself and the approval is closed', LIMIT, async (t) => {
  const { run, gate, state, dataDir } = await startNew(t);
  await answerInEngine(gate, 'approve', 'good');
  assert.equal((await run).status, 'completed');
  const closed = state().gates.find((g) => g.id === gate.id);
  assert.deepEqual([closed.status, closed.outcome, closed.comment], ['resolved', 'approve', 'good']);
  assert.equal(buildRecord(dataDir).status, 'complete');
});

test('sent back elsewhere: the text reaches the next round, which asks again', LIMIT, async (t) => {
  const { run, gate, state, prompts } = await startNew(t);
  await answerInEngine(gate, 'revise', 'three more ideas');
  const again = await pollUntil(() => state().gates.find((g) => g.status === 'pending' && g.id !== gate.id), 'the second approval', { timeoutMs: 20000 });
  assert.deepEqual([state().gates[0].outcome, state().gates[0].comment], ['revise', 'three more ideas']);
  assert.ok(prompts.some((text) => text.includes('three more ideas')), 'the text of the answer reached the worker');
  await answerInEngine(again, 'approve');
  assert.equal((await run).status, 'completed');
});

test('killed elsewhere: the New ends as killed, not as failed', LIMIT, async (t) => {
  const { run, gate, state, dataDir } = await startNew(t);
  await answerInEngine(gate, 'kill', 'not this one');
  await run;
  assert.equal(state().gates[0].outcome, 'kill');
  assert.equal(buildRecord(dataDir).status, 'killed');
  assert.equal(state().items[0].status, 'planned', 'the run ended, the product did not');
});

for (const [first, second] of [['approve', 'approve'], ['revise', 'approve'], ['kill', 'approve'], ['approve', 'kill']]) {
  test(`${first} elsewhere and ${second} in Compose at once: the first counts and the run does not fail`, LIMIT, async (t) => {
    const { run, gate, state, dataDir, input } = await startNew(t);
    await answerInEngine(gate, first);
    input.write(`${second[0]}\n${second === 'approve' ? '' : 'no\n'}`); // the terminal still asks: the second answer comes in at once
    if (first === 'revise') {
      const again = await pollUntil(() => state().gates.find((g) => g.status === 'pending' && g.id !== gate.id), 'the second approval', { timeoutMs: 20000 });
      await new VisionWriter(dataDir).resolveGate(again.id, 'approve');
    }
    await run;
    assert.equal(state().gates.find((g) => g.id === gate.id).outcome, first);
    assert.equal(buildRecord(dataDir).status, first === 'kill' ? 'killed' : 'complete');
  });
}

test('A07-X15: a New killed in Compose is recorded as killed with its item planned again, one that breaks off as blocked, both words of Compose', LIMIT, async (t) => {
  const killed = await startNew(t);
  await new VisionWriter(killed.dataDir).resolveGate(killed.gate.id, 'kill', 'not this one');
  await killed.run;
  assert.deepEqual([killed.state().items[0].status, buildRecord(killed.dataDir).status], ['planned', 'killed']);

  for (const decision of ['kill', 'approve']) {
    const parked = await startNew(t);
    await new VisionWriter(parked.dataDir).updateItemStatus(parked.state().items[0].id, 'parked');
    await answerInEngine(parked.gate, decision);
    await parked.run;
    assert.equal(parked.state().items[0].status, 'parked', 'what a person set stays');
  }

  const broken = await startNew(t);
  broken.breakWorker();
  await answerInEngine(broken.gate, 'approve');
  await broken.run.catch(() => {});
  assert.deepEqual([broken.state().items[0].status, buildRecord(broken.dataDir).status], ['blocked', 'failed']);
  for (const { state } of [killed, broken]) assert.ok(VALID_STATUSES.includes(state().items[0].status));
  assert.ok(![...killed.state().gates, ...broken.state().gates].some((g) => g.status === 'pending'));
});
