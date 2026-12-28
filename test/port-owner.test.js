// Compose ends only a process that is proven to be its own; everything else on a port is named and left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  blockedSentence, endProcess, identifyProcess, inspectPort, nextFreePort, portHolders, proveProcess, proveSupervisor,
} from '../server/port-owner.js';
import { readSupervisorRecord, writeSupervisorRecord } from '../server/supervisor-ownership.js';
import { freeTestPort } from './helpers/packaged-copy.js';
import { stranger } from './helpers/port-stranger.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const answer = (over) => () => ({ stdout: '', stderr: '', status: 0, problem: null, ...over });
const busy = async () => true;

test('a free port has no holder; IPv4, IPv6 and two listeners at once are all named', async (t) => {
  const port = await freeTestPort();
  assert.equal(await inspectPort(port), null);
  const six = await stranger(t, port, { host: '::1' });
  assert.deepEqual((await inspectPort(port)).holders.map(({ pid }) => pid), [six.pid]);
  const four = await stranger(t, port);
  const seen = await inspectPort(port);
  assert.deepEqual(seen.holders.map(({ pid }) => pid).sort(), [four.pid, six.pid].sort());
  assert.ok(seen.holders.every(({ name }) => name), JSON.stringify(seen));
  assert.notEqual(await nextFreePort(port - 1, []), port);
});

test('lsof missing, slow, failed or silent: the port counts as used and the words say why', async () => {
  for (const [over, problem, words] of [
    [{ problem: 'missing', status: null }, 'missing', /lsof is missing/],
    [{ problem: 'slow', status: null, stdout: 'p1\n' }, 'slow', /lsof did not answer in time/],
    [{ status: 1, stderr: 'broken' }, 'failed', /lsof failed/],
    [{ status: 1 }, 'hidden', /does not name it/],
  ]) {
    const seen = await inspectPort(4001, { tool: answer(over), inUse: busy });
    assert.deepEqual(seen, { port: 4001, holders: [], problem });
    assert.match(blockedSentence([{ ...seen, env: 'PORT' }], { PORT: 4003 }), words);
    assert.equal(await inspectPort(4001, { tool: answer(over), inUse: async () => false }), null, 'a port that is really free needs no name');
  }
});

