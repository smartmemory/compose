/** Run explicitly in a private Mac checkout. The supervisor stores one PID record per source tree. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync, unlinkSync, utimesSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { makeSandbox, pickPort, REPO } from '../../scripts/flows/flow-env.mjs';

const execute = promisify(execFile);
test('the Dock starts one terminal-independent service, reuses it, and stops only its own project', {
  skip: process.platform !== 'darwin', timeout: 150000,
}, async () => {
  assert.equal(existsSync(join(REPO, '.compose-supervisor.pid')), false, 'use an isolated copy with no live supervisor');
  const used = new Set();
  const ports = [];
  for (let i = 0; i < 3; i++) {
    const port = await pickPort(used);
    used.add(port);
    ports.push(port);
  }
  const sb = makeSandbox('test-mac-compose');
  const run = join(sb.home, '.compose', 'run');
  const folder = join(sb.work, 'Compose Test.app', 'Contents', 'Resources');
  const entry = join(folder, 'compose-service');
  const marker = join(run, 'updating');
  const pidFile = join(run, 'desktop.pid');
  const cockpitPid = join(run, 'cockpit.pid');
  const mode = f => statSync(f).mode & 0o777;
  const settings = join(folder, 'settings.json');
  const config = { checkout: REPO, project: sb.ws, ports, node: process.execPath,
    path: [dirname(process.execPath), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':') };
  const service = async (...args) => (await execute(entry, args, {
    cwd: sb.work, env: { HOME: sb.home, PATH: '/usr/bin:/bin', TMPDIR: sb.work }, timeout: 100000,
  })).stdout;
  const save = (data = config) => writeFileSync(settings, JSON.stringify(data));
  let stopped = false;
  try {
    mkdirSync(folder, { recursive: true });
    mkdirSync(run, { recursive: true });
    copyFileSync(join(REPO, 'scripts/macos/compose-service'), entry);
    chmodSync(entry, 0o700);
    save();
    assert.match(await service('status'), /^Stopped /);
    writeFileSync(marker, '');
    await assert.rejects(service('start'), /updating/);
    assert.equal(existsSync(pidFile), false);
    const expired = new Date(Date.now() - 16 * 60_000);
    utimesSync(marker, expired, expired);
    const outcomes = await Promise.all([service('start'), service('start')]);
    assert.equal(outcomes.filter(t => t.startsWith('Started ')).length, 1);
    assert.equal(outcomes.filter(t => t.startsWith('Already running ')).length, 1);
    // Only the launcher's files are private. Project files get the caller's
    // normal permissions, just as they do with compose start in a terminal.
    assert.equal(mode(join(sb.ws, 'docs')), 0o777 & ~process.umask());
    assert.equal(mode(join(sb.ws, '.compose', 'data')), 0o777 & ~process.umask());
    assert.equal(mode(pidFile), 0o600);
    assert.equal(mode(join(run, 'desktop.log')), 0o600);
    assert.equal(existsSync(cockpitPid), false);
    const pid = readFileSync(pidFile, 'utf8');
    await execute('/bin/bash', [join(REPO, 'scripts/cockpit.sh'), 'stop'], {
      env: { HOME: sb.home, PATH: '/usr/bin:/bin', COCKPIT_PORTS: ports.join(' ') },
    });
    assert.equal(readFileSync(pidFile, 'utf8'), pid);
    writeFileSync(marker, '');
    await assert.rejects(service('start'), /updating/);
    assert.match(await service('start', '--finish-update'), /^Already running /);
    assert.equal(existsSync(marker), true);
    unlinkSync(marker);
    assert.match(await service('status'), /^Running /);
    const url = 'http://127.0.0.1:' + ports[2];
    assert.match(await (await fetch(url)).text(), /<title>Compose<\/title>/);
    assert.equal((await (await fetch(url + '/api/workspace')).json()).id, 'ws');
    assert.ok((await service('start')).includes(url));
    assert.equal(readFileSync(pidFile, 'utf8'), pid);
    try {
      writeFileSync(pidFile, '0\n');
      await assert.rejects(service('stop'), /Nothing was stopped/);
      assert.match(await service('status'), /^Running /);
    } finally {
      writeFileSync(pidFile, pid);
    }
    save({ ...config, project: sb.home });
    assert.match(await service('status'), /^Starting or occupied /);
    await assert.rejects(service('stop'), /Nothing was stopped/);
    save();
    assert.match(await service('status'), /^Running /);
    assert.match(await service('stop'), /^Stopped /);
    assert.equal(existsSync(pidFile), false);
    stopped = true;
    assert.match(await service('status'), /^Stopped /);
  } finally {
    try {
      if (!stopped) {
        save();
        await service('stop');
      }
    } finally {
      sb.remove();
    }
  }
});
