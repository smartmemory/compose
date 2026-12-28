import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import express from 'express';
import Ajv from 'ajv/dist/2020.js';

import { decideBuildStart, previewRetry, runBuild } from '../lib/build.js';
import { retrySame } from '../lib/build-again.js';
import { appendBuildHistory, readBuildHistory } from '../lib/build-history.js';
import { resolveStratumMcpConnection } from '../lib/stratum-engine.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';
import { attachBuildRoutes } from '../server/build-routes.js';
import { agentResult, makeBuildWorkspace } from './helpers/build-stratum-fixture.js';
import { commitProject } from './helpers/commit-project.js';

process.env.COMPOSE_CODEGRAPH = '0'; // a stand-in project needs no code index
const CODE = 'PREVIEW-1';
const conforms = new Ajv({ strict: false }).compile(JSON.parse(readFileSync(resolve('contracts/build-retry-preview.schema.json'), 'utf8')));

const spec = (steps, last) => `
version: 1
contracts:
  R: { phase: string, outcome: string, summary: string }
flows:
  entry: bug_fix
  bug_fix:
    input: { task: string }
    output: { from: "\${${last}.output}", contract: R }
    steps:
${steps.map(([id, after]) => `      - { id: ${id}, agent: claude, do: "${id}", out: R, attempts: 1${after ? `, after: [${after}]` : ''} }`).join('\n')}
`;
const CHAIN = spec([['read_data'], ['check_ids', 'read_data'], ['write_report', 'check_ids']], 'write_report');
const JOIN = spec([['read_data'], ['left_part', 'read_data'], ['right_part', 'read_data'], ['merge', 'left_part, right_part']], 'merge');

/** A project whose builds run on the real engine, with a stand-in agent. `acts[step]`: 'lost' = its connection breaks,
 *  'wrong' = it answers something the engine refuses. */
async function project(t, plan = CHAIN) {
  const cwd = commitProject(makeBuildWorkspace(CODE, { spec: plan }), t);
  const stateRoot = mkdtempSync(join(tmpdir(), 'retry-preview-engine-'));
  const before = process.env.STRATUM_STATE_ROOT;
  process.env.STRATUM_STATE_ROOT = stateRoot;
  const stratum = new StratumMcpClient();
  const connect = () => stratum.connect(resolveStratumMcpConnection(cwd));
  await connect();
  // A build ends its engine program with itself. The next question or start gets a new one, as in life.
  const end = stratum.close.bind(stratum);
  stratum.close = async () => { await end(); await connect(); };
  t.after(async () => {
    await end().catch(() => {});
    if (before === undefined) delete process.env.STRATUM_STATE_ROOT; else process.env.STRATUM_STATE_ROOT = before;
    for (const dir of [cwd, stateRoot]) rmSync(dir, { recursive: true, force: true });
  });
  const acts = {};
  const ran = [];
  const plans = [];
  const plan0 = stratum.plan.bind(stratum);
  stratum.plan = (...args) => { plans.push(args); return plan0(...args); };
  stratum.agentRun = async (...args) => {
    const id = args[2].flow.stepId;
    ran.push(id);
    await acts.during?.(id);
    if (acts[id] === 'lost') throw new Error('MCP error -32000: Connection closed');
    return agentResult(acts[id] === 'wrong' ? { nothing: 'useful' } : { phase: id, outcome: 'complete', summary: `${id} done` }, `d-${ran.length}`);
  };
  const base = { cwd, mode: 'bug', template: 'bug-fix', stratum, skipTriage: true };
  const rows = () => readBuildHistory(join(cwd, '.compose/data'));
  const last = () => ({ completedAt: rows()[0].completedAt, flowId: rows()[0].flowId ?? null });
  const run = extra => runBuild(CODE, { ...base, ...extra });
  return {
    cwd, stateRoot, stratum, acts, ran, plans, rows, last, run, base,
    fail: extra => run({ description: 'Check the numbers', ...extra }).catch(error => error),
    preview: extra => previewRetry(CODE, { ...base, retryOf: last(), ...extra }),
    retry: preview => run({ retryOf: { ...last(), preview } }),
  };
}
const names = list => list.map(entry => entry.label);

