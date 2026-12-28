/**
 * gsd-budget-run.test.js — COMP-GSD-4 budget wiring (TS re-expression).
 *
 * Spec source: the pre-deletion test at cc390a7. Its dispatch-path assertions
 * drove a python-era stub (execute_step / parallelPoll); the current runGsd uses
 * the TS ready-loop, so this re-expresses the COMPOSE-SIDE budget wiring that is
 * evaluated before/around plan and needs no dispatch harness:
 *   - no gsd.budget config → the spec handed to plan is byte-identical (identity);
 *   - a configured budget → flows.gsd.budget is injected with the v1 engine keys;
 *   - an over-cap cumulative ledger → runGsd REFUSES before planning.
 *
 * The dispatch-to-budget-terminal + ownership-release assertions require a full
 * TS consumer-fanout harness and are tracked separately.
 */
// COMPOSE-GOLDEN-LEAK-1: scrub inherited GIT_* redirection before any git call, even under a bare `node --test`.
import './helpers/git-env-scrub.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { runGsd } = await import(`${REPO_ROOT}/lib/gsd.js`);
const { recordGsdUsage } = await import(`${REPO_ROOT}/lib/budget-ledger.js`);
const { setCeiling } = await import(`${REPO_ROOT}/lib/feature-budget.js`);
const { appendEvent } = await import(`${REPO_ROOT}/lib/dispatch-ledger.js`);

const RAW_SPEC = readFileSync(join(REPO_ROOT, 'pipelines', 'gsd.stratum.yaml'), 'utf-8');
const FEATURE = 'COMP-GSD-4-FIX';

const FIXTURE_BLUEPRINT = `# ${FEATURE}: Blueprint

## File Plan

| File | Action | Purpose |
|------|--------|---------|
| \`lib/bar.js\` | new | Bar module |

## Boundary Map

### S01: Bar

File Plan: \`lib/bar.js\` (new)

Produces:
  lib/bar.js → bar (function)

Consumes: nothing
`;

function scaffoldRepo() {
  const cwd = mkdtempSync(join(tmpdir(), 'gsd-budget-run-'));
  execSync('git init -q', { cwd });
  execSync('git config user.email test@example.com', { cwd });
  execSync('git config user.name test', { cwd });
  writeFileSync(join(cwd, '.gitignore'), '.compose/data/locks/\n');
  execSync('git add .gitignore && git commit -q -m initial', { cwd });
  const featureDir = join(cwd, 'docs', 'features', FEATURE);
  mkdirSync(featureDir, { recursive: true });
  writeFileSync(join(featureDir, 'blueprint.md'), FIXTURE_BLUEPRINT);
  execSync('git add . && git commit -q -m scaffold', { cwd });
  return cwd;
}

function writeBudgetConfig(cwd, budget) {
  mkdirSync(join(cwd, '.compose'), { recursive: true });
  writeFileSync(join(cwd, '.compose', 'compose.json'), JSON.stringify({ gsd: { budget } }, null, 2));
}

// A TS stub whose plan captures the spec YAML and immediately terminates the run
// (status:'completed') so no dispatch loop is exercised — we only inspect what
// compose handed to plan.
function makeCaptureStub({ captured }) {
  return {
    connect: async () => {}, disconnect: async () => {}, close: async () => {},
    plan: async (specYaml) => { captured.specYaml = specYaml; return { status: 'completed', runId: 'F1' }; },
    resume: async () => ({ status: 'completed', runId: 'F1' }),
    stepDone: async () => ({ status: 'completed', runId: 'F1' }),
    audit: async () => ({}),
    runAgentText: async () => '',
    onEvent: () => () => {},
  };
}

