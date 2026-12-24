/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (A08-F2): GET /api/agents/tree after a restart. A saved 'running' is shown as running only
 * when its number and start moment name a living process. Real processes, no provider.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';

import { AgentRegistry } from '../server/agent-registry.js';
import { attachAgentSpawnRoutes } from '../server/agent-spawn.js';
import { identifyProcess } from '../server/port-owner.js';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'agents-restart-'));
  const kids = [];
  t.after(() => { for (const kid of kids) kid.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }); });
  const living = async () => {
    const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    kids.push(kid);
    await once(kid, 'spawn');
    return kid;
  };
  /** A server on this directory: what a restart gives, since each one starts with no process of its own. */
  const start = async (deps = {}) => {
    const registry = new AgentRegistry(dir);
    const app = express();
    app.use(express.json());
    attachAgentSpawnRoutes(app, { projectRoot: dir, registry, broadcastMessage: () => {}, requireSensitiveToken: (_req, _res, next) => next(), ...deps });
    const server = http.createServer(app).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { registry.close(); server.closeAllConnections(); server.close(); });
    const url = `http://127.0.0.1:${server.address().port}`;
    return { registry, url, tree: async () => (await (await fetch(`${url}/api/agents/tree`)).json()).agents };
  };
  const statuses = async (server) => Object.fromEntries((await server.tree()).map((a) => [a.agentId, a.status]));
  return { dir, living, start, statuses, saved: () => readFileSync(join(dir, 'agents.json'), 'utf8') };
}

test('after a restart only a living process with the same start moment is running', async (t) => {
  const { living, start, statuses, saved } = fixture(t);
  const [alive, ended] = [await living(), await living()];
  const first = await start();
  first.registry.register('alive', { pid: alive.pid, pidStartId: identifyProcess(alive.pid).startId });
  first.registry.register('ended', { pid: ended.pid, pidStartId: identifyProcess(ended.pid).startId });
  first.registry.register('number-reused', { pid: alive.pid, pidStartId: 'Thu Jan 1 00:00:00 1970' });
  first.registry.register('older-record', { pid: alive.pid });
  first.registry.register('finished', { pid: ended.pid });
  first.registry.complete('finished', { status: 'complete', exitCode: 0 });
  ended.kill('SIGKILL');
  await once(ended, 'exit');

  const before = saved();
  const second = await start();
  assert.deepEqual(await statuses(second), { alive: 'running', ended: 'ended', 'number-reused': 'ended', 'older-record': 'unknown', finished: 'complete' });
  assert.equal((await second.tree()).some((a) => 'pidStartId' in a), false, 'the start moment stays inside the server');
  assert.equal(saved(), before, 'reading the list writes nothing');
});

test('a system that does not answer gives unknown, never ended or running', async (t) => {
  const { living, start, statuses } = fixture(t);
  const kid = await living();
  const server = await start({ identify: () => ({ unknown: true }) });
  server.registry.register('worker', { pid: kid.pid, pidStartId: 'some moment' });
  assert.deepEqual(await statuses(server), { worker: 'unknown' });
});

test('a spawned agent is running in its own server, saved with its start moment, and ended for the next one', async (t) => {
  const { dir, start, statuses, saved } = fixture(t);
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${oldPath}`;
  t.after(() => { process.env.PATH = oldPath; });

  const first = await start();
  const res = await fetch(`${first.url}/api/agent/spawn`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'worker', prompt: 'fixture' }) });
  assert.equal(res.status, 201);
  const { pid } = await res.json();
  t.after(() => { try { process.kill(pid, 'SIGKILL'); } catch { /* ended by the test */ } });
  assert.deepEqual(await statuses(first), { worker: 'running' });
  const record = JSON.parse(saved())[0];
  assert.equal(record.pidStartId, identifyProcess(pid).startId);

  // The old server is killed before it can write the end: its record stays as it was saved.
  const kept = saved();
  process.kill(pid, 'SIGKILL');
  for (const end = Date.now() + 10_000; identifyProcess(pid) !== null && Date.now() < end;) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 200));
  writeFileSync(join(dir, 'agents.json'), kept);
  assert.deepEqual(await statuses(await start()), { worker: 'ended' });
});
