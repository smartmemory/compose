/** A build runs only the tests of its own project. A package.json in a folder above the private copy belongs to somebody else. */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { copyForShip, git, project, put, workAt } from './helpers/build-work.js';
import { executeShipStep } from '../lib/build.js';
import { integrateBuild } from '../lib/build-work/finish.js';
import { checkCombination } from '../lib/build-work/test-proof.js';
import { resolveGateCommands, resolvePreMergeGate } from '../lib/gsd.js';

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

// Stands in for pnpm, which is not on every machine. Measured with 9.15.9, 10.34.10, 11.29.1 and 12.31.0: without a package.json
// it runs the script of the nearest one above and exits 0. With --dir=. it stays in the folder and exits 1.
const PNPM = `#!${process.execPath}
const { existsSync, readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const args = process.argv.slice(2);
let dir = process.cwd();
if (!args.includes('--dir=.')) while (!existsSync(join(dir, 'package.json')) && dir !== dirname(dir)) dir = dirname(dir);
if (!existsSync(join(dir, 'package.json'))) { console.log('No package.json found in ' + dir); process.exit(1); }
const script = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts[args.at(-1)];
process.exit(require('node:child_process').spawnSync(script, { shell: true, cwd: dir, stdio: 'inherit' }).status);
`;

test('the default checks of a guided build never run the scripts of a folder above', t => {
  const marker = join(home, 'foreign-check-ran');
  const scripts = text => JSON.stringify({ private: true, scripts: { lint: text, build: text, test: text } });
  put(home, 'package.json', scripts(`echo ran >> '${marker}'`));
  put(home, 'bin/pnpm', PNPM);
  chmodSync(join(home, 'bin/pnpm'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = join(home, 'bin') + delimiter + path;
  t.after(() => { process.env.PATH = path; });
  const cwd = join(home, 'checked');
  put(cwd, 'readme', 'no package.json here\n');

  for (const command of [...resolvePreMergeGate(cwd), ...resolveGateCommands(cwd)]) {
    assert.throws(() => checkCombination({ cwd }, [command]), error => error.code === 'BUILD_WORK_HELD' && /No package\.json/.test(error.message), command);
  }
  assert.equal(existsSync(marker), false, 'a script of the folder above ran');

  put(cwd, 'package.json', JSON.stringify({ private: true, scripts: { lint: 'exit 0', build: 'exit 0' } }));
  checkCombination({ cwd }, resolvePreMergeGate(cwd)); // the scripts of the project itself still run
});