/** Every file below `dirs` with its content, so "changes nothing" is a comparison. */
function everything(...dirs) {
  const seen = {};
  const walk = (root, dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== 'build-claims') walk(root, path); }
      else if (entry.isFile()) seen[relative(root, path)] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  };
  for (const dir of dirs) walk(dir, dir);
  return seen;
}

test('a step in a chain lost its agent: the preview keeps the passed step and the retry does not run it again', async t => {
  const f = await project(t);
  f.acts.check_ids = 'lost';
  await f.fail();
  assert.equal(f.rows()[0].status, 'failed');
  const files = everything(f.cwd, f.stateRoot);
  const seen = await f.preview();
  assert.deepEqual(everything(f.cwd, f.stateRoot), files, 'asking changes no file');
  assert.ok(conforms(seen), JSON.stringify(conforms.errors));
  assert.deepEqual([seen.state, seen.goesOn, names(seen.runAgain), names(seen.kept), seen.invalidated],
    ['ready', true, ['Check Ids', 'Write Report'], ['Read Data'], []]);
  assert.match(seen.why, /still open/);

  f.acts.check_ids = 'fine';
  const first = f.ran.length;
  const result = await f.retry(seen.digest);
  assert.deepEqual(f.ran.slice(first), ['check_ids', 'write_report'], 'the kept step did not run again');
  assert.equal(result?.status ?? f.rows()[0].status, 'complete');
  assert.equal(f.plans.length, 1, 'no second run was planned');
  const [now, old] = f.rows();
  assert.deepEqual([old.cost_usd, now.cost_usd], [0.01, 0.03], 'the run cost covers the whole run, the kept step included');
  assert.deepEqual([now.status, now.flowId, now.retryOf.completedAt, old.status], ['complete', old.flowId, old.completedAt, 'failed']);
});

test('the engine has ended the run: everything runs again, nothing is kept, and its results no longer count', async t => {
  const f = await project(t);
  f.acts.check_ids = 'wrong';
  await f.fail();
  const seen = await f.preview();
  assert.ok(conforms(seen), JSON.stringify(conforms.errors));
  assert.deepEqual([seen.goesOn, names(seen.runAgain), seen.kept, names(seen.invalidated)],
    [false, ['Read Data', 'Check Ids', 'Write Report'], [], ['Read Data']]);
  assert.match(seen.why, /ended as failed/);
  f.acts.check_ids = 'fine';
  const first = f.ran.length;
  await f.retry(seen.digest);
  assert.deepEqual(f.ran.slice(first), ['read_data', 'check_ids', 'write_report']);
  assert.notEqual(f.rows()[0].flowId, f.rows()[1].flowId);
});

test('a failed branch before a join: the preview says what the join has and what it still needs', async t => {
  const f = await project(t, JOIN);
  f.acts.right_part = 'lost';
  await f.fail();
  const seen = await f.preview();
  assert.ok(conforms(seen), JSON.stringify(conforms.errors));
  assert.equal(seen.goesOn, true);
  assert.equal(seen.joins.length, 1);
  const [join1] = seen.joins;
  assert.deepEqual([join1.label, [...join1.has, ...join1.needs].sort()], ['Merge', ['Left Part', 'Right Part']]);
  assert.ok(join1.needs.includes('Right Part'));
  f.acts.right_part = 'fine';
  const first = f.ran.length;
  await f.retry(seen.digest);
  assert.deepEqual(f.ran.slice(first).sort(), ['left_part', 'merge', 'read_data', 'right_part'].filter(id =>
    names(seen.runAgain).includes({ left_part: 'Left Part', merge: 'Merge', read_data: 'Read Data', right_part: 'Right Part' }[id])));
  assert.ok(!f.ran.slice(first).includes('read_data'));
});

