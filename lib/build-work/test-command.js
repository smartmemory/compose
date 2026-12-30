/** One command lookup for the build and the project settings page. No command is run here. */
import { existsSync, readFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { detectTestFramework } from '../test-bootstrap.js';

export const limit = 120;

const PYTEST_SETTINGS = { 'pytest.ini': /^/, '.pytest.ini': /^/, 'pytest.toml': /^/, '.pytest.toml': /^/,
  'pyproject.toml': /^\s*\[+\s*tool\s*\.\s*pytest/m, 'tox.ini': /^\[pytest\]/m, 'setup.cfg': /^\[tool:pytest\]/m };

const MOCHA_SETTINGS = ['.mocharc.cjs', '.mocharc.js', '.mocharc.yaml', '.mocharc.yml', '.mocharc.jsonc', '.mocharc.json'];

/** The nearest folder that `has` it, from the project up to the top of its repository. */
function inRepository(cwd, has) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (has(dir)) return dir;
    if (existsSync(join(dir, '.git')) || dir === dirname(dir)) return null;
  }
}

/**
 * pytest and mocha search every folder up to the root for their settings, and those can run code and leave out tests. Where the
 * repository of the project has none, those of a stranger above it would decide. These options end that search.
 */
export function ownSettings(framework, cwd) {
  const holds = (...names) => inRepository(cwd, dir => names.some(name => existsSync(join(dir, name))));
  if (framework === 'mocha') return (holds(...MOCHA_SETTINGS) ? '' : ' --no-config') + (holds('package.json') ? '' : ' --no-package');
  if (framework !== 'pytest' || inRepository(cwd, dir => Object.entries(PYTEST_SETTINGS)
    .some(([name, section]) => existsSync(join(dir, name)) && section.test(readFileSync(join(dir, name), 'utf8'))))) return '';
  const root = relative(cwd, holds('setup.py') ?? cwd) || '.'; // the one pytest itself takes, but only inside the repository
  return ` -c ${devNull} --rootdir=${root} --confcutdir=${root}`;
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
