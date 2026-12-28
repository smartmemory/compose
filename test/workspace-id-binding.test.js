/**
 * COMP-WORKSPACE-ID-BINDING-1: an HTTP workspace id opens only a root this server was started with or switched to.
 * Every fixture lives in its own fresh directory under os.tmpdir(); no test here points at a real workspace.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import express from 'express';
import { pollUntil } from './helpers/poll-until.js';
import { AgentRegistry } from '../server/agent-registry.js';
import { WorkspaceRuntime } from '../server/workspace-runtime.js';
import { createWorkspaceMiddleware } from '../server/workspace-middleware.js';
import { getTargetRoot, switchProject } from '../server/project-root.js';

const repo = path.resolve(import.meta.dirname, '..');
const ID_HEADER = 'x-compose-workspace-id';

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
}

/** A workspace with one feature folder, so opening it for writing would seed .compose/data/vision-state.json. */
function makeWorkspace(root, workspaceId) {
  write(path.join(root, '.compose/compose.json'), { version: 1, workspaceId, capabilities: { stratum: false } });
  write(path.join(root, 'docs/features/SEED-1/feature.json'), { code: 'SEED-1', description: `seed of ${workspaceId}`, status: 'PLANNED' });
  return root;
}

/** Every path below root (directories included) with a digest of its content, leaving out the `except` subtrees. */
function snapshot(root, except = []) {
  const entries = {};
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (except.includes(full)) continue;
      const name = path.relative(root, full);
      if (entry.isDirectory()) { entries[name] = 'dir'; walk(full); }
      else entries[name] = createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    }
  };
  walk(root);
  return entries;
}

