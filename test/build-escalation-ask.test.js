/**
 * test/build-escalation-ask.test.js: a bug fix that needed many tries asks for a second opinion as an approval
 * (COMP-V2-ACCEPTANCE-FIXES-1, A09-K5). It asked in the terminal of the server only, and stood there for ever.
 */

import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { runBuild } from '../lib/build.js';
import { lookupBuildCancel } from '../lib/build-cancel.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { isGatePending } from '../src/lib/pipeline-steps.js';
import { runBuildWithAgentFactory } from './helpers/ts-agent-harness.js';
import { deadPortSync } from './helpers/dead-port.js';
import { pollUntil } from './helpers/poll-until.js';
import { TS_MCP_BIN } from './helpers/stratum-test-bin.js';

const OPTS = { skip: !existsSync(TS_MCP_BIN) && 'TS engine unavailable', timeout: 60_000 };
const CODE = 'BUG-ASK-1';
const PIPELINE = `version: 1
contracts:
  PhaseResult:
    phase: string
    artifact: string
    outcome: string
    summary: string
flows:
  entry: work
  work:
    input:
      task: string?
    output:
      from: "\${after.output}"
      contract: PhaseResult
    steps:
      - id: retro_check
        agent: claude
        do: "do retro_check"
        out: PhaseResult
        attempts: 1
      - id: after
        agent: claude
        do: "do after"
        out: PhaseResult
        attempts: 1
        after: [retro_check]
`;
const REVIEW = JSON.stringify({
  summary: 'the cache is stale',
  findings: [{ lens: 'general', file: 'a.js', line: 1, severity: 'must-fix', finding: 'the cache is never emptied', confidence: 9 }],
});

/** Start the fix of a bug that was tried five times. `terminal`: the process has one, as a server started by hand does. */
function start(t, { terminal = true, options = {} } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'escalation-ask-')));
  const put = (file, text) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
  put('.compose/compose.json', JSON.stringify({ version: 2, workspaceId: 'escalation-ask', capabilities: { stratum: true } }));
  put('.compose/debug-state.json', JSON.stringify({ attempt: { [CODE]: { count: 5, isVisual: false } } }));
  put('pipelines/bug-fix.stratum.yaml', PIPELINE);
  put(`docs/bugs/${CODE}/description.md`, `# ${CODE}\n`);
  const git = (...args) => execFileSync('git', args, { cwd: dir });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@t.t');
  git('config', 'user.name', 't');
  git('add', '-A');
  git('commit', '-qm', 'first state');

  const port = process.env.COMPOSE_PORT;
  const tty = [process.stdin.isTTY, process.stdout.isTTY];
  process.env.COMPOSE_PORT = String(deadPortSync());
  process.stdin.isTTY = terminal;
  process.stdout.isTTY = terminal;
  const said = [];
  const real = { log: console.log, warn: console.warn };
  console.log = (...a) => said.push(a.join(' '));
  console.warn = (...a) => said.push(a.join(' '));
  const asked = []; // which agents ran, besides the steps
  const factory = () => ({
    async *run(prompt) {
      const id = prompt.match(/step "([^"]+)"/)?.[1];
      if (!id) asked.push(prompt);
      yield { type: 'assistant', content: id ? JSON.stringify({ phase: id, artifact: 'x', outcome: 'complete', summary: `${id} done` }) : REVIEW };
    },
    interrupt() {}, get isRunning() { return false; },
  });
  const data = join(dir, '.compose', 'data');
  const read = (file) => { try { return JSON.parse(readFileSync(join(data, file), 'utf8')); } catch { return null; } };
  const run = runBuildWithAgentFactory(runBuild, CODE, {
    cwd: dir, mode: 'bug', template: 'bug-fix', connectorFactory: factory, description: 'it is slow', skipTriage: true, ...options,
  });
  run.catch(() => {});
  t.after(async () => {
    lookupBuildCancel(read('active-build.json')?.flowId)?.cancel('test_end');
    await Promise.race([run.catch(() => {}), new Promise((done) => setTimeout(done, 3000).unref())]);
    Object.assign(console, real);
    [process.stdin.isTTY, process.stdout.isTTY] = tty;
    if (port === undefined) delete process.env.COMPOSE_PORT; else process.env.COMPOSE_PORT = port;
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    run, said, asked, read,
    gates: () => read('vision-state.json')?.gates ?? [],
    writer: new VisionWriter(data, { workspaceId: 'escalation-ask' }),
    pending: (stepId) => pollUntil(() => read('vision-state.json')?.gates?.find((g) => g.status === 'pending' && g.stepId === stepId), `the approval ${stepId}`),
  };
}

