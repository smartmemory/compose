// tree-wide: reads every source file under src/components/cockpit/notify and src/overview
// Two page bindings and two real Stratum gates in disposable private Git copies.
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join, basename, dirname } from 'node:path';
import express from 'express';
import { fixtureWork, project, git } from './helpers/build-work.js';
import { TS_MCP_BIN, TS_CLI_BIN } from './helpers/stratum-test-bin.js';
import { bindWork } from '../lib/build-work/runtime.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';
import { ROOT_HEADER, rootBinding } from '../lib/workspace-binding.js';
import { switchProject } from '../server/project-root.js';
import { attachStratumUiRoutes } from '../server/stratum-ui-routes.js';
import { createWorkspaceMiddleware } from '../server/workspace-middleware.js';
import { createStratumRouter } from '../server/stratum-api.js';
import { stratumGateRows } from '../src/components/cockpit/notify/gatePublishers.js';
import { waitingApprovals } from '../src/components/cockpit/notify/notifyLogic.js';

import { existsSync, realpathSync, statSync, symlinkSync, renameSync, unlinkSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { WorkspaceRuntime } from '../server/workspace-runtime.js';
import { attachWorkspaceRoutes } from '../server/workspace-routes.js';
import { approvalProjects } from '../server/approval-project.js';

const spec = {
  version: 1,
  contracts: { Result: { value: 'string' } },
  flows: { entry: 'main', main: {
    max_rounds: 3,
    input: { name: 'string' },
    output: { from: '${work.output}', contract: 'Result' },
    steps: [
      { id: 'work', do: 'work ${input.name}', out: 'Result' },
      { id: 'review', after: ['work'], gate: { on_approve: null, on_revise: 'work', on_kill: null } },
    ],
  } },
};

async function pausedFlows(t, resolveKnownWorkspace) {
  const env = { STRATUM_STATE_ROOT: join(project(t), 'flows'), COMPOSE_STRATUM_TS_CLI_BIN: TS_CLI_BIN };
  for (const [key, value] of Object.entries(env)) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  const engine = new StratumMcpClient();
  t.after(() => engine.close());
  await engine.connect({ command: process.execPath, args: [TS_MCP_BIN], env: { ...process.env } });
  const app = express();
  attachWorkspaceRoutes(app);
  assert.equal(await attachStratumUiRoutes(app, { resolveKnownWorkspace }), true);
  app.use(createWorkspaceMiddleware({ resolveKnownWorkspace }));
  app.use('/api/stratum', createStratumRouter());
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const read = (api, headers) => fetch('http://127.0.0.1:' + server.address().port + '/api/' + api + '/gates', { headers });
  const page = async () => (await fetch('http://127.0.0.1:' + server.address().port + '/api/workspace')).json();
  async function pause(id, folder) {
    const { runId, ready } = await engine.plan(spec, 'main', { name: id }, { workspaceRoot: folder });
    await engine.stepDone(runId, 'work', { output: { value: 'done' } }, ready[0].dispatchToken);
    return runId;
  }
  return { page, read, pause };
}

test('a second window switching projects cannot take the first page’s private approvals', async t => {
  const projects = new Map(['one', 'two'].map(id => [id, { id, root: project(t), source: 'explicit-header' }]));
  const resolveKnownWorkspace = id => projects.get(id);
  switchProject(projects.get('two').root);
  const { pause, read } = await pausedFlows(t, resolveKnownWorkspace);
  const ids = new Map();
  for (const { id, root } of projects.values()) {
    const work = fixtureWork(t, root, 'TEST-' + id);
    const runId = await pause(id, work.cwd);
    ids.set(id, runId);
    bindWork(work, runId, 'test-start');
  }
  const named = (id, root) => ({ 'X-Compose-Workspace-Id': id, [ROOT_HEADER]: rootBinding(root) });
  for (const workspace of projects.values()) {
    const response = await read('stratum-ui', named(workspace.id, workspace.root));
    assert.equal(response.status, 200);
    const gates = await response.json();
    assert.equal(gates.length, 2);
    const { rows, other } = waitingApprovals({ ...stratumGateRows(gates), workspace });
    assert.deepEqual(rows.map(r => r.runId), [ids.get(workspace.id)]);
    assert.equal(other.length, 1);
    assert.equal(other[0].approvalProject.placement, 'elsewhere');
  }
  const other = projects.get('two').root;
  assert.equal((await read('stratum-ui', named('one', other))).status, 409);
  assert.equal((await read('stratum-ui', named('unknown', other))).status, 400);
  const legacy = await read('stratum-ui');
  assert.equal(legacy.headers.get('X-Compose-Workspace-Fallback'), 'true');
  assert.deepEqual((await legacy.json()).filter(g => g.approvalProject?.placement === 'here').map(g => g.runId), [ids.get('two')]);
  const api = await read('stratum', named('one', projects.get('one').root));
  assert.equal(api.status, 200);
  assert.deepEqual((await api.json()).map(g => g.flow_id).sort(), [...ids.values()].sort());
});

function spellings(root) {
  const link = join(dirname(root), 'test_link_' + basename(root));
  const paths = { real: root, link, trailing: root + '/' };
  const mixed = join(dirname(root), basename(root).toUpperCase());
  const data = '/System/Volumes/Data' + root;
  for (const [key, path] of Object.entries({ mixed, data })) {
    if (existsSync(path) && statSync(path).ino === statSync(root).ino && statSync(path).dev === statSync(root).dev)
      paths[key] = path;
  }
  return paths;
}

test('real page and route agree on each owner for all local spellings of the workspace', async t => {
  const root = project(t), foreign = project(t), moved = project(t);
  const sub = join(root, 'module');
  git(root, 'clone', '-q', '--no-local', foreign, sub);
  const paths = spellings(root);
  symlinkSync(root, paths.link, 'dir');
  t.after(() => unlinkSync(paths.link));
  let runtime;
  switchProject(root);
  const { pause, read, page } = await pausedFlows(t, id => runtime.resolveKnownWorkspace(id));
  const names = new Map();
  async function record(name, folder, work) {
    const run = await pause(name, folder);
    if (work) bindWork(work, run, 'test-start');
    names.set(run, name);
  }
  await record('own folder', root);
  await record('module folder', sub);
  const foreignCopy = fixtureWork(t, foreign, 'TEST-FOREIGN');
  const copied = fixtureWork(t, moved, 'TEST-COPIED');
  for (const [name, work] of [
    ['own build', fixtureWork(t, root, 'TEST-OWN')],
    ['module build', fixtureWork(t, sub, 'TEST-MODULE')],
    ['foreign build', foreignCopy], ['copied receipt', copied],
  ]) await record(name, work.cwd, work);
  const receipt = join('.compose', 'data', 'build-work', copied.id + '.json');
  renameSync(join(moved, receipt), join(root, receipt));
  const cases = { ...paths, module: sub, foreign };
  const results = {}, verdicts = [], wanted = [];
  for (const [label, spelling] of Object.entries(cases)) {
    runtime = new WorkspaceRuntime();
    runtime.bind(spelling);
    switchProject(runtime.key(spelling));
    const workspace = await page();
    assert.equal(workspace.root, realpathSync(spelling));
    const response = await read('stratum-ui', { 'X-Compose-Workspace-Id': workspace.id });
    assert.equal(response.status, 200, label);
    const list = await response.json();
    assert.equal(list.length, names.size);
    const { rows, other } = waitingApprovals({ ...stratumGateRows(list), workspace });
    results[label] = rows.map(r => names.get(r.runId)).sort();
    assert.equal(other.length + rows.length, names.size);
    if (label === 'real') {
      const [gate] = list.filter(g => g.runId === foreignCopy.flowId);
      // A private checkout beneath home never belongs to home by location alone.
      verdicts.push(['home', approvalProjects([gate], homedir())[0].approvalProject?.placement]);
      wanted.push(['home', 'elsewhere']);
    }
    for (const gate of list) {
      const name = names.get(gate.runId);
      const expected = name === 'copied receipt' ? 'unverified'
        : label === 'module' ? (name.startsWith('module ') ? 'here' : 'elsewhere')
        : label === 'foreign' ? (name === 'foreign build' ? 'here' : 'elsewhere')
        : name === 'foreign build' ? 'elsewhere' : 'here';
      verdicts.push([label, name, gate.approvalProject?.placement, 'root' in (gate.approvalProject ?? {})]);
      wanted.push([label, name, expected, false]);
    }
  }
  t.diagnostic(JSON.stringify(results));
  for (const key of Object.keys(paths))
    assert.deepEqual(results[key], ['module build', 'module folder', 'own build', 'own folder'], key);
  assert.deepEqual(results.module, ['module build', 'module folder']);
  assert.deepEqual(results.foreign, ['foreign build']);
  assert.deepEqual(verdicts, wanted);
});

test('Decisions displays the verdict without making a second project comparison', () => {
  for (const dir of ['src/components/cockpit/notify', 'src/overview']) {
    for (const file of readdirSync(dir, { recursive: true }).filter(name => /\.[jt]sx?$/.test(name))) {
      const text = readFileSync(join(dir, file), 'utf8');
      assert.doesNotMatch(text, /\bofAnotherProject\b|approvalProject\??\.root\b/, file);
    }
  }
});
