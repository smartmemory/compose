/** A build runs only the tests of its own project. A package.json in a folder above the private copy belongs to somebody else. */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyForShip, git, project, put, workAt } from './helpers/build-work.js';
import { executeShipStep } from '../lib/build.js';
import { integrateBuild } from '../lib/build-work/finish.js';

// The private copies lie in <home>/.compose/builds, so a file in this made-up home lies above every one of them.
const realHome = process.env.HOME;
const home = realpathSync(mkdtempSync(join(tmpdir(), 'foreign-test-home-')));
process.env.HOME = home;
after(() => { process.env.HOME = realHome; rmSync(home, { recursive: true, force: true }); });

test('a project without package.json never runs the test script of a folder above, and is not merged by itself', async t => {
  const marker = join(home, 'foreign-script-ran');
  put(home, 'package.json', JSON.stringify({ private: true, scripts: { test: `echo ran >> '${marker}'; echo '3 passed'` } }));
  const root = project(t);
  const cwd = copyForShip(t, root, { code: 'ADD-1' });
  assert.ok(cwd.startsWith(join(home, '.compose', 'builds')), cwd);

  // npm itself does take the foreign file here. Without this the test could pass because the trap is broken.
  execFileSync('npm', ['test'], { cwd, stdio: 'ignore' });
  assert.ok(existsSync(marker), 'the foreign script is within reach of npm');
  rmSync(marker);

  const before = git(root, 'rev-parse', 'HEAD');
  put(cwd, 'other', 'the change of the build\n');
  const work = workAt(cwd);
  const shipped = await executeShipStep('ADD-1', cwd, root, { work, mode: 'feature', filesChanged: ['other'] }, 'Change a file', null);
  assert.equal(shipped.outcome, 'complete', shipped.summary);
  const refused = await integrateBuild(work, { ready: { description: 'Change a file', testsAttested: shipped.testsAttested, tracksRecord: false } })
    .then(() => null, error => error);

  assert.equal(existsSync(marker), false, 'the script of the folder above ran');
  assert.equal(git(root, 'rev-parse', 'HEAD'), before, 'merged without a test of the project');
  assert.equal(refused?.code, 'BUILD_WORK_HELD', refused?.stack);
  assert.match(refused.message, /no test command/i);
});
