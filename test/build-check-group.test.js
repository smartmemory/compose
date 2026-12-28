/** A check that Compose waits for ends together with everything it started, so nothing writes in the copy afterwards. */
import './helpers/git-env-scrub.js';
import './helpers/own-port.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { selectBuildWork, withBuildIdentity } from '../lib/build-identity.js';
import { estimateBisectCost } from '../lib/bug-bisect.js';
import { runCheckedCommand } from '../lib/build-work/commands.js';
import { sealWork } from '../lib/build-work/seal.js';
import { runProjectCheck } from '../lib/preflight.js';
import { verifyCompletionEvidence, verifyCompletionEvidenceAsync } from '../server/lifecycle-guard.js';
import { fixtureWork, git, project, put } from './helpers/build-work.js';

const canProtect = process.platform === 'darwin' || (process.platform === 'linux' && existsSync('/usr/bin/bwrap'));
const limits = { skip: canProtect ? false : 'needs sandbox-exec or bubblewrap' };
const inside = (work, action) => withBuildIdentity(async () => { selectBuildWork(work); return action(); });

// Writes a file after the time limit and ends by itself.
const late = ms => process.execPath + ' -e "setTimeout(() => require(\'fs\').writeFileSync(\'late-output\', \'x\'), ' + ms + ')"';
const lateWrite = async root => { await wait(2500); return existsSync(join(root, 'late-output')); };
const options = root => ({ cwd: root, encoding: 'utf8', timeout: 1000, stdio: 'pipe' });

test('a check of a build that runs into its time limit leaves nobody behind who writes in the copy', limits, async t => {
  const work = fixtureWork(t, project(t));
  await inside(work, () => assert.throws(() => runCheckedCommand(late(2500) + '; true', options(work.root)),
    error => error.code === 'ETIMEDOUT' && error.status === null && /did not end within 1 seconds/.test(error.message)));
  assert.equal(await lateWrite(work.root), false);
});

test('the same outside a build', async t => {
  const root = project(t);
  assert.throws(() => runCheckedCommand(late(2500) + '; true', options(root)), { code: 'ETIMEDOUT' });
  assert.equal(await lateWrite(root), false);
});

test('a check of a build that ended by itself: what it left running is ended too', limits, async t => {
  const work = fixtureWork(t, project(t));
  const said = await inside(work, () => runCheckedCommand(late(1500) + ' & echo done', { ...options(work.root), timeout: 20000 }));
  assert.equal(said, 'done\n');
  assert.equal(await lateWrite(work.root), false);
});

// A program of its own that waits for a command as Compose does. The test kills only this one, by its pid.
async function killedCaller(t, { cwd, script }) {
  const lib = name => JSON.stringify(new URL('../lib/' + name, import.meta.url).href);
  const caller = spawn(process.execPath, ['--input-type=module', '-e', `import { groupSync } from ${lib('build-work/command-group.js')};
    import { selectBuildWork, withBuildIdentity } from ${lib('build-identity.js')};
    ${script}`], { cwd: tmpdir(), stdio: 'ignore' });
  const ended = once(caller, 'exit');
  t.after(async () => { if (caller.exitCode === null && caller.signalCode === null) { caller.kill('SIGKILL'); await ended; } });
  for (let left = 150; left && !existsSync(join(cwd, 'started')); left--) await wait(100);
  assert.ok(existsSync(join(cwd, 'started')), 'the command never started');
  const [runner, command] = readFileSync(join(cwd, 'started'), 'utf8').split(' ').map(Number);
  caller.kill('SIGKILL');
  await ended;
  return { runner, command };
}
const gone = async pid => {
  for (let left = 20; left; left--) { try { process.kill(pid, 0); } catch { return true; } await wait(100); }
  return false;
};

for (const build of [false, true]) {
  test('Compose is killed while a check runs: the check and its runner end soon after' + (build ? ', in a build' : ''), async t => {
    const cwd = project(t);
    const command = `const fs = require('fs'); fs.writeFileSync('new', process.ppid + ' ' + process.pid); fs.renameSync('new', 'started');
      setTimeout(() => fs.writeFileSync('late-output', 'x'), 2200);`;
    const go = `groupSync([process.execPath, '-e', ${JSON.stringify(command)}], { cwd: ${JSON.stringify(cwd)}, timeout: 20000 })`;
    const pids = await killedCaller(t, { cwd, script: build
      ? `await withBuildIdentity(async () => { selectBuildWork({ id: 'one', root: ${JSON.stringify(cwd)} }); ${go}; });` : go + ';' });
    assert.equal(await gone(pids.command), true, 'the command still runs');
    assert.equal(await gone(pids.runner), true, 'its runner still runs');
    assert.equal(await lateWrite(cwd), false);
  });
}

