/** One command lookup for the build and the project settings page. No command is run here. */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { devNull } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { detectTestFramework } from '../test-bootstrap.js';

export const limit = 120;

const PYTEST_SETTINGS = { 'pytest.toml': always, '.pytest.toml': always, 'pytest.ini': always, '.pytest.ini': always,
  'pyproject.toml': holdsPytestTable, 'tox.ini': text => /^\[pytest\]/m.test(text), 'setup.cfg': text => /^\[(tool:)?pytest\]/m.test(text) };

const MOCHA_SETTINGS = ['.mocharc.cjs', '.mocharc.js', '.mocharc.yaml', '.mocharc.yml', '.mocharc.jsonc', '.mocharc.json'];

const KEY = String.raw`(?:[\w-]+|"(?:[^"\\]|\\.)*"|'[^']*')`;
const KEY_LINE = new RegExp(String.raw`^\s*(\[*)\s*(${KEY}(?:\s*\.\s*${KEY})*)\s*[\]=]\s*(\{?)`);

function always() { return true; }

/**
 * Whether a pyproject.toml has a tool.pytest table, in any spelling TOML allows: quoted and dotted keys, spaces, inline tables.
 * Not a full reader. In doubt (an escape in a key, a line inside a longer text) the answer is yes: then pytest itself decides.
 */
function holdsPytestTable(text) {
  let toolHeader = false, pytestKey = false;
  for (const line of text.split('\n')) {
    const [, header, path, inline] = KEY_LINE.exec(line) ?? [];
    if (!path) continue;
    const names = path.match(new RegExp(KEY, 'g'));
    const is = (at, name) => names[at] !== undefined && (names[at].includes('\\') || names[at].replace(/^["']|["']$/g, '') === name);
    if (is(0, 'tool') && (is(1, 'pytest') || (!header && inline && names.length === 1))) return true;
    if (header && is(0, 'tool') && names.length === 1) toolHeader = true;
    if (!header && is(0, 'pytest')) pytestKey = true;
  }
  return toolHeader && pytestKey;
}

function isFile(dir, name) {
  try { return statSync(join(dir, name)).isFile(); } catch { return false; }
}

/** The files of this folder that pytest takes as settings, the one it prefers first. */
function pytestSettings(dir) {
  return Object.keys(PYTEST_SETTINGS).filter(name => {
    if (!isFile(dir, name)) return false;
    try { return PYTEST_SETTINGS[name](readFileSync(join(dir, name), 'utf8')); } catch { return true; } // pytest reports a file it cannot read
  }).map(name => join(dir, name));
}

/** The folders from the project up to the top of its repository, and those above it. Without a repository nothing counts as above. */
function foldersUp(cwd) {
  const own = [], above = [];
  let inside = true;
  for (let dir = realpathSync(cwd); ; dir = dirname(dir)) {
    (inside ? own : above).push(dir);
    if (existsSync(join(dir, '.git'))) inside = false; // a folder, or a file in a worktree
    if (dir === dirname(dir)) return { own, above };
  }
}

/**
 * pytest and mocha search every folder up to the root for their settings, and those can run code and leave out tests. Everything inside
 * the repository counts as the runner takes it. Options are added only where something above the repository would count as well.
 */
export function ownSettings(framework, cwd) {
  if (framework !== 'mocha' && framework !== 'pytest') return '';
  const { own, above } = foldersUp(cwd);
  if (framework === 'mocha') {
    const foreign = names => [own, above].map(dirs => dirs.some(dir => names.some(name => isFile(dir, name)))).join() === 'false,true';
    return (foreign(MOCHA_SETTINGS) ? ' --no-config' : '') + (foreign(['package.json']) ? ' --no-package' : '');
  }
  const path = to => relative(own[0], to) || '.';
  const settings = own.flatMap(pytestSettings), foreignSettings = above.some(dir => pytestSettings(dir).length);
  // The nearest settings end the search, also the one for conftest.py. pytest passes over an empty table, though: named with -c the file counts.
  if (settings.length) return foreignSettings && settings.length === 1 && settings[0].endsWith('pyproject.toml') ? ` -c ${path(settings[0])}` : '';
  const nearest = name => own.find(dir => isFile(dir, name));
  const foreign = name => above.some(dir => isFile(dir, name));
  // Without settings pytest takes the nearest pyproject.toml, then the nearest setup.py, then the project folder. Settings further up win over all.
  const project = nearest('pyproject.toml'), setup = nearest('setup.py');
  const cut = ` --confcutdir=${path(own.at(-1))}`;
  if (foreignSettings || (!project && (foreign('pyproject.toml') || (!setup && foreign('setup.py')))))
    return ` -c ${project ? path(join(project, 'pyproject.toml')) : devNull} --rootdir=${path(project ?? setup ?? own[0])}` + cut;
  return foreign('conftest.py') ? cut : ''; // older versions of pytest run it without any settings beside it
}

/** Only commands the build can actually run. Reading settings never starts one. */
export function projectTests(cwd) {
  const detected = detectTestFramework(cwd);
  if (detected?.command) return detected;
  const file = join(cwd, 'package.json');
  const scripts = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).scripts : null;
  const script = scripts?.test;
  if (script == null || script === '' || /^echo "Error: no test specified" && exit 1$/.test(script)) return null;
  if (typeof script !== 'string' || !script.trim()) throw new Error('Invalid test script in package.json');
  // A lifecycle hook, shell expression or second command can report a different verdict.
  const runner = scripts.pretest || scripts.posttest ? undefined : /^([\w./-]+)(?:[ \t]+[\w./=-]+)*$/.exec(script.trim())?.[1];
  const nodeTests = /\bnode\s+[^;&|]*--test(?:\s|$)/.test(script);
  const framework = nodeTests ? 'node' : ['vitest', 'jest', 'mocha', 'pytest'].includes(runner) ? runner : null;
  return { command: 'npm test', framework, runner, wrapped: !runner || runner !== framework };
}

export function mergeCheck(cwd) {
  try { return { command: projectTests(cwd)?.command ?? null, timeoutSeconds: limit }; }
  catch { return { command: null, timeoutSeconds: limit, unreadable: true }; }
}