test('a stopped run: everything again, and a preview taken before the stop is refused', async t => {
  const f = await project(t);
  f.acts.check_ids = 'lost';
  await f.fail();
  const seen = await f.preview();
  assert.equal(seen.goesOn, true);
  await f.stratum.flowCancel(f.last().flowId);
  const [ran, rows] = [f.ran.length, f.rows().length];
  const error = await f.retry(seen.digest).then(() => null, reason => reason);
  assert.equal(error?.code, 'RETRY_PREVIEW_CHANGED');
  assert.match(error.message, /Refusing to start/);
  assert.deepEqual([error.preview.goesOn, error.preview.kept, names(error.preview.invalidated)], [false, [], ['Read Data']]);
  assert.match(error.preview.why, /was stopped/);
  assert.deepEqual([f.ran.length, f.rows().length, f.plans.length], [ran, rows, 1], 'nothing started, nothing recorded');
  f.acts.check_ids = 'fine';
  await f.retry(error.preview.digest);
  assert.equal(f.rows()[0].status, 'complete');
});

test('a retry of a retry keeps what both attempts have passed', async t => {
  const f = await project(t);
  f.acts.check_ids = 'lost';
  await f.fail();
  f.acts.check_ids = 'fine';
  f.acts.write_report = 'lost';
  await f.retry((await f.preview()).digest).catch(() => {});
  assert.equal(f.rows()[0].status, 'failed');
  const seen = await f.preview();
  assert.deepEqual([seen.goesOn, names(seen.runAgain), names(seen.kept)], [true, ['Write Report'], ['Read Data', 'Check Ids']]);
  f.acts.write_report = 'fine';
  await f.retry(seen.digest);
  assert.deepEqual(f.ran, ['read_data', 'check_ids', 'check_ids', 'write_report', 'write_report']);
});

test('the retry has the task of the attempt, and the preview asks with the plan and input the start uses', async t => {
  const f = await project(t);
  f.acts.check_ids = 'wrong';
  await f.fail({ description: 'Only the March numbers' });
  assert.equal(f.rows()[0].task, 'Only the March numbers');
  const asked = [];
  const real = f.stratum.retryPreview.bind(f.stratum);
  f.stratum.retryPreview = (...args) => { asked.push(args); return real(...args); };
  const seen = await f.preview();
  f.acts.check_ids = 'fine';
  await f.retry(seen.digest);
  const [planSpec, , planInput] = f.plans.at(-1);
  assert.deepEqual([asked.at(-1)[0], asked.at(-1)[1]], [planSpec, planInput]);
  assert.equal(planInput.task, 'Only the March numbers');
  assert.equal(f.rows()[0].task, 'Only the March numbers');
});

test('a changed plan is refused, and an old record says that its task is unknown', async t => {
  const f = await project(t);
  f.acts.check_ids = 'lost';
  await f.fail();
  const seen = await f.preview();
  writeFileSync(join(f.cwd, 'pipelines/bug-fix.stratum.yaml'), CHAIN.replace('do: "write_report"', 'do: "write_report and check"'));
  const error = await f.retry(seen.digest).then(() => null, reason => reason);
  assert.equal(error?.preview?.goesOn, false);
  assert.match(error.preview.why, /steps of the build have changed/);

  const old = { featureCode: CODE, mode: 'bug', status: 'failed', flowId: f.last().flowId, completedAt: '2099-01-01T00:00:00.000Z' };
  appendBuildHistory(join(f.cwd, '.compose/data'), old);
  assert.match((await f.preview()).notes.join(' '), /was not recorded/);
});

