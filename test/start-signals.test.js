// tree-wide: runs the program in a copy laid out like an install
// Ending the `compose start` process ends what it started, and only that. The real command, in a copy laid out like an install.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { packagedCopy, freeTestPort } from './helpers/packaged-copy.js';
import { stranger } from './helpers/port-stranger.js';
import { identifyProcess, inspectPort } from '../server/port-owner.js';

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(check, what, ms = 60000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (check()) return;
  throw new Error('timed out waiting for ' + what);
}

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  test(`${signal} to the start process alone ends its supervisor and both servers, and nothing else`, { timeout: 180000 }, async (t) => {
    const copy = packagedCopy(t);
    const ports = [await freeTestPort()];
    while (ports.length < 3) { const next = await freeTestPort(); if (!ports.includes(next)) ports.push(next); }
    const other = await stranger(t, ports[2]);
    const record = join(copy.install, '.compose-supervisor.pid');
    const run = copy.start('bin/compose.js', { PORT: String(ports[0]), AGENT_PORT: String(ports[1]) }, ['start']);
    await until(() => /Compose server running on/.test(run.output()) && /Agent server running on/.test(run.output()), `the start\n${run.output()}`);

    const { pid, startId, children } = JSON.parse(readFileSync(record, 'utf8'));
    const started = [{ pid, startId }, ...children];
    assert.equal(started.length, 3);
    const still = () => started.filter((entry) => identifyProcess(entry.pid)?.startId === entry.startId);
    t.after(() => { for (const entry of still()) process.kill(entry.pid, 'SIGKILL'); });
    assert.equal(still().length, 3);

    run.child.kill(signal);
    await until(() => run.child.exitCode !== null || run.child.signalCode, 'the start process to end', 20000);
    await pause(500);
    assert.deepEqual(still().map((entry) => entry.pid), [], 'the start process ended and left these running');
    assert.equal(run.child.exitCode, 0, run.output());
    assert.deepEqual([await inspectPort(ports[0]), await inspectPort(ports[1])], [null, null]);
    assert.equal(existsSync(record), false);
    assert.equal(run.output().split(`[supervisor] ${signal} received`).length, 2, run.output());
    assert.match(run.output(), /\[compose\] SIG\w+ received, shutting down gracefully/, 'the server closes its files in order');
    assert.equal(other.alive(), true);
  });
}