test('a setup check at its time limit', limits, async t => {
  const work = fixtureWork(t, project(t));
  const seen = await inside(work, () => runProjectCheck({ id: 'slow', command: ['sh', '-c', late(2500) + '; true'], timeout_s: 1 }, work.root));
  assert.equal(seen.detail, 'timed out after 1s');
  assert.equal(await lateWrite(work.root), false);
});

test('a commit hook at the time limit of Git', limits, async t => {
  const work = fixtureWork(t, project(t));
  put(work.root, '.git/hooks/pre-commit', '#!/bin/sh\n' + late(9000) + '\ntrue\n');
  chmodSync(join(work.root, '.git/hooks/pre-commit'), 0o755);
  put(work.root, 'new', 'work');
  process.env.COMPOSE_GIT_LIMIT_MS = '6000'; // enough for the steps before the hook on a busy machine
  t.after(() => { delete process.env.COMPOSE_GIT_LIMIT_MS; });
  await inside(work, () => assert.throws(() => sealWork(work, { message: 'build: work' }), /did not end within 6 seconds/));
  await wait(2500);
  assert.equal(await lateWrite(work.root), false);
});

test('what a check says, its exit code and a missing program reach the caller as before', limits, async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const bySignal = { status: null, signal: 'SIGKILL' };
  // In a build on Linux bubblewrap stands between, and reports a killed command as 128 + 9. sandbox-exec on a Mac becomes the command.
  const inBuild = process.platform === 'linux' ? { status: 137, signal: null } : bySignal;
  const look = killed => {
    const at = work.root;
    assert.throws(() => runCheckedCommand('echo out; echo err >&2; exit 3', options(at)),
      error => error.status === 3 && error.stdout === 'out\n' && error.stderr === 'err\n' && error.code === undefined && /^Command failed: echo out/.test(error.message));
    assert.throws(() => runCheckedCommand('kill -9 $$', options(at)), killed);
    assert.throws(() => runCheckedCommand('no-such-program', options(at)), { status: 127 });
    assert.equal(runProjectCheck({ id: 'gone', command: ['no-such-program'] }, at).detail, 'command not found: no-such-program');
    assert.equal(runProjectCheck({ id: 'fine', command: ['sh', '-c', 'echo fine'], expect: 'fine' }, at).ok, true);
    assert.equal(estimateBisectCost(at, 'true', 'HEAD..HEAD').sample_timed_out, false);
  };
  look(bySignal);
  await inside(work, () => look(inBuild));
  const evidence = { commitSha: git(root, 'rev-parse', 'HEAD'), cwd: root, testCommand: ['no-such-program'] };
  for (const verify of [verifyCompletionEvidence, verifyCompletionEvidenceAsync]) {
    assert.match((await verify(evidence)).reasons.join(), /test command failed to run: .*no-such-program ENOENT/);
    assert.equal((await verify({ ...evidence, testCommand: ['true'] })).testsAttested, true);
    assert.match((await verify({ ...evidence, testCommand: ['false'] })).reasons.join(), /exited 1/);
  }
});

test('the options of Node are for the command, and the program around it takes none of them from the copy', async t => {
  const root = project(t);
  put(root, 'preload.cjs', 'require("fs").appendFileSync(' + JSON.stringify(join(root, 'loaded')) + ', process.argv[1] + "\\n");');
  const said = runCheckedCommand(process.execPath + ' -p "process.env.NODE_OPTIONS + (process.env.COMPOSE_GROUP_NODE_OPTIONS ?? \'\')"',
    { ...options(root), timeout: 20000, env: { ...process.env, NODE_OPTIONS: '--require ./preload.cjs' } });
  assert.equal(said.trim(), '--require ./preload.cjs');
  assert.equal(git(root, 'status', '--short', 'loaded').trim(), '?? loaded');
});