function tempDir(t, name) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `compose-${name}-`)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function freePort() {
  const socket = net.createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

const KEY = 'binding-key'; // without it the server takes no write (write-authority.test.js)

async function call(url, route, { method = 'GET', body, id } = {}) {
  const response = await fetch(url + route, {
    method,
    headers: { 'Content-Type': 'application/json', Connection: 'close', 'x-compose-token': KEY, ...(id ? { [ID_HEADER]: id } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

/** The production entrypoint, with a minimal environment: no provider keys, and HOME inside the fixture directory. */
async function startServer(t, dir, target) {
  const port = await freePort();
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: repo,
    env: { PATH: process.env.PATH, HOME: home, TMPDIR: os.tmpdir(), COMPOSE_TARGET: target, PORT: String(port), AGENT_PORT: String(await freePort()), COMPOSE_HOST: '127.0.0.1', COMPOSE_API_TOKEN: KEY },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  t.after(async () => {
    if (child.exitCode !== null) return;
    child.kill('SIGTERM');
    await once(child, 'exit');
  });
  const url = `http://127.0.0.1:${port}`;
  await pollUntil(async () => {
    try { return (await call(url, '/api/health')).status === 200; }
    catch { if (child.exitCode !== null) throw new Error(logs); return false; }
  }, 'server startup', { rethrow: () => child.exitCode !== null });
  return url;
}

const REQUESTS = [
  ['GET', '/api/settings'],
  ['GET', '/api/vision/items'],
  ['PATCH', '/api/settings', { ui: { theme: 'dark' } }],
  ['POST', '/api/vision/items', { title: 'stray', type: 'feature' }],
];

test('production server: an id shared by an enclosing workspace and a sibling copy is refused and neither changes', { timeout: 120000 }, async t => {
  const dir = tempDir(t, 'id-binding');
  const enclosing = makeWorkspace(path.join(dir, 'enclosing'), 'shared-id');
  const inner = makeWorkspace(path.join(enclosing, 'inner'), 'inner-id');
  const sibling = makeWorkspace(path.join(dir, 'sibling'), 'shared-id');
  const url = await startServer(t, dir, inner);

  const before = { enclosing: snapshot(enclosing, [inner]), sibling: snapshot(sibling) };
  for (const [method, route, body] of REQUESTS) {
    const response = await call(url, route, { method, body, id: 'shared-id' });
    assert.deepEqual({ enclosing: snapshot(enclosing, [inner]), sibling: snapshot(sibling) }, before, `${method} ${route} changed a workspace that is not served`);
    assert.equal(response.status, 400, `${method} ${route}`);
    assert.equal(response.body.code, 'WorkspaceUnknown');
    assert.match(response.body.error, /not served by this Compose server/);
    assert.ok(!JSON.stringify(response.body).includes(enclosing), 'the refusal does not disclose the unbound root');
  }
});

test('production server: an unknown id is refused with no file created, also for a workspace nested in the served root', { timeout: 120000 }, async t => {
  const dir = tempDir(t, 'id-unknown');
  const served = makeWorkspace(path.join(dir, 'served'), 'served-id');
  const nested = makeWorkspace(path.join(served, 'nested'), 'nested-id');
  const url = await startServer(t, dir, served);

  const before = snapshot(dir);
  for (const id of ['no-such-id', 'nested-id', path.basename(dir)]) {
    for (const [method, route, body] of REQUESTS) {
      const response = await call(url, route, { method, body, id });
      assert.deepEqual(snapshot(dir), before, `${method} ${route} with id ${id} changed a file`);
      assert.equal(response.status, 400, `${method} ${route} with id ${id}`);
      assert.equal(response.body.code, 'WorkspaceUnknown');
    }
  }

  // An explicit switch is what makes a workspace addressable, and it stays so after switching away.
  assert.equal((await call(url, '/api/project/switch', { method: 'POST', body: { path: nested } })).status, 200);
  assert.equal((await call(url, '/api/project/switch', { method: 'POST', body: { path: served } })).status, 200);
  assert.equal((await call(url, '/api/settings', { method: 'PATCH', body: { ui: { theme: 'dark' } }, id: 'nested-id' })).status, 200);
  assert.equal(JSON.parse(fs.readFileSync(path.join(nested, '.compose/data/settings.json'))).ui.theme, 'dark');
});

test('A02-N8 production server: a switch to a folder that is no project is refused, says how to make it one, and writes nothing', { timeout: 120000 }, async t => {
  const dir = tempDir(t, 'no-project');
  const served = makeWorkspace(path.join(dir, 'served'), 'served-id');
  const plain = path.join(dir, 'holiday photos'), littered = path.join(dir, 'littered');
  write(path.join(plain, 'note.txt'), 'mine');
  // What the old switch left behind does not make the folder a project.
  fs.mkdirSync(path.join(littered, '.compose/data'), { recursive: true });
  const url = await startServer(t, dir, served);
  const before = snapshot(dir, [served, path.join(dir, 'home')]);
  for (const folder of [plain, littered]) {
    const refused = await call(url, '/api/project/switch', { method: 'POST', body: { path: folder } });
    assert.deepEqual(snapshot(dir, [served, path.join(dir, 'home')]), before, 'the switch wrote into the folder');
    assert.equal(refused.status, 400);
    assert.equal(refused.body.code, 'NotAProject');
    assert.match(refused.body.error, /no Compose project yet.*run "compose init" in that folder/);
    assert.ok(refused.body.error.length <= 200 && !refused.body.error.includes(dir), 'fits the page and shows no whole path');
  }
  for (const wrong of [path.join(dir, 'gone'), path.join(plain, 'note.txt')]) {
    const refused = await call(url, '/api/project/switch', { method: 'POST', body: { path: wrong } });
    assert.equal(refused.status, 400);
    assert.ok(!refused.body.error.includes(dir), 'no path in the sentence');
  }
  assert.equal((await call(url, '/api/workspace')).body.root, served, 'the open project stays');
  // The way out: what compose init writes makes it a project.
  write(path.join(plain, '.compose/compose.json'), { version: 1, workspaceId: 'photos', capabilities: { stratum: false } });
  assert.equal((await call(url, '/api/project/switch', { method: 'POST', body: { path: plain } })).status, 200);
});

test('production server: the id of the served root works for reads and writes', { timeout: 120000 }, async t => {
  const dir = tempDir(t, 'id-bound');
  const served = makeWorkspace(path.join(dir, 'served'), 'served-id');
  const url = await startServer(t, dir, served);
  assert.equal((await call(url, '/api/settings', { id: 'served-id' })).status, 200);
  assert.equal((await call(url, '/api/settings', { method: 'PATCH', body: { ui: { theme: 'dark' } }, id: 'served-id' })).status, 200);
  assert.equal(JSON.parse(fs.readFileSync(path.join(served, '.compose/data/settings.json'))).ui.theme, 'dark');
});

/** Middleware and runtime wired as in server/index.js, in process so a test can control capacity and bindings. */
async function startRuntime(t, options) {
  const previousRoot = getTargetRoot();
  const app = express();
  app.use(express.json());
  const server = http.createServer(app);
  const runtime = new WorkspaceRuntime(server, options);
  app.use(createWorkspaceMiddleware({ resolveKnownWorkspace: id => runtime.resolveKnownWorkspace(id) }));
  app.use((req, res, next) => runtime.handle(req, res, next));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => {
    runtime.close();
    switchProject(previousRoot);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  return { runtime, url: `http://127.0.0.1:${server.address().port}` };
}

test('two bound roots with one id are refused as ambiguous', { timeout: 30000 }, async t => {
  const dir = tempDir(t, 'id-collision');
  const a = makeWorkspace(path.join(dir, 'a'), 'twin-id'), b = makeWorkspace(path.join(dir, 'b'), 'twin-id');
  const { runtime, url } = await startRuntime(t);
  runtime.switch(a); runtime.switch(b);
  const before = snapshot(dir);
  const response = await call(url, '/api/settings', { method: 'PATCH', body: { ui: { theme: 'dark' } }, id: 'twin-id' });
  assert.equal(response.status, 409);
  assert.equal(response.body.code, 'WorkspaceIdCollision');
  assert.deepEqual(snapshot(dir), before);
});

test('A02-F2 production server: a second folder with the same name is refused naming both, and the open project keeps working', { timeout: 120000 }, async t => {
  const dir = tempDir(t, 'id-twin-switch');
  const [mine, other] = ['work', 'old'].map(name => {
    const root = path.join(dir, name, 'app');
    write(path.join(root, '.compose/compose.json'), { version: 1, capabilities: { stratum: false } });
    return root;
  });
  const url = await startServer(t, dir, mine);
  const refused = await call(url, '/api/project/switch', { method: 'POST', body: { path: other } });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /two projects are both called "app" \(work\/app and old\/app\)/);
  assert.ok(refused.body.error.length <= 200, 'the page shows the first 200 characters');
  assert.ok(!refused.body.error.includes(dir), 'no whole path on screen');
  assert.equal((await call(url, '/api/workspace')).body.root, mine);
  assert.equal((await call(url, '/api/settings', { id: 'app' })).status, 200, 'the open project still answers');
  assert.equal((await call(url, '/api/project/switch', { method: 'POST', body: { path: mine } })).status, 200, 'the way back');
  // With an id of its own the second one opens, without a restart.
  write(path.join(other, '.compose/compose.json'), { version: 1, workspaceId: 'app-old', capabilities: { stratum: false } });
  assert.equal((await call(url, '/api/project/switch', { method: 'POST', body: { path: other } })).status, 200);
  assert.equal((await call(url, '/api/settings', { id: 'app-old' })).status, 200);
});

test('reading a bound workspace that was evicted writes nothing; the first write opens it fully', { timeout: 30000 }, async t => {
  const dir = tempDir(t, 'id-evicted');
  const [a, b, c] = ['a', 'b', 'c'].map(name => makeWorkspace(path.join(dir, name), `evict-${name}`));
  const { runtime, url } = await startRuntime(t, { maxWorkspaces: 2 });
  for (const root of [a, b, c]) runtime.switch(root);
  assert.equal(runtime.get(a), undefined, 'a was evicted');

  // State that a write-capable open would rewrite: no seeded SEED-1 item, and a duplicate gate that loading migrates away.
  const gate = { id: 'gate-1', status: 'resolved', outcome: 'approve' };
  const stateFile = path.join(a, '.compose/data/vision-state.json');
  write(stateFile, { items: [], connections: [], gates: [gate, gate] });
  fs.rmSync(path.join(a, 'docs/ideabox'), { recursive: true, force: true });
  let before = snapshot(a);
  for (const route of ['/api/settings', '/api/vision/items']) {
    assert.equal((await call(url, route, { id: 'evict-a' })).status, 200);
    assert.deepEqual(snapshot(a), before, `GET ${route} wrote to the workspace`);
  }

  assert.equal((await call(url, '/api/settings', { method: 'PATCH', body: { ui: { theme: 'dark' } }, id: 'evict-a' })).status, 200);
  const state = JSON.parse(fs.readFileSync(stateFile));
  assert.equal(state.gates.length, 1, 'the deferred migration is saved');
  assert.ok(state.items.some(item => item.lifecycle?.featureCode === 'SEED-1'), 'the deferred seeding ran');

  // The same with no data directory at all.
  runtime.switch(b); runtime.switch(c);
  assert.equal(runtime.get(a), undefined, 'a was evicted again');
  fs.rmSync(path.join(a, '.compose/data'), { recursive: true });
  before = snapshot(a);
  assert.equal((await call(url, '/api/vision/items', { id: 'evict-a' })).status, 200);
  assert.deepEqual(snapshot(a), before, 'a read does not create the data directory');

  // Switching to a workspace that is only open for reading makes it a full one.
  const context = runtime.switch(a);
  assert.equal(context.readOnly, false);
  assert.ok(fs.existsSync(stateFile));
});

const MANUAL_STATE = {
  items: [
    { id: 'manual-1', type: 'task', title: 'made by hand', status: 'planned', files: [], slug: 'made-by-hand' },
    { id: 'manual-2', type: 'task', title: 'also by hand', status: 'planned', files: [], slug: 'also-by-hand' },
  ],
  connections: [{ id: 'conn-1', fromId: 'manual-1', toId: 'manual-2', type: 'informs' }],
  gates: [{ id: 'gate-1', status: 'resolved', outcome: 'approve' }],
};

/** Make reads of one file fail as a failing disk would, until the returned function is called. */
function failReads(t, file) {
  const read = fs.readFileSync;
  const mocked = t.mock.method(fs, 'readFileSync', (target, ...rest) => {
    if (target === file) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' });
    return read(target, ...rest);
  });
  return () => mocked.mock.restore();
}

function assertManualStateAndSeed(stateFile) {
  const state = JSON.parse(fs.readFileSync(stateFile));
  assert.deepEqual(state.items.filter(item => item.id.startsWith('manual-')).map(item => item.id), ['manual-1', 'manual-2']);
  assert.deepEqual(state.connections, MANUAL_STATE.connections);
  assert.deepEqual(state.gates.map(gate => gate.id), ['gate-1']);
  assert.ok(state.items.some(item => item.lifecycle?.featureCode === 'SEED-1'), 'seeding ran after the successful load');
}

for (const fault of ['read error', 'truncated file']) {
  test(`a ${fault} while a read-only workspace is opened for writing loses nothing, and a retry works`, { timeout: 30000 }, async t => {
    const dir = tempDir(t, 'id-promote');
    const [a, b, c] = ['a', 'b', 'c'].map(name => makeWorkspace(path.join(dir, name), `promote-${name}`));
    const { runtime, url } = await startRuntime(t, { maxWorkspaces: 2 });
    for (const root of [a, b, c]) runtime.switch(root);
    const stateFile = path.join(a, '.compose/data/vision-state.json');
    write(stateFile, MANUAL_STATE);
    assert.equal((await call(url, '/api/vision/items', { id: 'promote-a' })).status, 200);
    const context = runtime.get(a);
    assert.equal(context.readOnly, true);

    const good = fs.readFileSync(stateFile);
    if (fault === 'truncated file') fs.writeFileSync(stateFile, good.subarray(0, good.length - 20));
    const before = snapshot(a);
    const repair = fault === 'read error' ? failReads(t, stateFile) : () => fs.writeFileSync(stateFile, good);
    const patch = { method: 'PATCH', body: { ui: { theme: 'dark' } }, id: 'promote-a' };
    const refused = await call(url, '/api/settings', patch);
    assert.equal(refused.status, 500);
    assert.equal(refused.body.code, 'VisionStateUnreadable');
    assert.throws(() => runtime.switch(a), { code: 'VisionStateUnreadable' });
    assert.equal(runtime.active, runtime.get(c), 'a failed switch leaves the active workspace alone');
    assert.equal(context.readOnly, true);
    assert.equal(context.store.readOnly, true);
    assert.deepEqual([...context.store.items.keys()], ['manual-1', 'manual-2'], 'the loaded state is kept, without seeds');
    assert.deepEqual([context.store.connections.size, context.store.gates.size], [1, 1]);
    if (fault === 'read error') repair();
    assert.deepEqual(snapshot(a), before, 'the failed promotion wrote something');
    if (fault === 'truncated file') repair();

    assert.equal((await call(url, '/api/settings', patch)).status, 200);
    assert.equal(context.readOnly, false);
    assertManualStateAndSeed(stateFile);
  });
}

test('opening a read-only workspace for writing shows the agents others registered meanwhile', { timeout: 30000 }, async t => {
  const dir = tempDir(t, 'agents-promote');
  const [a, b, c] = ['a', 'b', 'c'].map(name => makeWorkspace(path.join(dir, name), `agents-${name}`));
  const { runtime, url } = await startRuntime(t, { maxWorkspaces: 2 });
  for (const root of [a, b, c]) runtime.switch(root);
  const tree = async () => (await call(url, '/api/agents/tree', { id: 'agents-a' })).body.agents.map(agent => agent.agentId).sort();
  assert.deepEqual(await tree(), []);
  assert.equal(runtime.get(a).readOnly, true);

  const other = new AgentRegistry(path.join(a, '.compose/data'));
  other.register('from-elsewhere', { prompt: 'fixture' });
  other.complete('from-elsewhere', { status: 'complete', exitCode: 0 });
  assert.equal((await call(url, '/api/settings', { method: 'PATCH', body: { ui: { theme: 'dark' } }, id: 'agents-a' })).status, 200);
  assert.deepEqual(await tree(), ['from-elsewhere']);
  runtime.get(a).visionServer._agentRegistry.register('from-here', {});
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(a, '.compose/data/agents.json'))).map(agent => agent.agentId), ['from-elsewhere', 'from-here']);
});

test('a workspace with unsaved agent changes is never evicted by a read, and is evictable again once they are saved', { timeout: 30000 }, async t => {
  const dir = tempDir(t, 'unsaved-evict');
  const [a, b, c] = ['a', 'b', 'c'].map(name => makeWorkspace(path.join(dir, name), `unsaved-${name}`));
  const { runtime, url } = await startRuntime(t, { maxWorkspaces: 2 });
  for (const root of [a, b, c]) runtime.switch(root);
  const context = runtime.get(b), registry = context.visionServer._agentRegistry;
  const data = path.join(b, '.compose/data');
  fs.chmodSync(data, 0o555);
  // Cleanup removes the fixture before any later hook runs, so the directory must be writable again by then.
  const unlock = () => fs.chmodSync(data, 0o755);
  try { await refuseEviction(); } finally { unlock(); }
  await pollUntil(() => !registry.saveError, 'the automatic retry', { timeoutMs: 20000 });
  assert.equal((await call(url, '/api/settings', { id: 'unsaved-a' })).status, 200);
  assert.equal(runtime.get(b), undefined, 'a saved workspace can be evicted');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'agents.json'))).map(agent => [agent.agentId, agent.status]), [['worker', 'complete']]);

  async function refuseEviction() {
    // Neither change reaches the disk, so nothing on disk says that this workspace still has something to lose.
    assert.throws(() => registry.register('worker', {}), { code: 'AgentRegistrySaveFailed' });
    assert.throws(() => registry.complete('worker', { status: 'complete', exitCode: 0 }), { code: 'AgentRegistrySaveFailed' });
    assert.equal(fs.existsSync(path.join(data, 'agents.json')), false);

    const before = { a: snapshot(a), b: snapshot(b) };
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      for (const [id, status] of [['unsaved-a', 409], ['unsaved-b', 200]]) {
        const response = await fetch(`${url}/api/settings`, { method, headers: { Connection: 'close', [ID_HEADER]: id } });
        const body = await response.text();
        assert.equal(runtime.get(b), context, `${method} for ${id} evicted the workspace with unsaved changes`);
        assert.equal(registry.get('worker').status, 'complete');
        assert.equal(response.status, status, `${method} ${id}`);
        if (method !== 'HEAD' && status === 409) assert.equal(JSON.parse(body).code, 'WorkspaceCapacityExceeded');
        assert.deepEqual({ a: snapshot(a), b: snapshot(b) }, before, `${method} for ${id} wrote something`);
      }
    }
  }
});