test('a preview that cannot be worked out says so, and nothing starts with it', async t => {
  const f = await project(t);
  f.acts.check_ids = 'lost';
  await f.fail();
  const { digest } = await f.preview();
  const has = f.stratum.hasTool.bind(f.stratum);
  f.stratum.hasTool = async name => name !== 'stratum_retry_preview' && has(name);
  const seen = await f.preview();
  assert.ok(conforms(seen));
  assert.deepEqual([seen.state, /too old/.test(seen.why)], ['unavailable', true]);
  await assert.rejects(f.retry(digest), /Refusing to start/);
  f.stratum.hasTool = has;
  f.stratum.retryPreview = async () => { throw new Error('broken pipe'); };
  assert.equal((await f.preview()).state, 'unavailable');
  assert.equal(f.plans.length, 1);
});

test('an agent that cannot start ends the run too, and every way to start again works (A05-N2)', async t => {
  const f = await project(t);
  const openRun = async () => (await f.stratum.audit(f.last().flowId)).status;
  f.acts.read_data = 'lost';
  const error = await f.fail();
  assert.match(error.message, /Connection closed/, 'the failure of the build stays the result');
  assert.deepEqual([f.rows()[0].status, await openRun()], ['failed', 'cancelled'], 'no run stays open with nothing done in it');

  const seen = await f.preview();
  assert.deepEqual([seen.state, seen.goesOn, seen.kept, seen.invalidated], ['ready', false, [], []]);
  assert.match(seen.why, /before any step was finished/);

  await assert.rejects(f.run({ resumeFlowId: f.last().flowId }), /Refusing to start: .*from the beginning/);
  await assert.rejects(f.run({ resume: true }), /Refusing to start: .*from the beginning/);
  assert.equal(f.rows().length, 1, 'a refused start is no attempt');
  assert.deepEqual(await f.preview(), seen, 'and it changed nothing');

  await f.fail(); // a plain start of the same item
  assert.deepEqual([f.plans.length, await openRun()], [2, 'cancelled']);
  f.acts.read_data = 'fine';
  await f.retry((await f.preview()).digest);
  assert.equal(f.rows()[0].status, 'complete');

  f.acts.check_ids = 'lost';
  await f.fail();
  assert.equal(await openRun(), 'running', 'a run with a finished step stays open: the retry goes on with it');
});

test('a run that cannot be ended: the failure of the build stays the result, with one warning', async t => {
  const f = await project(t);
  f.acts.read_data = 'lost';
  f.stratum.flowCancel = async () => { throw new Error('broken pipe'); };
  const said = [];
  const warn = console.warn;
  console.warn = (...args) => { said.push(args.join(' ')); };
  let error;
  try { error = await f.fail(); } finally { console.warn = warn; }
  assert.match(error.message, /Connection closed/);
  assert.equal(said.filter(line => /still counts as running in Stratum/.test(line)).length, 1, said.join('\n'));
  assert.equal(f.rows()[0].status, 'failed');
});

test('an attempt that died before its first step: nothing was recorded, and it can be retried', async t => {
  const f = await project(t);
  const works = f.stratum.plan;
  f.stratum.plan = async () => { throw new Error('MCP error -32000: Connection closed'); };
  await f.fail();
  f.stratum.plan = works;
  assert.equal(f.last().flowId, null);
  const seen = await f.preview();
  assert.deepEqual([seen.state, seen.goesOn, seen.kept, seen.invalidated], ['ready', false, [], []]);
  assert.match(seen.why, /before its first step/);
  assert.equal(f.rows()[0].workflow, 'bug-fix');
  await f.retry(seen.digest);
  assert.equal(f.rows()[0].status, 'complete');
  assert.equal(decideBuildStart({ active: { flowId: 'older', status: 'complete' }, flowTerminal: true, opts: { retryOf: { flowId: null } } }).action, 'fresh');
});

