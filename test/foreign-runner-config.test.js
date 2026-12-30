/** pytest and mocha look for their settings in every folder above the project. A build takes only those of its own repository. */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkCombination } from '../lib/build-work/test-proof.js';
import { ownSettings } from '../lib/build-work/test-command.js';

// Stands in for pytest, which is not on every machine. The search rules are those of _pytest/config of 9.0.3: the nearest settings upwards, else
// the nearest pyproject.toml, else the nearest setup.py, else the folder itself. Every conftest.py from there down is run, or from
// --confcutdir down, and -c replaces the search. "fixture x" in a conftest.py defines x, "addopts = -k green" leaves out the failing test.
// The project's test needs the fixtures and modules named in needs.txt.
const PYTEST = `#!${process.execPath}
const { existsSync, readFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const read = file => existsSync(file) ? readFileSync(file, 'utf8') : '';
const args = process.argv.slice(2);
const given = name => args.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1);
const up = []; for (let dir = process.cwd(); ; dir = dirname(dir)) { up.push(dir); if (dir === dirname(dir)) break; }
const all = up.flatMap(dir => ['pytest.ini', 'pyproject.toml'].map(name => join(dir, name))).filter(existsSync);
const ini = args.includes('-c') ? resolve(args[args.indexOf('-c') + 1])
  : all.find(file => file.endsWith('.ini') || /^\\[tool\\."?pytest"?\\./m.test(read(file))) ?? all[0];
const setup = up.find(dir => existsSync(join(dir, 'setup.py')));
const top = resolve(given('--confcutdir') ?? (ini ? dirname(ini) : setup ?? process.cwd()));
const settings = ini && ini !== '/dev/null' ? read(ini) : '';
const loaded = up.slice(0, up.indexOf(top) + 1).map(dir => read(join(dir, 'conftest.py'))).join('\\n') + '\\n' + settings;
if (/foreign code/.test(loaded)) require('node:fs').writeFileSync(process.env.FOREIGN_MARKER, 'ran');
const missing = read('needs.txt').split('\\n').filter(name => name && !loaded.includes(name));
const failing = existsSync('failing.txt') && !/-k green/.test(settings);
console.log(missing.length ? "fixture '" + missing[0] + "' not found\\n==== 1 error in 0.01s ====" : failing ? '==== 1 failed, 1 passed in 0.01s ====' : '==== 1 passed in 0.01s ====');
process.exit(missing.length || failing ? 1 : 0);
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
  process.env.FOREIGN_MARKER = join(above, 'foreign-ran');
  t.after(() => { process.env.PATH = path; delete process.env.FOREIGN_MARKER; });
  return above;
}

const failed = error => error.code === 'BUILD_WORK_HELD' && /Tests failed/.test(error.message);

const passes = cwd => assert.equal(checkCombination({ cwd }).testsAttested, 'passed');
const hides = { 'pytest.ini': '[pytest]\naddopts = -k green\n', 'conftest.py': 'foreign code' };

test('settings and code above the repository cannot turn failed tests into passed ones', t => {
  const above = folders(t, { ...hides, 'repo/conftest.py': 'own', 'repo/failing.txt': '' });
  assert.throws(() => checkCombination({ cwd: join(above, 'repo') }), failed);
  assert.equal(ownSettings('pytest', join(above, 'repo')), ' -c /dev/null --rootdir=. --confcutdir=.');
  assert.equal(existsSync(join(above, 'foreign-ran')), false);
});

test('a conftest.py above the repository is not run where only a foreign setup.py leads to it', t => {
  const above = folders(t, { 'setup.py': '', 'conftest.py': 'foreign code', 'repo/conftest.py': 'own' });
  passes(join(above, 'repo'));
  assert.equal(existsSync(join(above, 'foreign-ran')), false);
});

test('a project in a folder of the repository keeps the fixtures of the repository, with and without settings above it', t => {
  const files = { 'repo/pyproject.toml': '[project]\nname = "demo"\nversion = "1"\n', 'repo/conftest.py': 'fixture shared',
    'repo/part/conftest.py': '', 'repo/part/needs.txt': 'shared' };
  const plain = folders(t, files);
  passes(join(plain, 'repo', 'part'));
  assert.equal(ownSettings('pytest', join(plain, 'repo', 'part')), '');
  const below = folders(t, { ...files, ...hides });
  passes(join(below, 'repo', 'part'));
  assert.equal(ownSettings('pytest', join(below, 'repo', 'part')), ' -c ../pyproject.toml --rootdir=.. --confcutdir=..');
  assert.equal(existsSync(join(below, 'foreign-ran')), false);
});

test('a worktree, whose .git is a file, is the top of its own repository', t => {
  const above = folders(t, { ...hides, 'repo/conftest.py': 'fixture shared', 'repo/part/conftest.py': '', 'repo/part/needs.txt': 'shared', 'repo/part/failing.txt': '' });
  rmSync(join(above, 'repo', '.git'), { recursive: true });
  writeFileSync(join(above, 'repo', '.git'), 'gitdir: /elsewhere\n');
  assert.equal(ownSettings('pytest', join(above, 'repo', 'part')), ' -c /dev/null --rootdir=. --confcutdir=..');
  assert.throws(() => checkCombination({ cwd: join(above, 'repo', 'part') }), failed);
  rmSync(join(above, 'repo', 'part', 'failing.txt'));
  passes(join(above, 'repo', 'part'));
  assert.equal(existsSync(join(above, 'foreign-ran')), false);
});

test('an ordinary project runs the command it always ran', t => {
  const above = folders(t, { 'repo/conftest.py': '', 'repo/part/conftest.py': '', 'repo/part/setup.py': '', 'repo/package.json': '{}' });
  for (const cwd of [join(above, 'repo'), join(above, 'repo', 'part')])
    for (const framework of ['pytest', 'mocha', 'vitest']) assert.equal(ownSettings(framework, cwd), '');
});

test('the root inside the repository stays the one pytest would take: the nearest setup.py', t => {
  const above = folders(t, { 'setup.py': '', 'pytest.ini': '[pytest]\n', 'repo/setup.py': '', 'repo/part/conftest.py': 'own' });
  assert.equal(ownSettings('pytest', join(above, 'repo', 'part')), ' -c /dev/null --rootdir=.. --confcutdir=..');
});

test('a pytest.ini of the repository still applies, also to a project in a folder of it', t => {
  const above = folders(t, { 'repo/pytest.ini': hides['pytest.ini'], 'repo/failing.txt': '', 'repo/part/conftest.py': 'own', 'repo/part/failing.txt': '' });
  passes(join(above, 'repo'));
  passes(join(above, 'repo', 'part'));
});

test('a pytest table counts in every spelling of TOML, and a table of another tool does not', t => {
  const above = folders(t, { ...hides, 'repo/conftest.py': '', 'repo/pyproject.toml': '' });
  const options = text => { writeFileSync(join(above, 'repo', 'pyproject.toml'), text); return ownSettings('pytest', join(above, 'repo')); };
  for (const text of ['[tool.pytest.ini_options]\npythonpath=["src"]', '[tool."pytest".ini_options]\npythonpath=["src"]', "  [ 'tool' . pytest . \"ini_options\" ] # note\r\npythonpath=['src']",
    '[tool.pytest]\npythonpath=["src"]', '[tool]\npytest.ini_options.pythonpath=["src"]', '[tool]\nother=[\n["x"]\n]\n"pytest" = {ini_options={pythonpath=["src"]}}',
    'tool.pytest.ini_options.pythonpath=["src"]', 'tool = {pytest={ini_options={pythonpath=["src"]}}}', '["t\\u006fol".pytest.ini_options]\npythonpath=["src"]'])
    assert.equal(options(text), ' -c pyproject.toml', text);
  for (const text of ['', '[project]\ndependencies=["pytest"]', '[tool.poetry.dependencies]\npytest = "^9"', '[tool.pytest-watcher]\nnow=true', '# [tool.pytest.ini_options]'])
    assert.equal(options(text), ' -c pyproject.toml --rootdir=. --confcutdir=.', text);
  writeFileSync(join(above, 'repo', 'tox.ini'), '[pytest]\n');
  assert.equal(options('[tool.pytest]'), '', 'pytest chooses between the settings of the repository');
  rmSync(join(above, 'repo', 'tox.ini'));
  rmSync(join(above, 'pytest.ini'));
  assert.equal(options('[tool."pytest".ini_options]\npythonpath=["src"]'), '', 'nothing above the repository would count');
});

test('the import path of a quoted pytest table reaches the tests', t => {
  const above = folders(t, { 'repo/conftest.py': '', 'repo/pyproject.toml': '[tool."pytest".ini_options]\npythonpath=["src"]\n', 'repo/needs.txt': 'src' });
  passes(join(above, 'repo'));
});

// The rules above, asked of pytest itself where the machine has one: one named file and one worker each.
const real = spawnSync('pytest', ['--version'], { encoding: 'utf8' }).status === 0;
test('pytest itself finds the fixtures and modules of the repository and nothing above it', { skip: !real && 'pytest is not installed' }, t => {
  const pytest = process.env.PATH; // before folders() puts the stand-in first
  const run = (cwd, options = ownSettings('pytest', cwd)) => spawnSync('/bin/sh', ['-c', 'pytest -q -p no:cacheprovider test_demo.py' + options], { cwd, encoding: 'utf8', env: { ...process.env, PATH: pytest, PYTHONDONTWRITEBYTECODE: '1' } });
  const check = (cwd, status, says) => { const { status: got, stdout, stderr } = run(cwd); assert.equal(got, status, stdout + stderr); assert.match(stdout, says); };
  const marks = '\nimport pathlib\n(pathlib.Path(__file__).parent / "foreign-ran").touch()\n';
  const shared = { 'repo/pyproject.toml': '[project]\nname = "demo"\nversion = "1"\n', 'repo/conftest.py': 'import pytest\n@pytest.fixture\ndef shared(): return 42\n',
    'repo/part/conftest.py': '', 'repo/part/test_demo.py': 'def test_green(shared): assert shared == 42\n' };
  const plain = join(folders(t, shared), 'repo', 'part');
  assert.equal(run(plain).status, run(plain, '').status); // passes since pytest 8.1, which takes a pyproject.toml without a pytest table as the root
  const settings = { 'pytest.ini': hides['pytest.ini'], 'conftest.py': marks };
  const below = folders(t, { ...shared, ...settings });
  check(join(below, 'repo', 'part'), 0, /1 passed/);
  const red = folders(t, { ...settings, 'repo/conftest.py': '', 'repo/test_demo.py': 'def test_green(): pass\ndef test_red(): assert False\n' });
  check(join(red, 'repo'), 1, /1 failed, 1 passed/);
  const quoted = folders(t, { ...settings, 'repo/conftest.py': '', 'repo/src/samplemodule.py': 'answer = 42\n', 'repo/pyproject.toml': '[tool."pytest".ini_options]\npythonpath=["src"]\n',
    'repo/test_demo.py': 'from samplemodule import answer\ndef test_demo(): assert answer == 42\n' });
  check(join(quoted, 'repo'), 0, /1 passed/);
  const empty = folders(t, { ...settings, 'repo/conftest.py': '', 'repo/pyproject.toml': '[tool.pytest]\n', 'repo/test_demo.py': 'def test_green(): pass\ndef test_red(): assert False\n' });
  check(join(empty, 'repo'), 1, /1 failed, 1 passed/);
  for (const above of [below, red, quoted, empty]) assert.equal(existsSync(join(above, 'foreign-ran')), false);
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

test('a package.json between the project and the top of the repository keeps one above it out', t => {
  const above = folders(t, { ...withMocha, 'package.json': `{"mocha":${green}}`, 'repo/package.json': '{}', 'repo/part/.mocharc.json': '{}' });
  assert.equal(ownSettings('mocha', join(above, 'repo', 'part')), '');
  assert.throws(() => checkCombination({ cwd: join(above, 'repo', 'part') }), failed);
});