test('seeding that cannot be saved keeps the workspace open and marked unsaved, and the next write saves it', { timeout: 30000 }, async t => {
  const dir = tempDir(t, 'unsaved-seed');
  const [a, b, c] = ['a', 'b', 'c'].map(name => makeWorkspace(path.join(dir, name), `seed-${name}`));
  const { runtime, url } = await startRuntime(t, { maxWorkspaces: 2 });
  runtime.switch(a); runtime.switch(c);
  const stateFile = path.join(b, '.compose/data/vision-state.json');
  const write = fs.writeFileSync;
  const full = t.mock.method(fs, 'writeFileSync', (target, ...rest) => {
    if (String(target).startsWith(stateFile)) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    return write(target, ...rest);
  });
  runtime.switch(b);
  const context = runtime.get(b);
  runtime.switch(c);
  assert.equal(fs.existsSync(stateFile), false);
  assert.equal(context.visionServer.hasUnsavedChanges, true, 'the seeded items are only in memory, which nothing shows');
  assert.equal((await call(url, '/api/vision/items', { id: 'seed-a' })).status, 409, 'the only idle workspace holds unsaved items');
  assert.equal(runtime.get(b), context);

  // A change by a user is different from seeding: it is refused, and the seeded items stay.
  const body = { type: 'task', title: 'by hand' };
  const refused = await call(url, '/api/vision/items', { method: 'POST', body, id: 'seed-b' });
  assert.deepEqual([refused.status, refused.body.code], [500, 'VisionStateNotSaved']);
  assert.deepEqual((await call(url, '/api/vision/items', { id: 'seed-b' })).body.items.map(item => item.title), ['SEED-1']);

  full.mock.restore();
  assert.equal((await call(url, '/api/vision/items', { method: 'POST', body, id: 'seed-b' })).status, 201);
  assert.equal(context.visionServer.hasUnsavedChanges, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(stateFile)).items.map(item => item.title), ['SEED-1', 'by hand']);
  assert.equal((await call(url, '/api/vision/items', { id: 'seed-a' })).status, 200);
  assert.equal(runtime.get(b), undefined, 'a saved workspace can be evicted');
});