test('a GSD run waits for the agents of an earlier run in this project and leaves no trace of itself', async () => {
  const cwd = scaffoldRepo();
  const captured = {};
  const folder = join(cwd, '.compose/data/unfinished-runs');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, '.gitignore'), '*\n');
  writeFileSync(join(folder, 'old-1.json'), JSON.stringify({ featureCode: 'OTHER-1', flowId: 'old-1', stopped: true }));
  let gone = false;
  const stratum = { ...makeCaptureStub({ captured }), flowCancel: async () => {
    if (gone) return { status: 'cancelled', flowSettled: true };
    throw Object.assign(new Error('unconfirmed'), { code: 'CANCELLATION_UNCONFIRMED', status: 'cancelled', flowSettled: true, agents: { unreachable: 1 } });
  } };
  try {
    await assert.rejects(runGsd(FEATURE, { cwd, stratum }), /Refusing to start.*OTHER-1.*its end was not seen/);
    assert.equal(captured.specYaml, undefined, 'nothing was planned');
    assert.equal(existsSync(join(cwd, '.compose/gsd', FEATURE, 'state.json')), false);
    gone = true;
    await runGsd(FEATURE, { cwd, stratum });
    assert.equal(captured.specYaml, RAW_SPEC);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

describe('runGsd budget wiring (COMP-GSD-4) — compose-side', () => {
  test('no gsd.budget config → the spec handed to plan is byte-identical', async () => {
    const cwd = scaffoldRepo();
    const captured = {};
    try {
      await runGsd(FEATURE, { cwd, allowDirtyWorkspace: true, stratum: makeCaptureStub({ captured }) });
      assert.equal(captured.specYaml, RAW_SPEC, 'spec must be byte-identical when unbudgeted');
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  test('a configured budget injects flows.gsd.budget with the v1 engine keys', async () => {
    const cwd = scaffoldRepo();
    const captured = {};
    writeBudgetConfig(cwd, { max_tokens: 1000, per_run_ms: 600000 });
    try {
      await runGsd(FEATURE, { cwd, allowDirtyWorkspace: true, stratum: makeCaptureStub({ captured }) });
      assert.notEqual(captured.specYaml, RAW_SPEC, 'the spec must change when a budget is configured');
      const parsed = YAML.parse(captured.specYaml);
      assert.deepEqual(parsed.flows.gsd.budget, { tokens: 1000, ms: 600000 },
        'v1 flow budget uses the engine keys (tokens/ms), not the python gsd.budget.* keys');
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  test('an over-cap cumulative ledger refuses before planning', async () => {
    const cwd = scaffoldRepo();
    const captured = {};
    writeBudgetConfig(cwd, { cumulative: { max_total_tokens: 1000 } });
    recordGsdUsage(join(cwd, '.compose'), FEATURE, { tokens: 5000 });
    try {
      const result = await runGsd(FEATURE, { cwd, allowDirtyWorkspace: true, stratum: makeCaptureStub({ captured }) });
      assert.equal(result.status, 'budget');
      assert.equal(result.axis, 'cumulative');
      assert.equal(captured.specYaml, undefined, 'plan must NOT be called when the cumulative ceiling is spent');
      assert.ok(existsSync(join(cwd, '.compose', 'gsd', FEATURE, 'budget.md')), 'a refusal diagnostic is written');
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
});

describe('the limit a person set for the feature', () => {
  const limitOf = (cwd, usd, revision = 0) => setCeiling(join(cwd, '.compose'), FEATURE, { usd, by: 'Nora', revision });
  const spend = (cwd) => appendEvent(cwd, { kind: 'dispatch', dispatch_id: 'c1', site: 'build-step', agent: 'claude', outcome: 'ok',
    feature_code: FEATURE, usd: 3, usd_source: 'reported' });
  const stopRule = (cwd) => {
    mkdirSync(join(cwd, '.compose', 'data'), { recursive: true });
    writeFileSync(join(cwd, '.compose', 'data', 'settings.json'), JSON.stringify({ budget: { at_ceiling: 'stop' } }));
  };
  const sandbox = (t) => { const cwd = scaffoldRepo(); t.after(() => rmSync(cwd, { recursive: true, force: true })); stopRule(cwd); return cwd; };
  const file = (cwd, name) => join(cwd, '.compose', 'gsd', FEATURE, name);

  test('reached before the start: refused with the reason, nothing is planned', async (t) => {
    const cwd = sandbox(t);
    const captured = {};
    limitOf(cwd, 1); spend(cwd);
    const result = await runGsd(FEATURE, { cwd, allowDirtyWorkspace: true, stratum: makeCaptureStub({ captured }) });
    assert.deepEqual([result.status, result.axis], ['budget', 'limit']);
    assert.match(result.reason, /limit of \$1\.00/);
    assert.equal(captured.specYaml, undefined);
    assert.equal(JSON.parse(readFileSync(file(cwd, 'budget.json'), 'utf8')).reason, result.reason);
    assert.equal(existsSync(file(cwd, 'pause.json')), false);
  });

  test('reached before the work is split: no step starts, nothing is left to resume, and a new run starts after a raise', async (t) => {
    const cwd = sandbox(t);
    limitOf(cwd, 1);
    const calls = [];
    const stub = { ...makeCaptureStub({ captured: {} }),
      plan: async () => { calls.push('plan'); if (calls.length === 1) spend(cwd); return { status: 'ready', runId: 'F1', ready: [{ id: 'decompose_gsd', kind: 'do' }] }; },
      runAgentText: async () => { calls.push('agent'); return ''; } };
    const halted = await runGsd(FEATURE, { cwd, allowDirtyWorkspace: true, stratum: stub });
    assert.deepEqual([halted.status, halted.axis, halted.flowId], ['budget', 'limit', 'F1']);
    assert.deepEqual(calls, ['plan']);
    assert.equal(existsSync(file(cwd, 'pause.json')), false);
    assert.match(readFileSync(file(cwd, 'budget.md'), 'utf8'), /limit/);

    limitOf(cwd, 50, 1);
    await runGsd(FEATURE, { cwd, allowDirtyWorkspace: true, stratum: stub }).catch(() => {});
    assert.equal(calls[1], 'plan', 'the new run is planned');
  });

  test('a step the engine refuses beside its earlier agent ends the run with the sentence, and the next one asks for its end (G6)', async (t) => {
    const cwd = sandbox(t);
    const calls = [];
    const stub = { ...makeCaptureStub({ captured: {} }),
      plan: async () => { calls.push('plan'); return { status: 'ready', runId: 'F1', ready: [{ id: 'decompose_gsd', kind: 'do' }] }; },
      flowCancel: async (id) => { calls.push('end ' + id); return { status: 'cancelled', flowSettled: true, acknowledged: false }; },
      agentRun: async () => { throw Object.assign(new Error('group 4711 lives'), { code: 'STEP_AT_WORK' }); } };
    const run = () => assert.rejects(runGsd(FEATURE, { cwd, allowDirtyWorkspace: true, stratum: stub }), /^EarlierAgentsLeft: Refusing to start: an earlier agent or command.*restart the computer/);
    await run();
    await run();
    assert.deepEqual(calls, ['plan', 'end F1', 'plan']);
  });

  test('a run whose first agent cannot start is closed, one with a finished step stays open (A05-N2)', async (t) => {
    for (const [status, expected] of [['running', ['end F1']], ['succeeded', []]]) {
      const cwd = sandbox(t);
      const calls = [];
      const stub = { ...makeCaptureStub({ captured: {} }),
        plan: async () => ({ status: 'ready', runId: 'F1', ready: [{ id: 'decompose_gsd', kind: 'do' }] }),
        audit: async () => ({ status: 'running', steps: { decompose_gsd: { status } } }),
        flowCancel: async (id) => { calls.push('end ' + id); return { status: 'cancelled', flowSettled: true }; },
        agentRun: async () => { throw new Error('the agent did not start'); } };
      await assert.rejects(runGsd(FEATURE, { cwd, allowDirtyWorkspace: true, stratum: stub }), /the agent did not start/);
      assert.deepEqual(calls, expected);
    }
  });

  test('a paused run with tasks waits for the raise, then its resume goes on', async (t) => {
    const cwd = sandbox(t);
    limitOf(cwd, 1);
    spend(cwd);
    const calls = [];
    const stub = { ...makeCaptureStub({ captured: {} }),
      plan: async () => { calls.push('plan'); return { status: 'completed', runId: 'F2' }; },
      resume: async (id) => { calls.push('resume ' + id); return { status: 'completed', runId: id }; } };
    mkdirSync(dirname(file(cwd, 'pause.json')), { recursive: true });
    const pause = { flowId: 'F1', stepId: 'execute', decomposedTasks: [{ id: 'T1', depends_on: [], files_owned: ['lib/bar.js'] }], completedTaskIds: [], pid: 999999, mode: 'gsd', kind: 'budget', axis: 'limit' };
    writeFileSync(file(cwd, 'pause.json'), JSON.stringify(pause));

    const again = await runGsd(FEATURE, { cwd, allowDirtyWorkspace: true, resume: true, stratum: stub });
    assert.deepEqual([again.status, again.axis], ['budget', 'limit'], 'not before the raise');
    assert.deepEqual(JSON.parse(readFileSync(file(cwd, 'pause.json'), 'utf8')), pause, 'the paused run is kept');
    assert.deepEqual(calls, []);

    limitOf(cwd, 50, 1);
    await runGsd(FEATURE, { cwd, allowDirtyWorkspace: true, resume: true, stratum: stub }).catch(() => {});
    assert.equal(calls.length > 0, true, 'the run goes on');
  });
});
