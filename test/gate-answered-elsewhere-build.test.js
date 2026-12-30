/**
 * An approval of a build answered outside of the program that waits for it (acceptance fault A07-X13), for a feature and for a
 * bug fix, and answered while no program ran at all. The engine is real, only the agents are stand-ins.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { runBuild } from '../lib/build.js';
import { recordOfRun } from '../lib/build-record.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { settledElsewhere } from '../server/gate-by-run.js';
import { installAgentHarness } from './helpers/ts-agent-harness.js';
import { commitProject, removeCopies } from './helpers/commit-project.js';
import { pollUntil } from './helpers/poll-until.js';
import { TS_MCP_BIN } from './helpers/stratum-test-bin.js';

const LIMIT = { timeout: 60_000 };
const PROGRAM = 'COMPOSE_TEST_WAITING_BUILD'; // this file as the program that waits, see the end
const FEATURE = { template: 'build', flow: 'build', input: ['featureCode', 'description', 'implementer_agent', 'reviewer_agent'] };
const BUG = { template: 'bug-fix', mode: 'bug', flow: 'fix', input: ['task'] };

const spec = ({ flow, input }) => `
version: 1
contracts:
  Result:
    value: string
flows:
  entry: ${flow}
  ${flow}:
    max_rounds: 3
    input:
${input.map((name) => `      ${name}: string`).join('\n')}
    output:
      from: \${finish.output}
      contract: Result
    steps:
      - id: work
        do: "the work"
        out: Result
      - id: review
        after: [work]
        gate:
          on_approve: finish
          on_revise: work
          on_kill: null
          max_rounds: 3
      - id: finish
        after: [review]
        do: "the end"
        out: Result
`;

async function connect() {
  const client = new StratumMcpClient();
  await client.connect({ command: process.execPath, args: [TS_MCP_BIN], env: { ...process.env } });
  return client;
}

/** The engines of builds that still run: a case that broke off closes them, else this file never ends. */
const open = new Set();

/** Start the build in this process. Every agent answers at once; `prompts` gets what each was asked. */
async function build(root, kind, prompts = [], gateOpts = { input: new PassThrough(), output: new PassThrough().resume() }, code = 'SHOP') {
  const stratum = await connect();
  const agent = () => ({
    async *run(prompt) {
      prompts.push(prompt);
      yield { type: 'assistant', content: JSON.stringify({ value: 'built' }) };
      yield { type: 'system', subtype: 'complete', agent: 'stub' };
    },
    interrupt() {},
    get isRunning() { return false; },
  });
  installAgentHarness(stratum, agent, root);
  const { template, mode } = kind;
  open.add(stratum);
  try {
    return await runBuild(code, {
      cwd: root, stratum, template, ...(mode && { mode }), skipTriage: true, description: 'the shop',
      gateOpts,
    });
  } finally { open.delete(stratum); await stratum.close().catch(() => {}); }
}

if (process.env[PROGRAM]) {
  const { root, kind } = JSON.parse(process.env[PROGRAM]);
  await build(root, kind);
  process.exit(0);
}

const saved = {};
let stateRoot;
let other; // the second program that answers: what the Stratum page does

before(async () => {
  for (const key of ['STRATUM_STATE_ROOT', 'COMPOSE_PORT']) saved[key] = process.env[key];
  stateRoot = mkdtempSync(join(tmpdir(), 'compose-gate-build-state-'));
  Object.assign(process.env, { STRATUM_STATE_ROOT: stateRoot, COMPOSE_PORT: '65534' });
  other = await connect();
});
after(async () => {
  await other?.close();
  for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  rmSync(stateRoot, { recursive: true, force: true });
});

function project(t, kind) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'compose-gate-build-')));
  t.after(async () => {
    for (const stratum of open) await stratum.close().catch(() => {});
    removeCopies(root);
    rmSync(root, { recursive: true, force: true });
  });
  for (const dir of ['.compose/data', 'pipelines', 'docs/features/SHOP', 'docs/bugs/SHOP']) mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify({ version: 2, capabilities: { stratum: true } }));
  writeFileSync(join(root, '.compose', 'data', 'settings.json'), JSON.stringify({ policies: { review: 'gate' } }));
  writeFileSync(join(root, 'pipelines', `${kind.template}.stratum.yaml`), spec(kind));
  writeFileSync(join(root, 'docs', 'features', 'SHOP', 'description.md'), '# Shop\n');
  writeFileSync(join(root, 'docs', 'bugs', 'SHOP', 'description.md'), '# Shop is broken\n');
  commitProject(root);
  const read = (name) => { try { return JSON.parse(readFileSync(join(root, '.compose', 'data', name), 'utf8')); } catch { return null; } };
  const gates = () => read('vision-state.json')?.gates ?? [];
  return {
    root, gates,
    record: () => read('active-build.json'),
    waiting: (round) => pollUntil(() => gates().find((g) => g.status === 'pending' && g.round >= round), `approval ${round}`, { timeoutMs: 40_000 }),
  };
}

