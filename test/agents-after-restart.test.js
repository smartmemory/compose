/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (A08-F2): GET /api/agents/tree after a restart. A saved 'running' is shown as running only
 * when its number and start moment name a living process. Real processes, no provider.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

/** What a page sends: the agent and the attempt it shows. */
const stop = async (server, id, attemptId) => {
  const res = await fetch(server.url + '/api/agent/' + id + '/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attemptId }) });
  return { ...(await res.json()), http: res.status };
};
const until = async (yes, what) => {
  for (const end = Date.now() + 10_000; !yes();) { assert.ok(Date.now() < end, 'no ' + what); await new Promise((r) => setTimeout(r, 20)); }
};

test('an agent that survived a restart can be stopped, whichever session started it', async (t) => {
  const { living, start } = fixture(t);
  const kid = await living();
  const first = await start();
  first.registry.register('worker', { attemptId: 'a1', parentSessionId: 'earlier', agentType: 'claude', pid: kid.pid, pidStartId: identifyProcess(kid.pid).startId });
  first.registry.register('done', { attemptId: 'a2', parentSessionId: 'earlier', pid: kid.pid });
  first.registry.complete('done', { status: 'complete', exitCode: 0 });
  const sent = [];
  const next = await start({ broadcastMessage: (m) => sent.push(m), sessionManager: { currentSession: { id: 'now' } } });
  assert.deepEqual((await next.tree()).map((a) => [a.agentId, a.status]), [['worker', 'running']]);

  assert.equal((await stop(next, 'worker', 'another attempt')).http, 409);
  assert.equal((await stop(next, 'worker', 'a1')).http, 200);
  await until(() => sent.length, 'word that it ended');
  assert.equal(kid.signalCode, 'SIGTERM');
  assert.deepEqual([sent[0].type, sent[0].agentId, sent[0].attemptId, sent[0].status], ['agentComplete', 'worker', 'a1', 'killed']);
  assert.equal(next.registry.get('worker').status, 'killed');
  assert.equal(next.registry.get('worker').terminalReason, 'manual_stop');
  assert.equal((await stop(next, 'worker', 'a1')).note, 'already stopped');
});

test('a survivor that does not listen is ended for good', async (t) => {
  const { dir, start } = fixture(t);
  const ready = join(dir, 'ready');
  const kid = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); require('fs').writeFileSync(process.argv[1], ''); setInterval(() => {}, 1000)", ready], { stdio: 'ignore' });
  t.after(() => kid.kill('SIGKILL'));
  await until(() => existsSync(ready), 'process that ignores the first signal');
  const server = await start({ graceMs: 300 });
  server.registry.register('worker', { attemptId: 'a1', pid: kid.pid, pidStartId: identifyProcess(kid.pid).startId });
  assert.equal((await stop(server, 'worker', 'a1')).http, 200);
  await until(() => server.registry.get('worker').status === 'killed', 'end');
  assert.equal(kid.signalCode, 'SIGKILL');
});

test('no signal without number and start moment together', async (t) => {
  const { living, start } = fixture(t);
  const kid = await living();
  const sent = [];
  const server = await start({ broadcastMessage: (m) => sent.push(m) });
  server.registry.register('number-reused', { attemptId: 'a1', pid: kid.pid, pidStartId: 'Thu Jan 1 00:00:00 1970' });
  server.registry.register('older-record', { attemptId: 'a2', pid: kid.pid });
  const reused = await stop(server, 'number-reused', 'a1');
  assert.deepEqual([reused.http, reused.note], [200, 'already ended']);
  assert.deepEqual(sent.map((m) => m.status), ['ended']);
  const older = await stop(server, 'older-record', 'a2');
  assert.equal(older.http, 409);
  assert.match(older.error, /could belong to another program/);

  const silent = await start({ identify: () => ({ unknown: true }) });
  silent.registry.register('no-answer', { attemptId: 'a3', pid: kid.pid, pidStartId: 'some moment' });
  assert.equal((await stop(silent, 'no-answer', 'a3')).http, 409);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(kid.exitCode ?? kid.signalCode, null, 'the other program still runs');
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