test('reading gates of a read-only workspace shows expired ones without saving them', { timeout: 30000 }, async t => {
  const dir = tempDir(t, 'gate-expiry');
  const [a, b] = ['a', 'b'].map(name => makeWorkspace(path.join(dir, name), `expiry-${name}`));
  const gates = ['one', 'two'].map(stepId => ({ id: `flow:${stepId}:1`, flowId: 'flow', stepId, status: 'pending', createdAt: '2020-01-01T00:00:00.000Z' }));
  write(path.join(a, '.compose/data/vision-state.json'), { items: [], connections: [], gates });
  const { runtime, url } = await startRuntime(t);
  runtime.switch(b);
  runtime.bind(a);
  const before = snapshot(a);
  assert.equal((await call(url, '/api/vision/gates/flow:one:1', { id: 'expiry-a' })).body.status, 'expired');
  assert.deepEqual(snapshot(a), before, 'GET /gates/:id wrote to the workspace');
  assert.deepEqual((await call(url, '/api/vision/gates', { id: 'expiry-a' })).body.gates, []);
  assert.deepEqual(snapshot(a), before, 'GET /gates wrote to the workspace');
});

test('a workspace whose saved state cannot be read is not opened, so nothing is seeded over it', { timeout: 30000 }, async t => {
  const dir = tempDir(t, 'id-unreadable');
  const [a, b] = ['a', 'b'].map(name => makeWorkspace(path.join(dir, name), `unreadable-${name}`));
  const { runtime, url } = await startRuntime(t);
  runtime.switch(b);
  runtime.bind(a);
  const stateFile = path.join(a, '.compose/data/vision-state.json');
  write(stateFile, MANUAL_STATE);
  const before = snapshot(a);
  const repair = failReads(t, stateFile);
  assert.throws(() => runtime.switch(a), { code: 'VisionStateUnreadable' });
  for (const [method, body] of [['GET'], ['PATCH', { ui: { theme: 'dark' } }]]) {
    const response = await call(url, '/api/settings', { method, body, id: 'unreadable-a' });
    assert.equal(response.status, 500, method);
    assert.equal(response.body.code, 'VisionStateUnreadable');
  }
  repair();
  assert.deepEqual(snapshot(a), before);
  runtime.switch(a);
  assertManualStateAndSeed(stateFile);
});