/** The Stratum page of another program: it reads the open approval and answers it in the engine. */
async function answerInEngine(gate, decision, note = '') {
  const { steps } = await other.audit(gate.flowId);
  return other.gateResolve(gate.flowId, gate.stepId, decision, note, 'human', steps[gate.stepId].gateToken);
}

test('an unattended approval is recorded as a system decision', LIMIT, async t => {
  const it = project(t, FEATURE);
  await build(it.root, FEATURE, [], { nonInteractive: true });
  const gate = it.gates().find(g => g.stepId === 'review');
  assert.equal(gate.outcome, 'approve');
  assert.equal(gate.resolvedBy, 'system');
});

for (const [name, kind] of [['a feature', FEATURE], ['a bug fix', BUG]]) {
  test(`the build of ${name}: sent back elsewhere, then approved elsewhere, and it goes on by itself`, LIMIT, async (t) => {
    const it = project(t, kind);
    const prompts = [];
    const run = build(it.root, kind, prompts);
    run.catch(() => {});
    const first = await it.waiting(0);
    await answerInEngine(first, 'revise', 'the basket is missing');
    const second = await it.waiting((first.round ?? 0) + 1);
    assert.match(prompts.at(-1), /the basket is missing/, 'the text reaches the next round');
    await answerInEngine(second, 'approve');
    await run;
    assert.equal(it.record().status, 'complete');
    assert.deepEqual(it.gates().map((g) => [g.status, g.outcome]), [['resolved', 'revise'], ['resolved', 'approve']]);
  });

  test(`the build of ${name}: sent back in the terminal, the approval keeps the text`, LIMIT, async (t) => {
    const it = project(t, kind);
    const input = new PassThrough(), output = new PassThrough();
    const typed = ['r', 'the basket is missing', 'a'];
    output.on('data', (text) => { if (/> $|Rationale: $/.test(String(text)) && typed.length) input.write(typed.shift() + '\n'); });
    await build(it.root, kind, [], { input, output });
    assert.deepEqual(it.gates().map((g) => [g.outcome, g.comment]), [['revise', 'the basket is missing'], ['approve', 'approved']]);
  });

  test(`the build of ${name}: killed elsewhere, it ends as killed`, LIMIT, async (t) => {
    const it = project(t, kind);
    const run = build(it.root, kind);
    run.catch(() => {});
    await answerInEngine(await it.waiting(0), 'kill', 'not now');
    await run.catch(() => {});
    assert.equal(it.record().status, 'killed');
    assert.deepEqual(it.gates().map((g) => [g.status, g.outcome, g.comment]), [['resolved', 'kill', 'not now']]);
  });

  test(`the build of ${name}: approved elsewhere while its program was gone, then continued`, LIMIT, async (t) => {
    const it = project(t, kind);
    const program = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
      env: { ...process.env, NODE_TEST_CONTEXT: '', [PROGRAM]: JSON.stringify({ root: it.root, kind }) }, stdio: 'ignore',
    });
    t.after(() => program.kill('SIGKILL'));
    const gate = await it.waiting(0);
    const ended = once(program, 'exit');
    program.kill('SIGKILL');
    await ended;
    await answerInEngine(gate, 'approve');
    const prompts = [];
    await build(it.root, kind, prompts);
    assert.equal(it.record().status, 'complete');
    assert.equal(it.record().flowId, gate.flowId, 'the same run went on');
    assert.equal(prompts.length, 1, 'only the step after the approval was left');
    // Its record is closed by the open server, at the latest two seconds later (test/gate-answered-on-pages.test.js).
    assert.deepEqual(settledElsewhere(it.gates()[0], join(it.root, '.compose', 'data')), { outcome: 'approve', comment: '' });
  });
}

const PLAN = { template: 'plan', mode: 'plan', flow: 'plan', input: ['projectName', 'intent'] };
const RECORD = 'docs/features/SHOP/feature.json';
const put = (it, status) => writeFileSync(join(it.root, RECORD), JSON.stringify({ code: 'SHOP', description: 'the shop', status }));
const recordWord = (it) => JSON.parse(readFileSync(join(it.root, RECORD), 'utf8')).status;
const itemOf = (it) => JSON.parse(readFileSync(join(it.root, '.compose/data/vision-state.json'), 'utf8')).items.find((i) => i.lifecycle?.featureCode === 'SHOP' || i.featureCode === 'SHOP');

