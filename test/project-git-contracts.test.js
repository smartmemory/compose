/** The settings preflight fails closed and preserves the public Git contracts. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { project, git, put, read } from './helpers/build-work.js';
import { gitFile, gitSync, gitText } from '../lib/git-process.js';
import { git as checkpoint } from '../lib/checkpoint/git.js';
import { classifyRegression, runBisect } from '../lib/bug-bisect.js';
import { gitRepositoryRoot } from '../lib/land-sha.js';
import { confirmReleases } from '../lib/product-observation.js';

const working = cwd => ({ cwd, encoding: 'utf8' });

test('a damaged include names the file and line, leaves the checkout alone and calls the asynchronous client once', async t => {
  const cwd = project(t);
  put(cwd, '.compose/compose.json', '{}');
  const include = join(cwd, '.git/test-settings');
  git(cwd, 'config', 'include.path', include);
  put(cwd, '.git/test-settings', '[user]\n[bad\n');
  const bad = /Could not read the project Git settings.*line 2 .*test-settings/is;
  assert.throws(() => gitText(['status'], working(cwd)), bad);
  const result = await new Promise((resolve, reject) => {
    let returned = false;
    gitFile(['status'], working(cwd), (error, out, err) => {
      if (!returned) return reject(new Error('Git callback ran on the calling stack'));
      resolve({ error, out, err });
    });
    returned = true;
  });
  assert.match(result.error.message, bad);
  assert.match(result.err, bad);
  assert.equal(result.out, '');
  assert.equal(result.error.cmd, 'git status');
  assert.equal(checkpoint(cwd, ['status', '--porcelain']), null);
  assert.equal(gitRepositoryRoot(cwd), null);
  const releases = await confirmReleases(cwd, ['v0.1.0']);
  assert.equal(releases.get('v0.1.0').state, 'unconfirmed');
  assert.equal(read(cwd, 'app/first'), 'base\n');
});

test('missing working folder, missing executable and settings timeout have separate instructions', t => {
  const cwd = project(t);
  const status = opts => gitText(['status'], opts);
  assert.throws(() => status({ cwd: join(cwd, 'gone') }), /folder.*gone|gone.*folder/i);
  assert.throws(() => status({ cwd, env: { ...process.env, PATH: join(cwd, '.git') } }), /Git executable|find Git/i);
  const pending = join(cwd, '.git/test-pending');
  execFileSync('mkfifo', [pending]);
  git(cwd, 'config', 'include.path', pending);
  assert.throws(() => status({ cwd, timeout: 350 }), e => e.code === 'ETIMEDOUT' && /settings.*350 ms/i.test(e.message));
});

for (const part of ['event', 'command']) {
  test('settings inspection reads a lone ' + part + ' despite a config-only override', t => {
    const cwd = project(t);
    const other = join(cwd, '.git/other');
    put(cwd, '.git/other', '[core]\n bare = false\n');
    git(cwd, 'config', 'hook.Test=Project.' + part, part === 'event' ? 'post-merge' : 'true');
    assert.throws(() => gitSync(['status'], { cwd, env: { ...process.env, GIT_CONFIG: other } }), /Test=Project/);
    assert.equal(classifyRegression(cwd, { affected_layers: ['app/first'] }, 'app/first'), false);
    assert.equal(checkpoint(cwd, ['status', '--porcelain']), null);
  });
}

test('only a labeled roadmap message, record and receipt together request project checks', t => {
  const cwd = project(t);
  const action = 'roadmap', message = 'roadmap: TEST-1 (change 1)';
  const record = '.compose/roadmaps/' + 'f'.repeat(64) + '/records/TEST-1/feature.json';
  const receipt = '.compose/roadmap-changes/0000000001.json';
  const trace = '.git/test-checked';
  put(cwd, '.git/hooks/pre-commit', '#!/bin/sh\necho checked >> ' + trace + '\n');
  chmodSync(join(cwd, '.git/hooks/pre-commit'), 0o755);
  function commit(n, { label = action, subject = message, feature = record, change = receipt } = {}) {
    put(cwd, feature, JSON.stringify({ n }));
    put(cwd, change, JSON.stringify({ n }));
    git(cwd, 'add', '--', feature, change);
    const before = git(cwd, 'rev-parse', 'HEAD');
    gitText(['--literal-pathspecs', 'commit', '--only', '-qm', subject, '--', feature, change],
      { ...working(cwd), projectAction: label });
    assert.notEqual(git(cwd, 'rev-parse', 'HEAD'), before);
  }
  for (const [i, options] of [{ label: 'delivery' }, { subject: 'ordinary change' },
    { feature: 'app/first' }, { change: '.compose/roadmap-changes/note.json' }].entries()) {
    commit(i, options);
    assert.equal(existsSync(join(cwd, trace)), false, JSON.stringify(options));
  }
  commit(4);
  assert.equal(read(cwd, trace), 'checked\n');
});

test('a test selected by the user keeps preset Git parameters with a quoted value across bisect', t => {
  const cwd = project(t);
  const knownGood = git(cwd, 'rev-parse', 'HEAD');
  for (const word of ['good', 'bad', 'worse']) {
    put(cwd, 'app/first', word + '\n');
    git(cwd, 'commit', '-qam', word);
  }
  const problem = git(cwd, 'rev-parse', 'HEAD~');
  const previous = process.env.GIT_CONFIG_PARAMETERS;
  t.after(() => {
    if (previous == null) delete process.env.GIT_CONFIG_PARAMETERS;
    else process.env.GIT_CONFIG_PARAMETERS = previous;
  });
  process.env.GIT_CONFIG_PARAMETERS = "'test.note=keep \"quotes\"'";
  const result = runBisect(cwd, 'test "$(git config test.note)" = \'keep "quotes"\' && test -z "$COMPOSE_BISECT_PARAMETERS" && grep -Eq "base|good" app/first',
    { knownGood, bugCode: 'TEST-PARAMETERS' });
  assert.equal(result.bisect_commit, problem);
});