// ── COMP-VISION-PERSIST-1 (H1): ids that a map would collapse ────────────────────────────────────────────────────────

const COLLAPSING = {
  'repeated item ids': { ...MANUAL_STATE, items: [...MANUAL_STATE.items, { ...MANUAL_STATE.items[0], title: 'a different item' }] },
  'a missing item id': { ...MANUAL_STATE, items: [...MANUAL_STATE.items, { type: 'task', title: 'no id', status: 'planned' }] },
  'repeated connection ids': { ...MANUAL_STATE, connections: [...MANUAL_STATE.connections, { id: 'conn-1', fromId: 'manual-2', toId: 'manual-1', type: 'blocks' }] },
  'a missing connection id': { ...MANUAL_STATE, connections: [...MANUAL_STATE.connections, { fromId: 'manual-2', toId: 'manual-1', type: 'blocks' }] },
};

test('production server: startup on a state file with repeated or missing ids is refused and leaves its bytes', { timeout: 120000 }, async t => {
  for (const name of ['repeated item ids', 'a missing connection id']) {
    const dir = tempDir(t, 'ids-startup');
    const root = makeWorkspace(path.join(dir, 'served'), 'ids-startup');
    const stateFile = path.join(root, '.compose/data/vision-state.json');
    write(stateFile, JSON.stringify(COLLAPSING[name], null, 4));
    const bytes = fs.readFileSync(stateFile);
    await assert.rejects(startServer(t, dir, root), /vision-state\.json cannot be read .*(is repeated|has no id)/s, name);
    assert.deepEqual(fs.readFileSync(stateFile), bytes, name);
    assert.deepEqual(fs.readdirSync(path.dirname(stateFile)).filter(file => file.startsWith('vision-state')), ['vision-state.json']);
  }
});