test('A09-K5: a fix started by the page asks for the second opinion as an approval, shown on Home, and the page answers it', OPTS, async (t) => {
  const it = start(t, { options: { startRequest: 'r-1' } });
  const first = await it.pending('second_opinion_gate');
  assert.match(first.summary, /second opinion/);
  assert.match(first.summary, /Approve/);
  const build = await pollUntil(() => { const b = it.read('active-build.json'); return b?.currentStepId === 'second_opinion_gate' && b; }, 'the build waits');
  const { items, gates } = it.read('vision-state.json');
  assert.equal(isGatePending(build, gates, items.map((item) => ({ ...item, featureCode: item.featureCode ?? CODE }))), true, 'Home says that the build waits');
  assert.equal(it.asked.length, 0, 'nothing runs before the answer');
  await it.writer.resolveGate(first.id, 'approve');

  const second = await it.pending('draft_patch_gate');
  assert.equal(it.asked.length, 1, 'the second opinion was given');
  await it.writer.resolveGate(second.id, 'kill', 'not now');
  assert.equal((await it.run).status, 'complete', 'no is an answer to this question, not the end of the build');
  assert.equal(it.asked.length, 1, 'no agent drafted a patch');
  assert.deepEqual(it.gates().map((g) => [g.stepId, g.status, g.outcome]), [['second_opinion_gate', 'resolved', 'approve'], ['draft_patch_gate', 'resolved', 'kill']]);
});

test('A09-K5: a stop ends the wait for the second opinion, and no approval stays open', OPTS, async (t) => {
  const it = start(t, { options: { startRequest: 'r-2' } });
  await it.pending('second_opinion_gate');
  lookupBuildCancel(it.read('active-build.json').flowId).cancel('build_cancelled');
  const result = await it.run.catch((error) => error);
  assert.notEqual(result?.status, 'complete');
  assert.equal(it.asked.length, 0);
  assert.equal(it.gates().filter((g) => g.status === 'pending').length, 0);
});

test('A09-K5: without a page and a terminal the build goes on without the second opinion and says so', OPTS, async (t) => {
  const it = start(t, { terminal: false });
  assert.equal((await it.run).status, 'complete');
  assert.equal(it.asked.length, 0);
  assert.deepEqual(it.gates(), []);
  assert.ok(it.said.some((line) => /second opinion.*nobody can answer/i.test(line)), it.said.join('\n'));
});

test('A09-K5: nobody answers in time: the build goes on without the second opinion and says so', OPTS, async (t) => {
  const timeout = process.env.COMPOSE_GATE_TIMEOUT;
  process.env.COMPOSE_GATE_TIMEOUT = '1500';
  t.after(() => { if (timeout === undefined) delete process.env.COMPOSE_GATE_TIMEOUT; else process.env.COMPOSE_GATE_TIMEOUT = timeout; });
  const it = start(t, { terminal: false, options: { startRequest: 'r-3' } });
  assert.equal((await it.run).status, 'complete');
  assert.equal(it.asked.length, 0);
  assert.equal(it.gates().filter((g) => g.status === 'pending').length, 0);
  assert.ok(it.said.some((line) => /second opinion.*nobody answered/i.test(line)), it.said.join('\n'));
});