// Fix 24, point 1: "Kill at an approval ends this build only."
for (const [name, kind, withRecord] of [['a feature', FEATURE, true], ['a feature without a record', FEATURE, false], ['a bug fix', BUG, false], ['a plan', PLAN, true]]) {
  test(`${name}: turned down at an approval, the build is killed and the item is planned again`, LIMIT, async (t) => {
    const it = project(t, kind);
    if (withRecord) put(it, 'PLANNED');
    const run = build(it.root, kind);
    run.catch(() => {});
    const gate = await it.waiting(0);
    assert.equal(itemOf(it).status, 'in_progress');
    await answerInEngine(gate, 'kill', 'not now');
    await run.catch(() => {});
    assert.equal(it.record().status, 'killed', 'the build');
    assert.equal(itemOf(it).status, 'planned', 'the item');
    assert.notEqual(itemOf(it).lifecycle?.currentPhase, 'killed');
    if (withRecord) assert.equal(recordWord(it), 'PLANNED');
    assert.deepEqual(it.gates().map((g) => [g.outcome, g.comment]), [['kill', 'not now']]);
    const again = build(it.root, kind); // and it can be started again
    again.catch(() => {});
    const next = await pollUntil(() => it.gates().find((g) => g.status === 'pending' && g.flowId !== gate.flowId), 'the approval of the next build', { timeoutMs: 40_000 });
    assert.equal(itemOf(it).status, 'in_progress');
    await answerInEngine(next, 'kill', 'again not');
    await again.catch(() => {});
    assert.equal(itemOf(it).status, 'planned');
  });
}

for (const word of ['killed', 'blocked']) { // superseded and parked take the line of killed
  for (const end of ['turned down', 'failed']) {
    test(`a person sets the feature to ${word} while its build waits: ${end}, the build changes neither item nor record`, LIMIT, async (t) => {
      const it = project(t, FEATURE);
      put(it, 'PLANNED');
      let broken = false;
      const run = build(it.root, FEATURE, { push: () => { if (broken) throw new Error('the worker is gone'); } });
      run.catch(() => {});
      const gate = await it.waiting(0);
      await new VisionWriter(join(it.root, '.compose', 'data')).updateItemStatus(itemOf(it).id, word);
      put(it, word.toUpperCase());
      broken = true;
      await answerInEngine(gate, end === 'failed' ? 'approve' : 'kill', 'no');
      await run.catch(() => {});
      assert.equal(it.record().status, end === 'failed' ? 'failed' : 'killed');
      assert.deepEqual([itemOf(it).status, recordWord(it)], [word, word.toUpperCase()]);
    });
  }
}

test('a failed build: the item says blocked, the record is planned', LIMIT, async (t) => {
  const it = project(t, FEATURE);
  put(it, 'PLANNED');
  await build(it.root, FEATURE, { push: () => { throw new Error('the worker is gone'); } }).catch(() => {});
  assert.deepEqual([it.record().status, itemOf(it).status, recordWord(it)], ['failed', 'blocked', 'PLANNED']);
});

test('a bug fix a person killed while it waited stays killed when its build ends well', LIMIT, async (t) => {
  const it = project(t, BUG);
  const run = build(it.root, BUG);
  run.catch(() => {});
  const gate = await it.waiting(0);
  await new VisionWriter(join(it.root, '.compose', 'data')).updateItemStatus(itemOf(it).id, 'killed');
  await answerInEngine(gate, 'approve');
  await run;
  assert.deepEqual([it.record().status, itemOf(it).status], ['complete', 'killed']);
});

// C9-G07-6: the end of the one that waited longer was written onto the record of the one that still waits.
for (const [decision, end] of [['approve', 'complete'], ['kill', 'killed']]) {
  test(`two bug fixes wait side by side, the older one gets "${decision}": the newer one still waits, on its own record`, LIMIT, async (t) => {
    const it = project(t, BUG);
    const older = build(it.root, BUG, [], undefined, 'SIX');
    older.catch(() => {});
    const first = await it.waiting(0);
    const newer = build(it.root, BUG, [], undefined, 'SEVEN');
    newer.catch(() => {});
    const second = await pollUntil(() => it.gates().find((g) => g.status === 'pending' && g.flowId !== first.flowId), 'the second approval', { timeoutMs: 40_000 });
    await answerInEngine(first, decision, 'said to SIX');
    await older.catch(() => {});
    const { featureCode, flowId, status, currentStepId } = it.record();
    assert.deepEqual({ featureCode, flowId, status, currentStepId }, { featureCode: 'SEVEN', flowId: second.flowId, status: 'running', currentStepId: 'review' });
    const own = recordOfRun(join(it.root, '.compose', 'data'), first.flowId);
    assert.deepEqual([own.featureCode, own.status], ['SIX', end]);
    await answerInEngine(second, 'approve');
    await newer;
    assert.deepEqual([it.record().featureCode, it.record().status], ['SEVEN', 'complete']);
    assert.equal(recordOfRun(join(it.root, '.compose', 'data'), first.flowId).status, end);
  });
}
