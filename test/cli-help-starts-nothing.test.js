// tree-wide: runs the command in a copy of the whole program
// `--help` prints help and an unknown option is refused; neither ever runs the command (`compose start --help` used to start a server).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMANDS } from '../lib/cli-commands.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The real CLI over a stand-in supervisor that only says that it ran: no server can start here, whatever the CLI does. */
function sandbox(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cli-help-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const part of ['bin', 'lib', 'server', 'contracts', 'pipelines', 'presets', 'templates']) cpSync(join(REPO, part), join(dir, 'app', part), { recursive: true });
  copyFileSync(join(REPO, 'package.json'), join(dir, 'app/package.json'));
  // The documents the package ships: some commands read a contract from there.
  for (const path of JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).files.filter((f) => f.startsWith('docs/'))) {
    cpSync(join(REPO, path), join(dir, 'app', path), { recursive: true });
  }
  symlinkSync(realpathSync(join(REPO, 'node_modules')), join(dir, 'app/node_modules'));
  writeFileSync(join(dir, 'app/server/supervisor.js'), "console.log('SERVER STARTED ' + process.argv.slice(2).join(' '));");
  const project = join(dir, 'project'), home = join(dir, 'home');
  mkdirSync(join(project, '.compose'), { recursive: true });
  mkdirSync(home);
  writeFileSync(join(project, '.compose/compose.json'), '{}');
  const run = (...args) => {
    const r = spawnSync(process.execPath, [join(dir, 'app/bin/compose.js'), ...args], {
      cwd: project, encoding: 'utf8', timeout: 60000, input: '',
      env: { PATH: process.env.PATH, HOME: home, COMPOSE_TARGET: project, npm_config_offline: 'true' },
    });
    return { code: r.status, out: r.stdout, err: r.stderr, all: r.stdout + r.stderr };
  };
  return { project, home, run };
}

test('compose start: help and unknown words start nothing, the known options still do', (t) => {
  const { run } = sandbox(t);
  for (const args of [['--help'], ['-h'], ['--takeover', '--help']]) {
    const r = run('start', ...args);
    assert.doesNotMatch(r.all, /SERVER STARTED/, args.join(' '));
    assert.equal(r.code, 0, r.all);
    assert.match(r.out, /Usage: compose start[\s\S]*--takeover[\s\S]*PORT=4003/);
  }
  for (const word of ['--hlep', '--port=5000', '-x', 'orchard']) {
    const r = run('start', word);
    assert.doesNotMatch(r.all, /SERVER STARTED/, word);
    assert.equal(r.code, 1);
    assert.ok(r.err.includes(`"${word}"`), r.err);
  }
  assert.match(run('start').out, /SERVER STARTED/);
  assert.match(run('start', '--takeover', '--pair-browser', '--host=127.0.0.1').out, /SERVER STARTED --takeover --pair-browser/);
});

test('--help and -h on every command print something and change nothing', (t) => {
  const { run, project, home } = sandbox(t);
  for (const { name } of COMMANDS) {
    for (const flag of ['--help', '-h']) {
      const r = run(name, flag);
      assert.ok(r.all.trim(), `${name} ${flag} says something`);
      assert.doesNotMatch(r.all, /SERVER STARTED|\n    at |[Uu]nknown command/, `${name} ${flag}`);
    }
  }
  assert.deepEqual(readdirSync(project), ['.compose']);
  assert.deepEqual(readdirSync(join(project, '.compose')), ['compose.json']);
  assert.deepEqual(readdirSync(home), []);
});

test('words after -- belong to the other program', async () => {
  const { commandHelp } = await import('../lib/cli-commands.js');
  assert.equal(commandHelp('preflight', ['--gate', '--', 'npm', '--help']), null);
  assert.equal(commandHelp('no-such-command', ['--help']), null);
});