test('promotion of a state file with repeated or missing ids is refused, leaves its bytes and can be retried', { timeout: 60000 }, async t => {
  const dir = tempDir(t, 'ids-promote');
  const [a, b, c] = ['a', 'b', 'c'].map(name => makeWorkspace(path.join(dir, name), `ids-${name}`));
  const { runtime, url } = await startRuntime(t, { maxWorkspaces: 2 });
  for (const root of [a, b, c]) runtime.switch(root);
  const stateFile = path.join(a, '.compose/data/vision-state.json');
  write(stateFile, MANUAL_STATE);
  const good = fs.readFileSync(stateFile);
  assert.equal((await call(url, '/api/vision/items', { id: 'ids-a' })).status, 200);
  const context = runtime.get(a);
  for (const [name, state] of Object.entries(COLLAPSING)) {
    write(stateFile, JSON.stringify(state));
    const bytes = fs.readFileSync(stateFile);
    const refused = await call(url, '/api/vision/items', { method: 'POST', body: { title: 'new', type: 'feature' }, id: 'ids-a' });
    assert.equal(refused.status, 500, name);
    assert.equal(refused.body.code, 'VisionStateUnreadable', name);
    assert.throws(() => runtime.switch(a), { code: 'VisionStateUnreadable' });
    assert.deepEqual(fs.readFileSync(stateFile), bytes, name);
    assert.equal(context.readOnly, true);
    assert.deepEqual([...context.store.items.keys()], ['manual-1', 'manual-2'], 'the earlier state is kept');
    assert.equal(context.store.items.get('manual-1').title, 'made by hand');
  }
  fs.writeFileSync(stateFile, good);
  runtime.switch(a);
  assertManualStateAndSeed(stateFile);
});

test('a bound link that is re-pointed does not carry its binding to the new directory', { timeout: 30000 }, async t => {
  const dir = tempDir(t, 'id-link');
  const first = makeWorkspace(path.join(dir, 'first'), 'link-id'), second = makeWorkspace(path.join(dir, 'second'), 'link-id');
  const other = makeWorkspace(path.join(dir, 'other'), 'other-id');
  const link = path.join(dir, 'link');
  fs.symlinkSync(first, link);
  const { runtime, url } = await startRuntime(t);
  runtime.switch(link); runtime.switch(other);
  assert.equal((await call(url, '/api/settings', { id: 'link-id' })).status, 200);
  fs.unlinkSync(link); fs.symlinkSync(second, link);
  const before = snapshot(second);
  const response = await call(url, '/api/settings', { id: 'link-id' });
  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'WorkspaceUnknown');
  assert.deepEqual(snapshot(second), before);
});

