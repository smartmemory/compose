/** A settings file that is there and cannot be read never loosens a rule: nothing starts, or the strict setting holds. */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

import { runBuild } from '../lib/build.js';
import { runBuildAll } from '../lib/build-all.js';
import { resolveGateCommands, resolvePreMergeGate, runGsd } from '../lib/gsd.js';
import { readGsdBudgetConfig } from '../lib/gsd-budget.js';
import { runGsdHeadless } from '../lib/gsd-supervisor.js';
import { readEnforcementMode } from '../lib/mcp-enforcement.js';
import { guardTestCommand } from '../server/lifecycle-guard.js';
import { attachBuildRoutes } from '../server/build-routes.js';
import { createAgentWorkspace } from '../server/agent-workspace.js';
import { agentResult, fakeBuildStratum, makeBuildWorkspace } from './helpers/build-stratum-fixture.js';

const CODE = 'RULES-1';
const SETTINGS = '.compose/data/settings.json';
const CONFIG = '.compose/compose.json';

function workspace(t, broken, text = '{"enforcement": {"mcpForFeatureMgmt": true},') {
  const cwd = makeBuildWorkspace(CODE);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, '.compose/data'), { recursive: true });
  if (broken) writeFileSync(join(cwd, broken), text);
  return cwd;
}

function engine() {
  return fakeBuildStratum({
    plan: () => ({ status: 'ready', runId: 'flow-1', ready: [{ id: 'work', agent: 'claude', do: 'stub', attempt: 1, dispatchToken: 'tok' }] }),
    agentRun: async () => agentResult({ phase: 'work', outcome: 'complete', summary: 'done' }, 'd-1'),
    stepDone: (id) => ({ status: 'completed', runId: id }),
    audit: () => ({ status: 'completed', steps: {}, events: [] }),
  });
}

/** Names the file inside the project, says what to do, shows no full path. */
function namesTheFile(cwd, file) {
  return (err) => {
    assert.ok(err.message.includes(file), err.message);
    assert.match(err.message, /cannot be read/);
    assert.match(err.message, /Repair the file, or move it away/);
    assert.ok(!err.message.includes(cwd), err.message);
    return true;
  };
}

async function listen(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

describe('nothing starts while the rules cannot be read', () => {
  for (const [file, text] of [[SETTINGS, undefined], [SETTINGS, ''], [SETTINGS, '[]'], [CONFIG, '{"gateCommands": ['], [CONFIG, '"x"']]) {
    test(`a build, ${file} holding ${JSON.stringify(text ?? 'half a file')}`, async (t) => {
      const cwd = workspace(t, file, text);
      const stratum = engine();
      const opts = { cwd, mode: 'bug', template: 'bug-fix', stratum, skipTriage: true, description: 'rules' };
      await assert.rejects(runBuild(CODE, opts), namesTheFile(cwd, file));
      assert.equal(stratum.calls.filter((c) => c.type === 'plan').length, 0, 'no plan was asked for');
    });
  }

  test('a build of everything, a task run and a watched task run', async (t) => {
    const cwd = workspace(t, SETTINGS);
    await assert.rejects(runBuildAll({ cwd }), namesTheFile(cwd, SETTINGS));
    await assert.rejects(runGsd(CODE, { cwd }), namesTheFile(cwd, SETTINGS));
    await assert.rejects(runGsdHeadless(CODE, { cwd, spawnRun: () => assert.fail('started') }), namesTheFile(cwd, SETTINGS));
  });

  test('the start from the screen answers 409 with the sentence', async (t) => {
    const cwd = workspace(t, SETTINGS);
    process.env.COMPOSE_API_TOKEN ??= 'test-only';
    const app = express();
    app.use(express.json());
    attachBuildRoutes(app, { getDataDir: () => join(cwd, '.compose/data'), getTargetRoot: () => cwd, runBuild: (code, opts) => runBuild(code, { ...opts, stratum: engine() }) });
    const res = await fetch(`${await listen(t, app)}/api/build/start`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-compose-token': process.env.COMPOSE_API_TOKEN },
      body: JSON.stringify({ featureCode: CODE, mode: 'bug', description: 'rules' }),
    });
    const body = await res.json();
    assert.equal(res.status, 409, JSON.stringify(body));
    namesTheFile(cwd, SETTINGS)({ message: body.error });
  });

  test('the assistant: a new session is refused, no model runs on another model than the chosen one', async (t) => {
    const cwd = workspace(t, SETTINGS, '{"models": {"interactive": "claude-sonnet-5-6"');
    process.env.COMPOSE_API_TOKEN ??= 'test-only';
    let started = 0;
    const agent = createAgentWorkspace({ targetRoot: cwd, dataDir: join(cwd, '.compose/data'), id: 'rules' }, { query: () => { started += 1; return (async function* none() {})(); } });
    const app = express();
    app.use(express.json());
    app.use(agent.router);
    t.after(() => agent.close());
    const base = await listen(t, app);
    for (const path of ['session', 'message']) {
      const res = await fetch(`${base}/api/agent/${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-compose-token': process.env.COMPOSE_API_TOKEN }, body: '{"prompt":"hello"}',
      });
      const body = await res.json();
      assert.equal(res.status, 409, JSON.stringify(body));
      namesTheFile(cwd, SETTINGS)({ message: body.error });
    }
    assert.equal(started, 0);
  });
});

describe('a file that breaks while a run is going: the strict setting holds', () => {
  test('the tool rule blocks', (t) => assert.equal(readEnforcementMode(join(workspace(t, SETTINGS), '.compose/data')), 'block'));

  test('the project checks, the budget and the test command are not swapped for the defaults', (t) => {
    const cwd = workspace(t, CONFIG, '{"gateCommands": ["make check"],');
    for (const read of [resolveGateCommands, resolvePreMergeGate, readGsdBudgetConfig]) {
      assert.throws(() => read(cwd), namesTheFile(cwd, CONFIG));
    }
    assert.throws(() => guardTestCommand(cwd), /compose\.json/);
  });

  test('no reader in the build answers with a default of its own', () => {
    const source = readFileSync(new URL('../lib/build.js', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /JSON\.parse\(readFileSync\((settingsPath|configPath)/);
  });
});

test('a missing file stays the ordinary default', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'rules-none-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(readEnforcementMode(root), 'off');
  assert.deepEqual(readGsdBudgetConfig(root), {});
  assert.equal(guardTestCommand(root), null);
  assert.ok(resolveGateCommands(root).length > 0);
});
