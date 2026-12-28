/**
 * What a person types when they send work back stands in the prompt of the worker that redoes it.
 *
 * runBuild and the Stratum engine are real, the workers are stand-ins (no model call). Engines
 * before the gate note do not hand it out yet, so the wrapper below puts `gateNote` on the
 * reopened entries in the engine's own shape: this file is about Compose's prompts only.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { runBuild } from '../lib/build.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';
import { commitProject, removeCopies } from './helpers/commit-project.js';
import { installAgentHarness } from './helpers/ts-agent-harness.js';
import { TS_MCP_BIN } from './helpers/stratum-test-bin.js';

const REMARK = 'Name the refund case, not ${input.description}';

const HEAD = `
version: 1
contracts:
  Result:
    value: string
flows:
  entry: build
`;
const BUILD_FLOW = (work) => `
  build:
    max_rounds: 3
    input:
      featureCode: string
      description: string
      implementer_agent: string
      reviewer_agent: string
    output:
      from: \${finish.output}
      contract: Result
    steps:
${work}
      - id: review
        after: [work]
        gate:
          on_approve: finish
          on_revise: work
          on_kill: null
      - id: finish
        after: [review]
        do: "finish \${input.description}"
        out: Result
`;
const PLAIN = HEAD + BUILD_FLOW(`      - id: work
        do: "build \${input.description}"
        out: Result`);
const SCOPED = HEAD + `
  inner:
    input:
      task: string
    output:
      from: "\${make.output}"
      contract: Result
    steps:
      - id: make
        do: "make \${input.task}"
        out: Result
        ensure:
          - expr: "result.value == 'good'"
        attempts: 3
` + BUILD_FLOW(`      - id: work
        run: inner
        with:
          task: "\${input.description}"`);

/** Answers the terminal gate: each line is written once its prompt has been shown. */
function gateAnswers(script) {
  const input = new PassThrough();
  const output = new PassThrough();
  let next = 0;
  let shown = '';
  output.on('data', (chunk) => {
    shown += chunk.toString();
    if (next >= script.length || !shown.includes(script[next].prompt)) return;
    const { line } = script[next];
    next += 1;
    shown = '';
    queueMicrotask(() => input.write(`${line}\n`));
  });
  return { input, output };
}

function handOutGateNote(client) {
  let gateNote;
  const mark = (dispatch) => {
    for (const entry of gateNote ? dispatch?.ready ?? [] : []) {
      if (entry.id.split('/')[0] === 'work') entry.gateNote = gateNote;
    }
    return dispatch;
  };
  const { stepDone, gateResolve } = client;
  client.stepDone = async (...args) => mark(await stepDone.apply(client, args));
  client.gateResolve = async (...args) => {
    const dispatch = await gateResolve.apply(client, args);
    gateNote = args[2] === 'revise' ? { gate: args[1], note: args[3] } : undefined;
    return mark(dispatch);
  };
}

/** Runs one build that is sent back once with REMARK; returns every prompt a worker got. */
async function promptsOf(code, spec, answer) {
  const workspace = await mkdtemp(join(tmpdir(), 'compose-gate-remark-'));
  const saved = { STRATUM_STATE_ROOT: process.env.STRATUM_STATE_ROOT, COMPOSE_PORT: process.env.COMPOSE_PORT };
  const client = new StratumMcpClient();
  const prompts = [];
  try {
    process.env.STRATUM_STATE_ROOT = join(workspace, 'state');
    process.env.COMPOSE_PORT = '65534';
    await mkdir(join(workspace, '.compose', 'data'), { recursive: true });
    await mkdir(join(workspace, 'pipelines'));
    await mkdir(join(workspace, 'docs', 'features', code), { recursive: true });
    await writeFile(join(workspace, '.compose', 'compose.json'), JSON.stringify({ version: 2, capabilities: { stratum: true } }));
    await writeFile(join(workspace, '.compose', 'data', 'settings.json'), JSON.stringify({ policies: { review: 'gate' } }));
    await writeFile(join(workspace, 'pipelines', 'build.stratum.yaml'), spec);
    await writeFile(join(workspace, 'docs', 'features', code, 'description.md'), '# x\n');
    commitProject(workspace);
    await client.connect({
      command: process.env.COMPOSE_STRATUM_TS_NODE || process.execPath,
      args: [TS_MCP_BIN],
      env: { ...process.env },
    });
    handOutGateNote(client);
    installAgentHarness(client, () => ({
      async *run(prompt) {
        prompts.push(prompt);
        yield { type: 'assistant', content: JSON.stringify({ value: answer(prompts) }) };
      },
      interrupt() {},
      get isRunning() { return false; },
    }), workspace);
    const io = gateAnswers([
      { prompt: '\n> ', line: 'r' }, { prompt: 'Rationale: ', line: REMARK }, { prompt: '\n> ', line: 'a' },
    ]);
    await runBuild(code, {
      cwd: workspace, stratum: client, template: 'build', skipTriage: true, description: 'the order summary', gateOpts: io,
    });
    return prompts;
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await client.close();
    removeCopies(workspace);
    await rm(workspace, { recursive: true, force: true });
  }
}

const quoted = `Remark: ${JSON.stringify(REMARK)}`;

test('the worker that redoes a step gets the remark, the others do not', async () => {
  const prompts = await promptsOf('GATE-REMARK-1', PLAIN, () => 'built');
  assert.equal(prompts.length, 3, 'work, work again, finish');
  assert.deepEqual(prompts.map((prompt) => prompt.includes(quoted)), [false, true, false]);
  assert.match(prompts[1], /## Intent\nbuild the order summary/, 'the task itself is unchanged');
});

test('the fixer called for a reopened step inside a sub-flow gets the remark too', async () => {
  // First round good; after the revise the redone step misses its check once, which calls the fixer.
  const prompts = await promptsOf('GATE-REMARK-2', SCOPED, (seen) => (seen.length === 2 ? 'bad' : 'good'));
  const fixer = prompts.filter((prompt) => prompt.startsWith('Fix step '));
  assert.equal(fixer.length, 1);
  assert.ok(fixer[0].includes(quoted), fixer[0]);
});