// COMP-WORKSPACE-ID-BINDING-1 post-land fix r1: contexts are keyed by real path, so the binding must hold the real path too.
function keepState(root, title) {
  write(path.join(root, '.compose/data/vision-state.json'), {
    items: [{ id: 'keep-1', type: 'task', title, status: 'planned', files: [], slug: title.toLowerCase() }], connections: [], gates: [],
  });
}
const titles = root => JSON.parse(fs.readFileSync(path.join(root, '.compose/data/vision-state.json'))).items.map(item => item.title).sort();
const NEW_ITEM = { title: 'NEW', type: 'task' };

/** link -> A is opened and left for C, then the link is re-pointed at B. */
async function repointedLink(t, name) {
  const dir = tempDir(t, name);
  const a = makeWorkspace(path.join(dir, 'a'), 'wsa-id'), b = makeWorkspace(path.join(dir, 'b'), 'wsb-id');
  const c = makeWorkspace(path.join(dir, 'c'), 'wsc-id');
  keepState(a, 'A-KEEP'); keepState(b, 'B-KEEP');
  const link = path.join(dir, 'link');
  fs.symlinkSync(a, link);
  const started = await startRuntime(t);
  return { ...started, dir, a, b, c, link, repoint() { fs.unlinkSync(link); fs.symlinkSync(b, link); } };
}

test('a link re-pointed after its workspace was left: reopening that workspace by its real path saves into it, never into the new target', { timeout: 30000 }, async t => {
  const { runtime, url, a, b, c, link, repoint } = await repointedLink(t, 'id-repoint-reopen');
  runtime.switch(link); runtime.switch(c);
  repoint();
  const bBefore = snapshot(b);
  runtime.switch(a);
  const added = await call(url, '/api/vision/items', { method: 'POST', body: NEW_ITEM });
  assert.equal(added.status, 201);
  assert.deepEqual(snapshot(b), bBefore, 'B is untouched');
  assert.deepEqual(titles(b), ['B-KEEP']);
  assert.ok(titles(a).includes('NEW') && titles(a).includes('A-KEEP'), 'the item landed in A beside its own');
});

test('a link re-pointed while its workspace stays active: a save still lands in that workspace', { timeout: 30000 }, async t => {
  const { runtime, url, a, b, link, repoint } = await repointedLink(t, 'id-repoint-active');
  runtime.switch(link);
  repoint();
  const bBefore = snapshot(b);
  const added = await call(url, '/api/vision/items', { method: 'POST', body: NEW_ITEM });
  assert.equal(added.status, 201);
  assert.deepEqual(snapshot(b), bBefore, 'B is untouched');
  assert.ok(titles(a).includes('NEW') && titles(a).includes('A-KEEP'));
});

test('after a link was re-pointed and its old workspace reopened, the new target (never opened) cannot be written by its id', { timeout: 30000 }, async t => {
  const { runtime, url, b, c, link, repoint } = await repointedLink(t, 'id-repoint-settings');
  runtime.switch(link); runtime.switch(c);
  repoint();
  runtime.switch(fs.realpathSync(path.join(path.dirname(link), 'a')));
  const bBefore = snapshot(b);
  const response = await call(url, '/api/settings', { method: 'PATCH', body: { ui: { theme: 'dark' } }, id: 'wsb-id' });
  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'WorkspaceUnknown');
  assert.deepEqual(snapshot(b), bBefore);
});

test('a link re-pointed and then switched to opens the new target, and saves land there only', { timeout: 30000 }, async t => {
  const { runtime, url, a, b, c, link, repoint } = await repointedLink(t, 'id-repoint-switch');
  runtime.switch(link); runtime.switch(c);
  repoint();
  const aBefore = snapshot(a);
  runtime.switch(link);
  const added = await call(url, '/api/vision/items', { method: 'POST', body: NEW_ITEM, id: 'wsb-id' });
  assert.equal(added.status, 201);
  assert.deepEqual(snapshot(a), aBefore, 'A is untouched');
  assert.ok(titles(b).includes('NEW') && titles(b).includes('B-KEEP'));
});

test('a linked root with no workspaceId keeps the id of its link name, and the binding holds the real path', { timeout: 30000 }, async t => {
  const dir = tempDir(t, 'id-link-name');
  const target = path.join(dir, 'target-dir');
  write(path.join(target, '.compose/compose.json'), { version: 1, capabilities: { stratum: false } });
  const other = makeWorkspace(path.join(dir, 'other'), 'other-id');
  const link = path.join(dir, 'mylink');
  fs.symlinkSync(target, link);
  const { runtime, url } = await startRuntime(t);
  runtime.switch(link); runtime.switch(other);
  assert.equal(runtime.get(link).binding.targetRoot, target, 'the binding holds the real path');
  assert.equal((await call(url, '/api/settings', { id: 'mylink' })).status, 200);
  assert.equal((await call(url, '/api/settings', { id: 'target-dir' })).status, 200, 'the id of the real folder (what /api/workspace hands the browser) works too');
});

