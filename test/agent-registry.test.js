/**
 * Unit tests for server/agent-registry.js
 */
import { test, describe, before, after } from 'node:test';
import http from 'node:http';
import { once } from 'node:events';
import { spawn, execFileSync } from 'node:child_process';
import express from 'express';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync, openSync, closeSync, chmodSync, writeFileSync, mkdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { AgentRegistry } from '../server/agent-registry.js';
import { attachAgentSpawnRoutes } from '../server/agent-spawn.js';
import { pollUntil } from './helpers/poll-until.js';

/** A registry in its own directory. `lock()` makes every save there fail, `unlock()` lets them succeed again. */
function lockable(t, options) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-registry-fail-'));
  const file = join(dir, 'agents.json');
  const own = new AgentRegistry(dir, options);
  const unlock = () => chmodSync(dir, 0o755);
  t.after(() => { unlock(); own.close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, file, own, unlock, lock: () => chmodSync(dir, 0o555), saved: () => JSON.parse(readFileSync(file, 'utf8')) };
}
const SAVE_FAILED = { code: 'AgentRegistrySaveFailed' };

describe('AgentRegistry', () => {
  let tmpDir;
  let registry;

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'agent-registry-'));
    registry = new AgentRegistry(tmpDir);
  });

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  test('a save replaces agents.json instead of truncating it under a reader', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-registry-atomic-'));
    const own = new AgentRegistry(dir);
    own.register('first', { prompt: 'one' });
    const reader = openSync(join(dir, 'agents.json'), 'r');
    try {
      own.register('second', { prompt: 'two' });
      // The open handle still sees the complete earlier file, so no reader can catch a half-written one.
      assert.deepEqual(JSON.parse(readFileSync(reader, 'utf8')).map(a => a.agentId), ['first']);
      assert.deepEqual(JSON.parse(readFileSync(join(dir, 'agents.json'), 'utf8')).map(a => a.agentId), ['first', 'second']);
      assert.deepEqual(readdirSync(dir), ['agents.json']);
    } finally {
      closeSync(reader);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a failed save throws, leaves the old file, and a retry persists the change', t => {
    const { file, own, lock, unlock, saved } = lockable(t, { retryMs: 60_000 });
    own.register('worker', { prompt: 'one' });
    const old = readFileSync(file, 'utf8');
    lock();
    assert.throws(() => own.complete('worker', { status: 'complete', exitCode: 0 }), SAVE_FAILED);
    assert.throws(() => own.updateStatus('worker', 'killed', 'manual_stop'), SAVE_FAILED);
    assert.throws(() => own.register('late', {}), SAVE_FAILED);
    assert.throws(() => own.prune(0), SAVE_FAILED);
    assert.equal(own.saveError.code, SAVE_FAILED.code);
    assert.equal(readFileSync(file, 'utf8'), old);
    unlock();
    own.flush();
    assert.equal(own.saveError, null);
    assert.deepEqual(saved(), []);
  });

  test('a failed completion is saved by the automatic retry, or by close', async t => {
    for (const [retryMs, finish] of [[5, own => pollUntil(() => !own.saveError, 'the automatic retry')], [60_000, own => own.close()]]) {
      const { own, lock, unlock, saved } = lockable(t, { retryMs });
      own.register('worker', {});
      lock();
      assert.throws(() => own.complete('worker', { status: 'complete', exitCode: 0 }), SAVE_FAILED);
      assert.equal(saved()[0].status, 'running');
      unlock();
      await finish(own);
      assert.equal(saved()[0].status, 'complete');
    }
  });

  test('a file that could not be loaded is not replaced by the next save', t => {
    const { dir, file, own } = lockable(t);
    own.register('earlier', {});
    const old = readFileSync(file, 'utf8');
    chmodSync(file, 0o000);
    const next = new AgentRegistry(dir, { retryMs: 60_000 });
    t.after(() => next.close());
    assert.throws(() => next.register('later', {}), SAVE_FAILED);
    chmodSync(file, 0o644);
    assert.equal(readFileSync(file, 'utf8'), old);
    next.flush();
    assert.deepEqual(new AgentRegistry(dir).getAll().map(a => a.agentId), ['earlier', 'later']);
  });

  test('two registries on one directory keep both writers\' agents', t => {
    const { dir, own, saved } = lockable(t);
    const other = new AgentRegistry(dir);
    t.after(() => other.close());
    const ids = () => saved().map(a => a.agentId).sort();
    own.register('mine', { prompt: 'a' });
    other.register('theirs', { prompt: 'b' });
    assert.deepEqual(ids(), ['mine', 'theirs']);
    assert.deepEqual(other.getAll().map(a => a.agentId), ['mine', 'theirs'], 'a save also shows the other writer\'s agents');

    // `own` still holds the list from before 'theirs': completing its agent must change that agent and nothing else.
    other.updateStatus('mine', 'killed', 'manual_stop');
    own.complete('mine', { status: 'failed', exitCode: 1 });
    assert.deepEqual(ids(), ['mine', 'theirs']);
    const mine = saved().find(a => a.agentId === 'mine');
    assert.deepEqual([mine.status, mine.exitCode, mine.terminalReason], ['failed', 1, 'manual_stop'], 'fields set by the other writer stay');

    // An agent registered by the other writer can be completed here, and pruning counts everybody's agents.
    other.register('late', {});
    assert.equal(own.complete('late', { status: 'complete', exitCode: 0 }).status, 'complete');
    assert.equal(saved().find(a => a.agentId === 'late').status, 'complete');
    other.prune(0);
    own.register('after-prune', {});
    assert.deepEqual(ids(), ['after-prune'], 'pruned agents do not come back from a stale list');
  });

  test('changes that could not be saved are merged into what another writer saved meanwhile', t => {
    const { dir, own, lock, unlock, saved } = lockable(t, { retryMs: 60_000 });
    const other = new AgentRegistry(dir, { retryMs: 60_000 });
    t.after(() => other.close());
    own.register('worker', {});
    lock();
    assert.throws(() => own.complete('worker', { status: 'complete', exitCode: 0 }), SAVE_FAILED);
    assert.throws(() => own.register('unsaved', {}), SAVE_FAILED);
    unlock();
    other.register('theirs', {});
    own.reload();
    assert.equal(own.get('worker').status, 'complete', 'a reload keeps the unsaved completion');
    assert.deepEqual(own.getAll().map(a => a.agentId).sort(), ['theirs', 'unsaved', 'worker']);
    own.flush();
    assert.deepEqual(saved().map(a => [a.agentId, a.status]).sort(), [['theirs', 'running'], ['unsaved', 'running'], ['worker', 'complete']]);
  });

  test('processes saving at the same time lose no agent', { timeout: 60_000 }, async t => {
    const { dir, saved } = lockable(t);
    const script = `
      import { AgentRegistry } from ${JSON.stringify(new URL('../server/agent-registry.js', import.meta.url).href)};
      const [dir, name] = process.argv.slice(1);
      const registry = new AgentRegistry(dir);
      for (let i = 0; i < 25; i++) { registry.register(name + i, {}); registry.complete(name + i, { status: 'complete', exitCode: 0 }); }`;
    const writers = ['a', 'b', 'c'].map(name => spawn(process.execPath, ['--input-type=module', '-e', script, dir, name], { stdio: ['ignore', 'ignore', 'inherit'] }));
    const codes = await Promise.all(writers.map(async child => (await once(child, 'exit'))[0]));
    assert.deepEqual(codes, [0, 0, 0]);
    assert.equal(saved().length, 75);
    assert.ok(saved().every(a => a.status === 'complete'));
    assert.deepEqual(readdirSync(dir), ['agents.json'], 'no lock or temporary file is left');
  });

  test('a save waits for a writer that holds the lock, then reports failure and retries', async t => {
    const { dir, own, saved } = lockable(t, { retryMs: 5 });
    own.register('first', {});
    mkdirSync(join(dir, 'agents.json.lock/another-writer'), { recursive: true });
    assert.throws(() => own.register('second', {}), { ...SAVE_FAILED, message: /timed out/ });
    assert.deepEqual(saved().map(a => a.agentId), ['first']);
    rmSync(join(dir, 'agents.json.lock'), { recursive: true });
    await pollUntil(() => !own.saveError, 'the automatic retry');
    assert.deepEqual(saved().map(a => a.agentId), ['first', 'second']);
  });

  test('a list that cannot be used is never saved over: it stays in place and the change waits for its repair', t => {
    const good = { agentId: 'kept', status: 'running' };
    const unusable = [[good, {}], [good, { status: 'running' }], [good, { ...good, status: 'failed' }], [good, null], { agents: [good] }].map(list => JSON.stringify(list));
    for (const bytes of [...unusable, '[{"agentId":']) {
      const { dir, file, saved } = lockable(t);
      writeFileSync(file, bytes);
      const next = new AgentRegistry(dir, { retryMs: 60_000 });
      t.after(() => next.close());
      assert.deepEqual(next.getAll(), []);
      assert.throws(() => next.register('fresh', {}), { ...SAVE_FAILED, message: /agents\.json is corrupt/ });
      assert.throws(() => next.flush(), SAVE_FAILED);
      assert.equal(readFileSync(file, 'utf8'), bytes, 'the original stays as it was');
      assert.deepEqual(readdirSync(dir), ['agents.json'], 'and where it was, with nothing beside it');
      assert.equal(next.get('fresh').status, 'running', 'the change is still pending');

      writeFileSync(file, JSON.stringify([good]));
      next.flush();
      assert.equal(next.saveError, null);
      assert.deepEqual(saved().map(a => a.agentId), ['kept', 'fresh']);
    }
  });

  // The other writer stops inside its save, as under a debugger or on a suspended machine, until its lock is old enough to
  // be taken over. It is alive, so it goes on afterwards with what it read before.
  for (const [moment, fn, hit] of [
    ['before it writes the new list', 'writeFileSync', "String(args[1]).includes('alpha')"],
    ['before it puts the new list in place', 'renameSync', "args[1] === join(dir, 'agents.json')"],
  ]) {
    test(`a writer paused ${moment} does not undo what was saved after its lock was taken over`, { timeout: 60_000 }, async t => {
      const { dir, own, saved } = lockable(t, { retryMs: 60_000 });
      own.register('earlier', {});
      const script = `
        import fs from 'node:fs';
        import { join } from 'node:path';
        import { syncBuiltinESMExports } from 'node:module';
        const [dir] = process.argv.slice(1);
        const real = fs.${fn};
        fs.${fn} = (...args) => {
          if (${hit}) {
            fs.${fn} = real; syncBuiltinESMExports();
            process.kill(process.pid, 'SIGSTOP');
          }
          return real(...args);
        };
        syncBuiltinESMExports();
        const { AgentRegistry } = await import(${JSON.stringify(new URL('../server/agent-registry.js', import.meta.url).href)});
        const registry = new AgentRegistry(dir);
        registry.register('alpha', {});
        console.log(JSON.stringify(registry.getAll().map(a => a.agentId)));`;
      const child = spawn(process.execPath, ['--input-type=module', '-e', script, dir], { stdio: ['ignore', 'pipe', 'inherit'] });
      t.after(() => child.kill('SIGKILL'));
      let out = '';
      child.stdout.on('data', chunk => { out += chunk; });
      const exited = once(child, 'exit');
      await pollUntil(() => execFileSync('ps', ['-o', 'state=', '-p', String(child.pid)], { encoding: 'utf8' }).trim().startsWith('T'), 'the other writer to stop');

      const before = new Date(Date.now() - 21_000);
      utimesSync(join(dir, 'agents.json.lock'), before, before);
      own.register('beta', {});
      assert.deepEqual(saved().map(a => a.agentId), ['earlier', 'beta']);

      child.kill('SIGCONT');
      assert.deepEqual(await exited, [0, null]);
      assert.deepEqual(saved().map(a => a.agentId).sort(), ['alpha', 'beta', 'earlier']);
      assert.deepEqual(JSON.parse(out).sort(), ['alpha', 'beta', 'earlier'], 'the paused writer sees both as well');
      assert.deepEqual(readdirSync(dir), ['agents.json'], 'no lock or temporary file is left');
    });
  }

  test('the spawn route reports a failed save and still follows the process to its end', async t => {
    const { dir, own, lock, unlock, saved } = lockable(t, { retryMs: 5 });
    writeFileSync(join(dir, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const oldPath = process.env.PATH;
    process.env.PATH = `${dir}:${oldPath}`;
    t.after(() => { process.env.PATH = oldPath; });
    const messages = [];
    const app = express();
    app.use(express.json());
    attachAgentSpawnRoutes(app, { projectRoot: dir, registry: own, broadcastMessage: m => messages.push(m), requireSensitiveToken: (_req, _res, next) => next() });
    const server = http.createServer(app).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    const url = `http://127.0.0.1:${server.address().port}/api/agent`;

    lock();
    const response = await fetch(`${url}/spawn`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'worker', prompt: 'fixture' }) });
    assert.equal(response.status, 201);
    assert.match((await response.json()).persistError, /agents\.json was not saved/);
    await pollUntil(() => messages.some(m => m.type === 'agentComplete'), 'agent completion');
    assert.match(messages.find(m => m.type === 'agentComplete').persistError, /agents\.json was not saved/);
    assert.match((await (await fetch(`${url}/worker`)).json()).persistError, /agents\.json was not saved/);
    unlock();
    await pollUntil(() => !own.saveError, 'the automatic retry');
    assert.deepEqual(saved().map(a => [a.agentId, a.status]), [['worker', 'complete']]);
    assert.equal((await (await fetch(`${url}/worker`)).json()).persistError, undefined);
  });

  test('register creates a running agent record', () => {
    const record = registry.register('agent-1', {
      parentSessionId: 'session-abc',
      agentType: 'compose-explorer',
      prompt: 'Find features similar to auth',
      pid: 12345,
    });
    assert.equal(record.agentId, 'agent-1');
    assert.equal(record.parentSessionId, 'session-abc');
    assert.equal(record.agentType, 'compose-explorer');
    assert.equal(record.status, 'running');
    assert.equal(record.pid, 12345);
    assert.ok(record.startedAt);
    assert.equal(record.completedAt, null);
  });

  test('get retrieves registered agent', () => {
    const record = registry.get('agent-1');
    assert.ok(record);
    assert.equal(record.agentType, 'compose-explorer');
  });

  test('get returns null for unknown agent', () => {
    assert.equal(registry.get('nonexistent'), null);
  });

  test('complete updates status and completedAt', () => {
    const record = registry.complete('agent-1', { status: 'complete', exitCode: 0 });
    assert.equal(record.status, 'complete');
    assert.equal(record.exitCode, 0);
    assert.ok(record.completedAt);
  });

  test('complete returns null for unknown agent', () => {
    assert.equal(registry.complete('nonexistent', { status: 'failed' }), null);
  });

  test('getChildren returns agents for a parent session', () => {
    registry.register('agent-2', { parentSessionId: 'session-abc', agentType: 'compose-architect' });
    registry.register('agent-3', { parentSessionId: 'session-xyz', agentType: 'claude' });

    const children = registry.getChildren('session-abc');
    assert.equal(children.length, 2); // agent-1 + agent-2
    assert.ok(children.every(c => c.parentSessionId === 'session-abc'));
  });

  test('getAll returns all agents', () => {
    const all = registry.getAll();
    assert.equal(all.length, 3); // agent-1, agent-2, agent-3
  });

  test('persists to disk and survives reload', () => {
    const registry2 = new AgentRegistry(tmpDir);
    const record = registry2.get('agent-1');
    assert.ok(record);
    assert.equal(record.agentType, 'compose-explorer');
    assert.equal(record.status, 'complete');
  });

  test('prune keeps only N most recent', () => {
    // Register 5 more agents
    for (let i = 10; i < 15; i++) {
      registry.register(`agent-${i}`, { parentSessionId: 'session-abc', agentType: 'claude' });
    }
    const beforeCount = registry.getAll().length;
    registry.prune(3);
    const afterCount = registry.getAll().length;
    assert.equal(afterCount, 3);
    assert.ok(afterCount < beforeCount);
  });

  test('prompt is truncated to 200 chars', () => {
    const longPrompt = 'x'.repeat(500);
    const record = registry.register('agent-long', { prompt: longPrompt });
    assert.equal(record.prompt.length, 200);
  });

  test('defaults for missing fields', () => {
    const record = registry.register('agent-defaults', {});
    assert.equal(record.parentSessionId, null);
    assert.equal(record.agentType, 'unknown');
    assert.equal(record.pid, null);
    assert.equal(record.prompt, '');
  });

  test('register refuses an id that is not a non-empty string, before memory or disk change', t => {
    const { own, file, saved } = lockable(t);
    own.register('good', { prompt: 'a' });
    for (const bad of [7, '', {}, [], true]) {
      assert.throws(() => own.register(bad, { prompt: 'b' }), { code: 'InvalidAgentId' });
    }
    assert.deepEqual(own.getAll().map(a => a.agentId), ['good']);
    assert.deepEqual(saved().map(a => a.agentId), ['good']);
    own.register('later', { prompt: 'c' });
    assert.deepEqual(new AgentRegistry(join(file, '..')).getAll().map(a => a.agentId), ['good', 'later']);
  });

  test('the spawn route answers 400 for a numeric, empty or object id: no process, agents.json unchanged', async t => {
    const { dir, own, saved } = lockable(t);
    own.register('good', { prompt: 'a' });
    const marker = join(dir, 'started');
    writeFileSync(join(dir, 'claude'), `#!/bin/sh\ntouch "$PWD/started"\nexit 0\n`, { mode: 0o755 });
    const oldPath = process.env.PATH;
    process.env.PATH = `${dir}:${oldPath}`;
    t.after(() => { process.env.PATH = oldPath; });
    const app = express();
    app.use(express.json());
    attachAgentSpawnRoutes(app, { projectRoot: dir, registry: own, broadcastMessage: () => {}, requireSensitiveToken: (_req, _res, next) => next() });
    const server = http.createServer(app).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    const url = `http://127.0.0.1:${server.address().port}/api/agent/spawn`;
    const before = readFileSync(join(dir, 'agents.json'), 'utf8');
    for (const id of [7, '', {}]) {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, prompt: 'fixture' }) });
      assert.equal(response.status, 400, JSON.stringify(id));
    }
    await new Promise(r => setTimeout(r, 100));
    assert.equal(existsSync(marker), false, 'no process was started');
    assert.equal(readFileSync(join(dir, 'agents.json'), 'utf8'), before);
    const ok = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'worker', prompt: 'fixture' }) });
    assert.equal(ok.status, 201);
    assert.equal((await ok.json()).persistError, undefined);
    assert.ok(saved().some(a => a.agentId === 'worker'));
    // The 201 acknowledges registration. Wait for the child's close handler
    // to persist completion before the cleanup hook removes its working tree.
    await pollUntil(() => saved().some(a => a.agentId === 'worker' && a.status === 'complete'),
      'worker completion saved before registry teardown');
    assert.ok(existsSync(marker), 'the valid request ran the fixture');
  });
});

