/**
 * A stop says "aborted" only when the program of the build is gone (COMP-ROOM-ACCEPTANCE A15-R1), and only a program whose
 * number AND start moment match the record is signalled (review r4, L5). Real processes, no mocks.
 */
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { abortBuild } from '../lib/build.js';
import { noteStopRequest, stopSentence } from '../lib/build-stop.js';
import { attachBuildRoutes } from '../server/build-routes.js';

const DRIVER = fileURLToPath(new URL('./fixtures/stop-driver.mjs', import.meta.url));
const lives = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function project(t, mode, waitMs, routes = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'build-stop-')));
  const dataDir = join(root, '.compose', 'data');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(root, '.compose', 'compose.json'), '{"capabilities":{"stratum":false}}');
  const child = spawn(process.execPath, [DRIVER, dataDir, 'STOP-1', mode], { stdio: ['ignore', 'pipe', 'inherit'] });
  const saved = process.env.COMPOSE_ABORT_DRIVER_WAIT_MS;
  process.env.COMPOSE_ABORT_DRIVER_WAIT_MS = String(waitMs);
  const app = express();
  attachBuildRoutes(app, { getDataDir: () => dataDir, getTargetRoot: () => root, ...routes });
  const server = http.createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await once(child, 'exit'); }
    if (saved === undefined) delete process.env.COMPOSE_ABORT_DRIVER_WAIT_MS; else process.env.COMPOSE_ABORT_DRIVER_WAIT_MS = saved;
    await new Promise((done) => server.close(done));
    rmSync(root, { recursive: true, force: true });
  });
  await once(child.stdout, 'data');
  const file = join(dataDir, 'active-build.json');
  return {
    child, root, dataDir,
    record: () => JSON.parse(readFileSync(file, 'utf8')),
    put: (patch) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...patch })),
    shown: async () => (await (await fetch(`http://127.0.0.1:${server.address().port}/api/build/state`)).json()).state,
    stop: () => abortBuild(dataDir, 'STOP-1', root),
  };
}
const until = async (check, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { if (await check()) return true; await new Promise((r) => setTimeout(r, 25)); }
  return false;
};

test('a program that writes its end and lives on 6 seconds: "stopping" until it is gone, then "aborted"', async (t) => {
  const p = await project(t, 'slow', 15000);
  const answer = p.stop();
  assert.ok(await until(() => p.record().status === 'aborted'), 'the program writes its end');
  assert.ok(lives(p.child.pid));
  assert.equal((await p.shown()).status, 'stopping');
  const result = await answer;
  assert.equal(lives(p.child.pid), false, 'the answer comes after the end of the program');
  assert.deepEqual([result.ok, result.driverExited, result.terminalWriter], [true, true, 'driver']);
  assert.equal((await p.shown()).status, 'aborted');
});

test('a program that ignores the signal: still running, no false end, and a way forward', async (t) => {
  const p = await project(t, 'ignore', 700);
  const result = await p.stop();
  assert.deepEqual([result.ok, result.reason, result.driverSignalled, result.driverExited], [false, 'driver_still_running', true, false]);
  assert.equal(p.record().status, 'running');
  assert.equal((await p.shown()).status, 'stopping');
  p.child.kill('SIGKILL');
  await once(p.child, 'exit');
  assert.equal((await p.shown()).status, 'aborted', 'the true end follows by itself');
  assert.ok(await until(() => p.record().status === 'aborted'), 'the record on disk says the same as the screen (C3-N1)');
  assert.ok(Number.isFinite(Date.parse(p.record().completedAt)));
  assert.equal(p.record().pid, p.child.pid, 'the record still names the program that ran it');
  assert.equal(existsSync(join(p.dataDir, 'build-stop.json')), false, 'the note that a stop was asked for is gone');
});

test('a program that dies without a last word: the stop writes the end for it', async (t) => {
  const p = await project(t, 'silent', 5000);
  const result = await p.stop();
  assert.deepEqual([result.ok, result.driverExited, result.terminalWriter], [true, true, 'abort']);
  assert.equal(p.record().status, 'aborted');
});

test('a program that wrote its end and never leaves can be asked again', async (t) => {
  const p = await project(t, 'hung-after-end', 700);
  assert.equal((await p.stop()).reason, 'driver_still_running');
  assert.equal(p.record().status, 'aborted');
  assert.equal((await p.shown()).status, 'stopping');
  const again = await p.stop();
  assert.deepEqual([again.ok, again.driverExited], [true, true]);
  assert.equal((await p.shown()).status, 'aborted');
});

test('a record without a start moment: not signalled, not called stopped while the program lives, closed once it is gone (B-2)', async (t) => {
  const p = await project(t, 'silent', 700);
  p.put({ pidStartId: undefined });
  const result = await p.stop();
  assert.equal(lives(p.child.pid), true);
  assert.deepEqual([result.ok, result.driverSignalled, result.driverExited, result.reason], [false, false, false, 'driver_unproven']);
  assert.equal(p.record().status, 'running');
  assert.equal((await p.shown()).status, 'stopping');
  assert.match(stopSentence(result), /close the terminal window .* or quit Compose/i);
  p.child.kill('SIGKILL');
  await once(p.child, 'exit');
  assert.equal((await p.shown()).status, 'aborted');
  assert.ok(await until(() => p.record().status === 'aborted'), 'closed by itself');
});

