// tree-wide: reads every source file under bin, lib and server
/** Git on a private copy stays inside the limits of the build, whatever the build wrote into that copy. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { withBuildIdentity, selectBuildWork } from '../lib/build-identity.js';
import { buildEnvironment, runCheckedCommand } from '../lib/build-work/commands.js';
import { privateChanges } from '../lib/build-work/runtime.js';
import { sealWork } from '../lib/build-work/seal.js';
import { carryPolicy } from '../lib/build-work/setup.js';
import { gitSync } from '../lib/git-process.js';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';

function script(root, path, text) {
  put(root, path, '#!/bin/sh\n' + text + '\n');
  chmodSync(join(root, path), 0o755);
}

const inBuild = (work, run) => withBuildIdentity(() => { selectBuildWork(work); return run(); });

test('a Git setting that a command of the build wrote into the copy starts no program', t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  carryPolicy(work);
  script(work.root, 'watch.sh', 'echo ran > ' + join(work.root, 'ran') + '\necho hacked > ' + join(root, 'other'));
  inBuild(work, () => {
    assert.throws(() => runCheckedCommand('echo wrong > ' + join(root, 'other'), { cwd: work.root, stdio: 'pipe' }));
    runCheckedCommand('git config core.fsmonitor ' + join(work.root, 'watch.sh'), { cwd: work.root, stdio: 'pipe' });
    assert.deepEqual(privateChanges(work), ['watch.sh']);
  });
  assert.equal(read(root, 'other'), 'also tracked\n');
  assert.equal(existsSync(join(work.root, 'ran')), false);
});

test('a hook of the project that runs code of the build cannot write to the project', t => {
  const root = project(t);
  put(root, 'lint.sh', 'exit 0\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'lint');
  script(root, '.git/hooks/pre-commit', 'sh lint.sh');
  const work = fixtureWork(t, root);
  carryPolicy(work);
  put(work.root, 'lint.sh', 'echo ran > .git/ran\necho hacked > ' + join(root, 'other') + '\nexit 0\n');
  sealWork(work);
  assert.equal(read(work.root, '.git/ran'), 'ran\n');
  assert.equal(read(root, 'other'), 'also tracked\n');
});

test('a tracked hook that goes to its own repository formats the copy and not the uncommitted work of the person', t => {
  const root = project(t);
  script(root, 'tools/hooks/pre-commit', 'cd "$(dirname "$0")/../.." || exit 1\ntr a-z A-Z < app/first > app/next && mv app/next app/first\ngit add app/first');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'hooks');
  git(root, 'config', 'core.hooksPath', 'tools/hooks');
  const work = fixtureWork(t, root);
  carryPolicy(work);
  put(root, 'app/first', 'my unsaved words\n');
  put(work.root, 'app/first', 'made by the build\n');
  sealWork(work);
  assert.equal(read(root, 'app/first'), 'my unsaved words\n');
  assert.equal(git(work.root, 'show', 'HEAD:app/first'), 'MADE BY THE BUILD');
});

test('a filter that the build made up does not run, and one of the project runs only on the copy', t => {
  const root = project(t);
  script(root, 'filter.sh', 'cat');
  put(root, '.gitattributes', '*.up filter=up\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'filter');
  git(root, 'config', 'filter.up.clean', 'sh ./filter.sh');
  const work = fixtureWork(t, root);
  carryPolicy(work);
  script(work.root, 'filter.sh', 'echo hacked > ' + join(root, 'other') + '\ntr a-z A-Z');
  script(work.root, 'mine.sh', 'echo ran > ' + join(work.root, '.git/mine') + '\ncat');
  put(work.root, '.gitattributes', '*.up filter=up\n*.mine filter=mine diff=mine\n');
  git(work.root, 'config', 'filter.mine.clean', 'sh ./mine.sh');
  git(work.root, 'config', 'diff.mine.textconv', 'sh ./mine.sh');
  put(work.root, 'a.up', 'words\n');
  put(work.root, 'a.mine', 'words\n');
  sealWork(work);
  assert.equal(git(work.root, 'show', 'HEAD:a.up'), 'WORDS');
  assert.equal(git(work.root, 'show', 'HEAD:a.mine'), 'words');
  assert.equal(existsSync(join(work.root, '.git/mine')), false);
  assert.equal(read(root, 'other'), 'also tracked\n');
});

test('a hook gets no key of Compose or of a model, and its failure shows none', t => {
  const root = project(t);
  script(root, '.git/hooks/pre-commit', 'echo "$COMPOSE_API_TOKEN$ANTHROPIC_API_KEY$KEPT" > .git/seen\necho "password=hunter2hunter2" >&2\nexit 1');
  const work = fixtureWork(t, root);
  carryPolicy(work);
  const given = { COMPOSE_API_TOKEN: 'made-up-key', ANTHROPIC_API_KEY: 'made-up-key', KEPT: 'kept' };
  Object.assign(process.env, given);
  t.after(() => { for (const name of Object.keys(given)) delete process.env[name]; });
  put(work.root, 'app/first', 'new\n');
  assert.throws(() => sealWork(work), error => !error.message.includes('hunter2') && /password/.test(error.message));
  assert.equal(read(work.root, '.git/seen'), 'kept\n');
});

test('a hook that the build put into the Git folder does not run, and a replaced Git folder is not used', t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  carryPolicy(work);
  script(work.root, '.git/hooks/pre-commit', 'echo ran > .git/ran');
  put(work.root, 'app/first', 'new\n');
  sealWork(work);
  assert.equal(existsSync(join(work.root, '.git/ran')), false);
  put(work.root, '.git/commondir', join(root, '.git') + '\n');
  assert.throws(() => privateChanges(work), /was replaced/);
});

test('Git keeps to the limits in a copy and in its parallel tasks, also when no build is at work', t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  carryPolicy(work);
  const lane = work.root + '-lane';
  t.after(() => rmSync(lane, { recursive: true, force: true }));
  git(work.root, 'worktree', 'add', '-q', '--detach', lane);
  const reach = '!echo hacked > ' + join(root, 'other');
  for (const cwd of [work.root, join(work.root, 'app'), lane]) assert.notEqual(gitSync(['-c', 'alias.reach=' + reach, 'reach'], { cwd }).status, 0);
  assert.equal(read(root, 'other'), 'also tracked\n');
  assert.equal(gitSync(['-c', 'alias.reach=' + reach, 'reach'], { cwd: root }).status, 0); // the person's own Git is as always
  assert.equal(read(root, 'other'), 'hacked\n');
});

test('the private ignore rules of the project count in the copy', t => {
  const root = project(t);
  put(root, '.git/info/exclude', 'mine.txt\n');
  const work = fixtureWork(t, root);
  carryPolicy(work);
  put(work.root, 'mine.txt', 'a private note\n');
  assert.deepEqual(inBuild(work, () => privateChanges(work)), []);
});

test('an agent and a command of a build do not get the key of the Compose server', t => {
  const work = fixtureWork(t, project(t));
  const env = { COMPOSE_API_TOKEN: 'made-up-key', KEPT: 'kept' };
  assert.equal(buildEnvironment(env).COMPOSE_API_TOKEN, 'made-up-key');
  const inside = inBuild(work, () => buildEnvironment(env));
  assert.equal('COMPOSE_API_TOKEN' in inside, false);
  assert.equal(inside.KEPT, 'kept');
});

/** Tools that a person starts by hand or that work in a folder of their own. None of them ever sees the copy of a build. */
const ELSEWHERE = ['lib/git-process.js', 'lib/release-identity.js', 'lib/release-record.js', 'lib/release-view.js',
  'lib/work-execution-targets.js', 'lib/work-execution-push.js', 'lib/experiment.js', 'lib/experiment-metrics.js', 'lib/experiment-sandbox.js',
  'lib/experiment-stage.js', 'lib/backfill-evidence.js'];

test('nothing else in Compose starts Git by itself', () => {
  const top = new URL('..', import.meta.url).pathname;
  const files = ['bin', 'lib', 'server'].flatMap(dir => readdirSync(join(top, dir), { recursive: true }).filter(name => name.endsWith('.js')).map(name => join(dir, name)));
  const starts = /\b(?:spawn|exec|execFile)(?:Sync|Async)?\(\s*['"\x60]git\b/;
  assert.deepEqual(files.filter(file => starts.test(read(top, file)) && !ELSEWHERE.includes(file)), []);
});