test('a real tool that hangs or does not exist is told apart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'port-owner-'));
  try {
    writeFileSync(join(dir, 'lsof'), '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { runTool } from ${JSON.stringify(join(REPO, 'server/port-owner.js'))};
      console.log(runTool('lsof', [], 300).problem, runTool('no-such-tool-here', []).problem);`],
    { encoding: 'utf8', env: { PATH: dir + ':' + process.env.PATH }, timeout: 20000 });
    assert.equal(run.stdout.trim(), 'slow missing', run.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('one sentence names each program, its port and how to choose another one', () => {
  const holders = portHolders(4001, answer({ stdout: 'p54521\nccom.docker.backend\nf9\np77\ncMy\\x20Server\nf3\n' })).holders;
  assert.deepEqual(holders, [{ pid: 54521, name: 'com.docker.backend' }, { pid: 77, name: 'My Server' }]);
  assert.equal(
    blockedSentence([{ port: 4001, holders, env: 'PORT' }, { port: 4002, holders: [{ pid: 9, name: 'ruby' }], env: 'AGENT_PORT' }], { PORT: 4003, AGENT_PORT: 4004 }),
    'Compose did not start: port 4001 is in use by com.docker.backend (process 54521) and My Server (process 77) and port 4002 is in use by ruby (process 9), '
    + 'and Compose left it running; to choose another port, run: PORT=4003 AGENT_PORT=4004 compose start');
});

test('the proof needs the number, the start moment and the file; an unreadable process is never ours', () => {
  const entry = { pid: 5, startId: 'Thu Dec 24 11:16:38 2026', script: '/c/server/index.js' };
  const now = { pid: 5, ppid: 1, startId: entry.startId, command: 'node /c/server/index.js' };
  assert.equal(proveProcess(entry, () => now), 'own');
  assert.equal(proveProcess(entry, () => ({ ...now, startId: 'Thu Dec 24 11:16:39 2026' })), 'other');
  assert.equal(proveProcess(entry, () => ({ ...now, command: 'node /other/server/index.js' })), 'other');
  assert.equal(proveProcess({ ...entry, startId: undefined }, () => now), 'other');
  assert.equal(proveProcess(entry, () => null), 'gone');
  assert.equal(proveProcess(entry, () => ({ unknown: true })), 'unknown');
  assert.ok(identifyProcess(process.pid).startId);
  assert.equal(identifyProcess(process.pid).startId, identifyProcess(process.pid).startId);
  assert.deepEqual(identifyProcess(5, answer({ problem: 'slow', status: null })), { unknown: true });
});

test('a record of an older Compose is ours only when the process runs this very supervisor file', () => {
  const script = '/c/server/supervisor.js';
  const running = (command) => () => ({ pid: 5, ppid: 1, startId: 'x', command });
  assert.equal(proveSupervisor({ pid: 5 }, script, running('/usr/bin/node /c/server/supervisor.js --takeover')), 'own');
  assert.equal(proveSupervisor({ pid: 5 }, script, running('node /other/server/supervisor.js')), 'other');
  assert.equal(proveSupervisor({ pid: 5 }, script, running('vim /c/server/supervisor.js')), 'other');
  assert.equal(proveSupervisor({ pid: 5 }, script, running('/Applications/Docker.app/com.docker.backend')), 'other');
  assert.equal(proveSupervisor({ pid: 5 }, script, running('node server/supervisor.js')), 'unknown');
});

test('ending is polite, then hard, and proven again before each signal', async (t) => {
  const own = await stranger(t, await freeTestPort(), { stubborn: true });
  const entry = { pid: own.pid, startId: identifyProcess(own.pid).startId, script: 'node' };
  const sent = [];
  const kill = (pid, signal) => { sent.push(signal); process.kill(pid, signal); };
  assert.equal(await endProcess(() => proveProcess(entry), own.pid, { politeMs: 600, kill }), true);
  assert.deepEqual(sent, ['SIGTERM', 'SIGKILL']);
  assert.match(own.output(), /asked/, 'it was asked politely first');

  // The number passes to another program between the two signals: the hard one is never sent.
  const states = ['own', 'own', 'own', 'other'];
  const signals = [];
  assert.equal(await endProcess(() => states.shift() ?? 'other', 1, { politeMs: 200, kill: (_, signal) => signals.push(signal) }), true);
  assert.deepEqual(signals, ['SIGTERM']);
  for (const [state, gone] of [['other', true], ['gone', true], ['unknown', false]]) {
    assert.equal(await endProcess(() => state, 1, { kill: () => assert.fail('no signal without proof') }), gone);
  }
});

test('the record keeps the start moment and the children, and drops entries without proof', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'port-owner-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'pid');
  const child = { pid: 7, startId: 's', script: '/c/x.js', targetRoot: '/p' };
  const record = { pid: 5, targetRoot: '/p', startedAt: 'now', startId: 'x' };
  writeSupervisorRecord(file, { ...record, children: [child, { pid: 8 }, null, { ...child, pid: -1 }] });
  assert.deepEqual(readSupervisorRecord(file), { ...record, children: [child] });
});

test('dev:watch names the program on its port and leaves it alone', async (t) => {
  const port = await freeTestPort();
  const other = await stranger(t, port);
  const run = spawnSync('bash', [join(REPO, 'scripts/watch-server.sh')], { encoding: 'utf8', timeout: 60000, env: { ...process.env, PORT: String(port) } });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stderr, new RegExp(`port ${port} is in use by .+ \\(process ${other.pid}\\)`));
  assert.match(run.stderr, /PORT=\d+ npm run dev:watch/);
  assert.equal(other.alive(), true);
});

test('cockpit.sh stop leaves a program alone that has the old number now', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'port-owner-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const other = await stranger(t, await freeTestPort());
  for (const start of [null, 'Thu Dec 24 11:16:38 2020\n']) {
    writeFileSync(join(dir, 'cockpit.pid'), `${other.pid}\n`);
    if (start) writeFileSync(join(dir, 'cockpit.pid.start'), start);
    const run = spawnSync('bash', [join(REPO, 'scripts/cockpit.sh'), 'stop'], {
      encoding: 'utf8', timeout: 60000, env: { ...process.env, COCKPIT_RUN: dir, COCKPIT_ENV_EXEC: '', COCKPIT_PORTS: '1' },
    });
    assert.match(run.stdout, /not running/, run.stderr);
    assert.equal(other.alive(), true);
  }
});
