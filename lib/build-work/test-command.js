/** One command lookup for the build and the project settings page. No command is run here. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectTestFramework } from '../test-bootstrap.js';

export const limit = 120;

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