// Linux tells no date for the start of a program: there such a record stays unproven until the program is gone (the test above).
test('no start moment, but the program with that number began after the record was written: another program, the build is closed', { skip: process.platform === 'linux' }, async (t) => {
  const p = await project(t, 'silent', 700);
  p.put({ pidStartId: undefined, pidSeenAt: '2001-01-01T00:00:00.000Z' });
  const result = await p.stop();
  assert.equal(lives(p.child.pid), true);
  assert.deepEqual([result.ok, result.driverSignalled], [true, false]);
  assert.equal(p.record().status, 'aborted');
});

test('the program is gone and nobody asked for a stop: shown as interrupted, and the record stays for a new start', async (t) => {
  const p = await project(t, 'silent', 700);
  assert.equal((await p.shown()).status, 'running');
  p.child.kill('SIGKILL');
  await once(p.child, 'exit');
  assert.equal((await p.shown()).status, 'interrupted');
  assert.equal(p.record().status, 'running');
});

const HOUR_AGO = new Date(Date.now() - 3600_000).toISOString();

test('a stop that is not finished is shown as "stopping" however old it is, and Stop answers (G8)', async (t) => {
  const p = await project(t, 'ignore', 300);
  p.put({ status: 'aborted', completedAt: HOUR_AGO, startedAt: HOUR_AGO });
  assert.equal((await p.shown())?.status, 'stopping');
  assert.equal((await p.stop()).reason, 'driver_still_running');
  p.child.kill('SIGKILL');
  await once(p.child, 'exit');
  assert.equal(await p.shown(), null, 'proven ended and older than the time it is shown: history');
});

test('agents that may still work keep the stop open after 15 minutes too (G8)', async (t) => {
  const p = await project(t, 'silent', 300);
  p.child.kill('SIGKILL');
  await once(p.child, 'exit');
  p.put({ status: 'aborted', completedAt: HOUR_AGO });
  noteStopRequest(p.dataDir, p.record(), { agentsLeft: true });
  const shown = await p.shown();
  assert.deepEqual([shown?.status, shown?.agentsLeft], ['stopping', true]);
});

test('Ctrl-C at a question: "stopping" turns to "aborted" by itself once the engine saw the end, never before (C9-G08)', async (t) => {
  const p = await project(t, 'silent', 300);
  p.put({ status: 'aborted', completedAt: new Date().toISOString() });
  noteStopRequest(p.dataDir, p.record(), { agentsLeft: true });
  for (let i = 0; i < 5; i++) assert.equal((await p.shown()).status, 'stopping', 'its program still lives');
  await new Promise((done) => setTimeout(done, 300));
  assert.equal((await p.shown()).status, 'stopping', 'nobody was asked while the program lives');
  p.child.kill('SIGKILL');
  await once(p.child, 'exit');
  assert.equal((await p.shown()).status, 'stopping', 'this read asks, it does not guess');
  assert.equal(await until(async () => (await p.shown()).status === 'aborted'), true, 'no "Stop again" was needed');
});

test('as long as the engine does not confirm the end the build goes on saying "stopping"', async (t) => {
  let asked = 0;
  const p = await project(t, 'silent', 300, { abortBuild: async () => { asked++; return { ok: false, reason: 'agents_left' }; } });
  p.child.kill('SIGKILL');
  await once(p.child, 'exit');
  p.put({ status: 'aborted', completedAt: new Date().toISOString() });
  noteStopRequest(p.dataDir, p.record(), { agentsLeft: true });
  for (let i = 0; i < 5; i++) { assert.equal((await p.shown()).status, 'stopping'); await new Promise((done) => setTimeout(done, 20)); }
  assert.equal(asked, 1, 'asked again later, not at every look');
  assert.equal(await until(() => p.shown().then(() => asked > 1), 6000), true, 'and it is asked again');
});

test('an aborted record whose living program cannot be proven: "stopping", Stop says what is left, and it ends with the program (G8)', async (t) => {
  const p = await project(t, 'silent', 300);
  for (const completedAt of [new Date().toISOString(), HOUR_AGO]) {
    p.put({ status: 'aborted', completedAt, pidStartId: undefined });
    assert.equal((await p.shown())?.status, 'stopping');
    const result = await p.stop();
    assert.deepEqual([result.ok, result.reason, result.driverSignalled], [false, 'driver_unproven', false]);
  }
  p.put({ completedAt: new Date().toISOString() });
  p.child.kill('SIGKILL');
  await once(p.child, 'exit');
  assert.equal((await p.shown()).status, 'aborted');
  assert.equal((await p.stop()).reason, 'already_aborted');
});

test('the number belongs to another program by now: it is left alone and the build is closed', async (t) => {
  const p = await project(t, 'silent', 700);
  p.put({ pidStartId: 'Mon Jan 1 00:00:00 2001' });
  const result = await p.stop();
  assert.equal(lives(p.child.pid), true);
  assert.deepEqual([result.ok, result.driverSignalled, result.driverMode], [true, false, 'none']);
});