test('a start from the command line that died before its run keeps its workflow and agents: the page can retry it', async t => {
  const f = await project(t);
  writeFileSync(join(f.cwd, 'pipelines/local_check.stratum.yaml'), CHAIN);
  const works = f.stratum.plan;
  f.stratum.plan = async () => { throw new Error('MCP error -32000: Connection closed'); };
  const start = { mode: 'feature', template: 'local_check' };
  await f.fail({ ...start, implementer: 'codex', reviewer: 'claude' });
  f.stratum.plan = works;
  const [row] = f.rows();
  assert.deepEqual([row.flowId, row.workflow, row.implementer, row.reviewer], [null, 'local_check', 'codex', 'claude']);
  assert.deepEqual(retrySame(join(f.cwd, '.compose/data'), f.cwd, { featureCode: CODE, retryOf: f.last() }).options,
    { template: 'local_check', implementer: 'codex', reviewer: 'claude' });
});

const FEATURE = `
version: 1
contracts:
  R: { phase: string, outcome: string, summary: string }
flows:
  entry: build
  build:
    input: { featureCode: string, description: string, implementer_agent: string, reviewer_agent: string }
    output: { from: "\${execute.output}", contract: R }
    steps:
      - { id: explore_design, agent: "$.input.implementer_agent", do: explore, out: R, attempts: 1 }
      - { id: prd, agent: claude, do: prd, out: R, attempts: 1, after: [explore_design] }
      - { id: execute, agent: "$.input.implementer_agent", do: execute, out: R, attempts: 1, after: [explore_design, prd] }
`;

test('a feature: its size and task stay those of the attempt, also when the attempt wrote the design itself', async t => {
  const f = await project(t);
  const folder = join(f.cwd, 'docs/features', CODE);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'feature.json'), JSON.stringify({ code: CODE, status: 'PLANNED', description: 'Export the table', created: '2026-12-01', updated: '2026-12-01' }));
  writeFileSync(join(folder, 'spec.md'), '# Title\nExport the table as a file\n');
  writeFileSync(join(f.cwd, 'pipelines/build.stratum.yaml'), FEATURE);
  const start = { mode: 'feature', template: undefined, skipTriage: false };
  f.acts.during = id => { if (id === 'explore_design') writeFileSync(join(folder, 'design.md'), '# Design\nQuite another text\n'); };
  f.acts.execute = 'lost';
  await f.fail({ ...start, description: '' });
  assert.equal(f.rows()[0].task, 'Export the table as a file', 'an empty text field is no task');
  const files = everything(f.cwd);
  const seen = await f.preview(start);
  assert.deepEqual(everything(f.cwd), files, 'asking changes no file, no size either');
  assert.deepEqual([seen.goesOn, names(seen.kept).includes('Design'), names(seen.runAgain)], [true, true, ['Execute']], JSON.stringify(seen));

  await f.stratum.flowCancel(f.last().flowId);
  const asked = [];
  const real = f.stratum.retryPreview.bind(f.stratum);
  f.stratum.retryPreview = (...args) => { asked.push(args); return real(...args); };
  const again = await f.preview(start);
  assert.deepEqual([again.goesOn, again.kept, /was stopped/.test(again.why)], [false, [], true]);
  f.acts.execute = 'fine';
  await f.run({ ...start, retryOf: { ...f.last(), preview: again.digest } });
  const [planSpec, , planInput] = f.plans.at(-1);
  assert.deepEqual([asked.at(-1)[0], asked.at(-1)[1]], [planSpec, planInput]);
  assert.equal(planInput.description, 'Export the table as a file');
  assert.deepEqual([f.rows()[0].status, f.plans.length], ['complete', 2]);
});

