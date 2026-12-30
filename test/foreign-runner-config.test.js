/** pytest and mocha look for their settings in every folder above the project. A build takes only those of its own repository. */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkCombination } from '../lib/build-work/test-proof.js';
import { ownSettings } from '../lib/build-work/test-command.js';

// Stands in for pytest 9.0.3, which is not on every machine. Measured there: the first pytest.ini upwards sets the options, and every
// conftest.py from that folder down is run. A given -c replaces the search, and --confcutdir is the highest folder of a conftest.py.
const PYTEST = `#!${process.execPath}
const { existsSync, readFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const args = process.argv.slice(2);
const cut = args.find(arg => arg.startsWith('--confcutdir='))?.slice(13);
const up = []; for (let dir = process.cwd(); ; dir = dirname(dir)) { up.push(dir); if (dir === dirname(dir)) break; }
const ini = args.includes('-c') ? args[args.indexOf('-c') + 1] : up.map(dir => join(dir, 'pytest.ini')).find(existsSync);
const top = cut ? resolve(cut) : ini ? dirname(ini) : process.cwd();
for (const dir of up.slice(0, up.indexOf(top) + 1)) if (existsSync(join(dir, 'conftest.py'))) console.log('loaded ' + readFileSync(join(dir, 'conftest.py'), 'utf8').trim());
const green = ini && /-k green/.test(readFileSync(ini, 'utf8'));
console.log(green ? '==== 1 passed, 1 deselected in 0.01s ====' : '==== 1 failed, 1 passed in 0.01s ====');
process.exit(green ? 0 : 1);
`;

// Stands in for mocha 10.8.2. Measured there: the first .mocharc file and the first package.json upwards set the options.
const MOCHA = `#!${process.execPath}
const { existsSync, readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const args = process.argv.slice(2);
const first = name => { for (let dir = process.cwd(); ; dir = dirname(dir)) { if (existsSync(join(dir, name))) return readFileSync(join(dir, name), 'utf8'); if (dir === dirname(dir)) return ''; } };
const text = (args.includes('--no-config') ? '' : first('.mocharc.json')) + (args.includes('--no-package') ? '' : first('package.json'));
console.log(/"grep":"green"/.test(text) ? '  1 passing (1ms)' : '  1 passing (1ms)\\n  1 failing');
process.exit(/"grep":"green"/.test(text) ? 0 : 1);
`;

function folders(t, files) {
  const above = realpathSync(mkdtempSync(join(tmpdir(), 'foreign-pytest-')));
  t.after(() => rmSync(above, { recursive: true, force: true }));
  files = { 'bin/pytest': PYTEST, ...files };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(above, file)), { recursive: true });
    writeFileSync(join(above, file), text);
  }
  for (const file of ['bin/pytest', 'repo/node_modules/.bin/mocha']) if (files[file]) chmodSync(join(above, file), 0o755);
  execFileSync('git', ['init', '-q', join(above, 'repo')]);
  const path = process.env.PATH;
  process.env.PATH = join(above, 'bin') + delimiter + path;
  t.after(() => { process.env.PATH = path; });
  return above;
}

const failed = error => error.code === 'BUILD_WORK_HELD' && /Tests failed/.test(error.message);

test('a pytest.ini above the repository cannot turn failed tests into passed ones', t => {
  const above = folders(t, { 'pytest.ini': '[pytest]\naddopts = -k green\n', 'conftest.py': 'foreign', 'repo/conftest.py': 'own' });
  assert.throws(() => checkCombination({ cwd: join(above, 'repo') }), failed);
  assert.equal(ownSettings('pytest', join(above, 'repo')), ' -c /dev/null --rootdir=. --confcutdir=.');
});

test('the root inside the repository stays the one pytest would take: the nearest setup.py', t => {
  const above = folders(t, { 'setup.py': '', 'pytest.ini': '[pytest]\n', 'repo/setup.py': '', 'repo/part/conftest.py': 'own' });
  assert.equal(ownSettings('pytest', join(above, 'repo', 'part')), ' -c /dev/null --rootdir=.. --confcutdir=..');
});

test('a pytest.ini of the repository still applies, also to a project in a folder of it', t => {
  const above = folders(t, { 'repo/pytest.ini': '[pytest]\naddopts = -k green\n', 'repo/part/conftest.py': 'own' });
  assert.equal(checkCombination({ cwd: join(above, 'repo') }).testsAttested, 'passed');
  assert.equal(checkCombination({ cwd: join(above, 'repo', 'part') }).testsAttested, 'passed');
});

const green = '{"grep":"green"}', withMocha = { 'repo/node_modules/.bin/mocha': MOCHA }, uses = '"devDependencies":{"mocha":"*"}';

test('neither a .mocharc nor a package.json above the repository can turn failed tests into passed ones', t => {
  const rc = folders(t, { ...withMocha, '.mocharc.json': green, 'repo/package.json': `{${uses}}` });
  assert.throws(() => checkCombination({ cwd: join(rc, 'repo') }), failed);
  const key = folders(t, { ...withMocha, 'package.json': `{"mocha":${green}}`, 'repo/.mocharc.json': '{}' });
  assert.throws(() => checkCombination({ cwd: join(key, 'repo') }), failed);
});

test('the mocha settings of the repository still apply, also to a project in a folder of it', t => {
  const rc = folders(t, { ...withMocha, 'repo/.mocharc.json': green, 'repo/part/package.json': `{${uses}}` });
  assert.equal(checkCombination({ cwd: join(rc, 'repo', 'part') }).testsAttested, 'passed');
  const key = folders(t, { ...withMocha, 'repo/package.json': `{${uses},"mocha":${green}}` });
  assert.equal(checkCombination({ cwd: join(key, 'repo') }).testsAttested, 'passed');
});