test('a failed process has one attempt across registration, dispatch, error, result and polling', async t => {
  const { dir, own, saved } = lockable(t);
  const events = [];
  const app = express();
  app.use(express.json());
  // Invalid cwd guarantees a real process-start failure without invoking a provider.
  attachAgentSpawnRoutes(app, { projectRoot: join(dir, 'absent'), registry: own,
    sessionManager: { currentSession: { id: 'test_attempt_parent' } },
    broadcastMessage: m => events.push(m), requireSensitiveToken: (_req, _res, next) => next() });
  const server = http.createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = 'http://127.0.0.1:' + server.address().port + '/api/agent';
  const res = await fetch(url + '/spawn', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'test_attempt', prompt: 'inspect' }) });
  const { attemptId } = await res.json();
  assert.ok(attemptId);
  await pollUntil(() => events.some(e => e.direction === 'result'), 'failed attempt result');
  assert.deepEqual(events.map(e => e.direction ?? e.type), ['agentSpawned', 'dispatch', 'agentError', 'agentComplete', 'result']);
  assert.ok(events.every(e => e.attemptId === attemptId));
  assert.equal(events[2].parentSessionId, 'test_attempt_parent');
  assert.equal(events[2].agentId, 'test_attempt');
  assert.equal(saved()[0].attemptId, attemptId);
  const poll = await (await fetch(url + '/test_attempt')).json();
  assert.equal(poll.attemptId, attemptId);
  assert.equal(poll.status, 'failed');
  const stale = await fetch(url + '/test_attempt/stop', { method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({attemptId:'old'}) });
  assert.equal(stale.status,409);
});