test('the task of a build is the first real text of its document, else its title', async t => {
  const COMMENT = '<!-- written by hand,\nsee the notes -->';
  const PILL = 'Status: the pill shows the wrong colour';
  for (const [mode, name, text, task] of [
    ['bug', 'description.md', `---\nowner: me\n---\n# ${CODE}: The pill\n\n${COMMENT}\n**Status:** PLANNED\n**Found by**: a tester\n\n${PILL}\n`, PILL],
    ['bug', 'description.md', `# ${CODE}: The pill is grey\n\n**Status:** PLANNED\n${COMMENT}\n`, 'The pill is grey'],
    ['bug', 'description.md', `# ${CODE}\n${COMMENT}\n`, CODE],
    ['feature', 'design.md', `# <Feature Name>: Design\n\n**Status:** DESIGN\n\n---\n\n## Goal\n\n${COMMENT}\n`, 'Export the table'],
  ]) {
    const f = await project(t);
    const folder = join(f.cwd, mode === 'bug' ? 'docs/bugs' : 'docs/features', CODE);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, name), text);
    if (mode === 'feature') {
      writeFileSync(join(folder, 'feature.json'), JSON.stringify({ code: CODE, status: 'PLANNED', description: 'Export the table', created: '2026-12-01', updated: '2026-12-01' }));
      writeFileSync(join(f.cwd, 'pipelines/build.stratum.yaml'), FEATURE);
    }
    f.acts.execute = 'lost';
    await f.fail({ ...(mode === 'feature' ? { mode, template: undefined, skipTriage: false } : {}), description: '' });
    assert.equal(f.rows()[0].task, task);
    const input = f.plans.at(-1)[2];
    assert.equal(input.description ?? input.task, task, 'the agents get the same text');
  }
});

test('a secret in the failure text of a build is in no file of the project and in no answer of the server', async t => {
  const word = 'zebra-Quartz-77';
  const f = await project(t);
  f.acts.during = async id => { if (id === 'check_ids') throw new Error(`Login to the shop failed with password=${word} and nothing else`); };
  await f.fail();
  const open = [];
  const walk = dir => { for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.isFile() && readFileSync(path, 'utf8').includes(word)) open.push(relative(f.cwd, path));
  } };
  walk(f.cwd);
  assert.deepEqual(open, [], 'files that still show the word');
  assert.match(f.rows()[0].failureReason, /^Login to the shop failed with password=\*\*\* and nothing else/);
  assert.match(f.rows()[0].steps.at(-1).summary, /password=\*\*\*/);
  assert.match(readFileSync(join(f.cwd, '.compose/build-stream.jsonl'), 'utf8'), /password=\*\*\*/);
});

test('the route answers the preview, and the start refuses a stale one with the new answer', async t => {
  const f = await project(t);
  f.acts.check_ids = 'lost';
  await f.fail();
  process.env.COMPOSE_API_TOKEN ??= 'test-only';
  const app = express();
  app.use(express.json());
  attachBuildRoutes(app, {
    getDataDir: () => join(f.cwd, '.compose/data'), getTargetRoot: () => f.cwd,
    runBuild: (code, opts) => runBuild(code, { ...opts, stratum: f.stratum, skipTriage: true }),
    previewRetry: (code, opts) => previewRetry(code, { ...opts, stratum: f.stratum }),
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  t.after(() => server.close());
  const at = `http://127.0.0.1:${server.address().port}/api/build`;
  const query = `${at}/retry-preview?${new URLSearchParams({ featureCode: CODE, mode: 'bug', ...f.last() })}`;
  const seen = await (await fetch(query)).json();
  assert.ok(conforms(seen));
  assert.equal(seen.goesOn, true);
  assert.equal((await fetch(query.replace('mode=bug', 'mode=feature'))).status, 409);
  const start = preview => fetch(`${at}/start`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-compose-token': process.env.COMPOSE_API_TOKEN },
    body: JSON.stringify({ featureCode: CODE, mode: 'bug', retryOf: { ...f.last(), preview } }) });
  for (const wrong of ['0'.repeat(64), null]) {
    const refused = await start(wrong);
    const body = await refused.json();
    assert.deepEqual([refused.status, body.preview], [409, seen]);
  }
  f.acts.check_ids = 'fine';
  const done = await start(seen.digest);
  assert.equal(done.status, 200, JSON.stringify(await done.json()));
  assert.deepEqual(f.ran, ['read_data', 'check_ids', 'check_ids', 'write_report']);
});