/** A link to a workspace with no workspaceId, and another workspace to start on. */
function linkFixture(t, name) {
  const dir = tempDir(t, name);
  const target = path.join(dir, 'target-dir');
  write(path.join(target, '.compose/compose.json'), { version: 1, capabilities: { stratum: false } });
  const link = path.join(dir, 'mylink');
  fs.symlinkSync(target, link);
  return { dir, target, link };
}

async function assertBrowserFlow(url, target, id) {
  assert.equal((await call(url, '/api/settings', { id })).status, 200, id);
  assert.equal((await call(url, '/api/vision/items', { method: 'POST', body: { title: 'NEW', type: 'task' }, id })).status, 201);
  assert.ok(titles(target).includes('NEW'), 'saved in the target files');
}

test('production server started through a link: the id it hands the browser works', { timeout: 120000 }, async t => {
  const { dir, target, link } = linkFixture(t, 'id-boot-link');
  const url = await startServer(t, dir, link);
  const boot = await call(url, '/api/workspace');
  await assertBrowserFlow(url, target, boot.body.id);
  assert.equal((await call(url, '/api/settings', { id: 'mylink' })).status, 200, 'the link-name id still works');
});

test('production server switched to a link: the id /api/workspace hands the browser works', { timeout: 120000 }, async t => {
  const { dir, target, link } = linkFixture(t, 'id-switch-link');
  const start = makeWorkspace(path.join(dir, 'start'), 'start-id');
  const url = await startServer(t, dir, start);
  assert.equal((await call(url, '/api/project/switch', { method: 'POST', body: { path: link } })).status, 200);
  const boot = await call(url, '/api/workspace');
  assert.equal(boot.body.id, 'target-dir');
  await assertBrowserFlow(url, target, boot.body.id);
  assert.equal((await call(url, '/api/settings', { id: 'mylink' })).status, 200, 'the link-name id still works');
});

test('WebSocket: the id /api/workspace hands the browser is accepted for a workspace opened through a link', { timeout: 120000 }, async t => {
  const { dir, link } = linkFixture(t, 'id-ws-link');
  const url = await startServer(t, dir, link);
  const boot = await call(url, '/api/workspace');
  for (const id of [boot.body.id, 'mylink']) {
    const ws = new WebSocket(`ws${url.slice(4)}/ws/vision?workspaceId=${id}`);
    const outcome = await new Promise(resolve => { ws.onopen = () => resolve('open'); ws.onerror = () => resolve('refused'); });
    ws.close();
    assert.equal(outcome, 'open', id);
  }
  const bad = new WebSocket(`ws${url.slice(4)}/ws/vision?workspaceId=nobody`);
  assert.equal(await new Promise(resolve => { bad.onopen = () => resolve('open'); bad.onerror = () => resolve('refused'); }), 'refused');
});

test('a link opened by name: after it is re-pointed, neither its id nor the old real folder id reaches the new target', { timeout: 30000 }, async t => {
  const dir = tempDir(t, 'id-repoint-both');
  const a = path.join(dir, 'a-dir'), b = path.join(dir, 'b-dir');
  for (const root of [a, b]) write(path.join(root, '.compose/compose.json'), { version: 1, capabilities: { stratum: false } });
  const link = path.join(dir, 'lnk');
  fs.symlinkSync(a, link);
  const { runtime, url } = await startRuntime(t);
  runtime.switch(link);
  assert.equal((await call(url, '/api/settings', { id: 'a-dir' })).status, 200);
  fs.unlinkSync(link); fs.symlinkSync(b, link);
  const before = snapshot(b);
  for (const id of ['lnk', 'a-dir', 'b-dir']) {
    const response = await call(url, '/api/settings', { method: 'PATCH', body: { ui: { theme: 'dark' } }, id });
    assert.equal(response.status, 400, id);
    assert.equal(response.body.code, 'WorkspaceUnknown', id);
  }
  assert.deepEqual(snapshot(b), before, 'the new target is untouched');
});

test('a link named foo and a real folder foo opened through another link answer to one id: refused as a collision', { timeout: 30000 }, async t => {
  const dir = tempDir(t, 'id-link-collision');
  const x = path.join(dir, 'x-dir'), realFoo = path.join(dir, 'sub', 'foo');
  for (const root of [x, realFoo]) write(path.join(root, '.compose/compose.json'), { version: 1, capabilities: { stratum: false } });
  const linkFoo = path.join(dir, 'foo'), other = path.join(dir, 'other-link');
  fs.symlinkSync(x, linkFoo); fs.symlinkSync(realFoo, other);
  const { runtime, url } = await startRuntime(t);
  runtime.switch(linkFoo); runtime.switch(other);
  const before = [snapshot(x), snapshot(realFoo)];
  const response = await call(url, '/api/settings', { method: 'PATCH', body: { ui: { theme: 'dark' } }, id: 'foo' });
  assert.equal(response.status, 409);
  assert.equal(response.body.code, 'WorkspaceIdCollision');
  assert.deepEqual([snapshot(x), snapshot(realFoo)], before);
});
