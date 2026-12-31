/** Detect the command shown in Settings and run it once against a saved private revision.
 * A command that exited successfully without reporting test verdicts proves nothing. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { classify, unavailable } from './test-result.js';
import { beforeChecks, dropCheckOutput } from './check-output.js';
import { runCheckedCommand } from './commands.js';
import { gitEnvironment } from './git.js';
import { limit, ownSettings, projectTests } from './test-command.js';
import { WorkHeld } from './held.js';
import { checkpoint } from './record.js';
import { requireClean } from './seal.js';
import { withSlot, withTestSlot } from './test-slot.js';

const optionsTimeout = () => (process.env.NODE_ENV === 'test' && Number(process.env.COMPOSE_SHIP_TEST_TIMEOUT_MS)) || limit * 1000;
function options(cwd, slot) {
  const env = gitEnvironment();
  delete env.NODE_TEST_CONTEXT; // A child project runs an independent suite, including in a Node test of Compose.
  return { cwd, env, encoding: 'utf8', timeout: optionsTimeout(), stdio: 'pipe', maxBuffer: 16 * 1024 * 1024, ...withSlot(slot, env) };
}

// npx would otherwise offer to fetch a different runner. Include hoisted workspace packages.
function hasRunner(cwd, runner) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'node_modules', '.bin', runner))) return true;
    if (existsSync(join(dir, '.git')) || dir === dirname(dir)) return false;
  }
}

/** The test command of this checkout, or why there is none to run. */
function testsOf(cwd) {
  let tests;
  try { tests = projectTests(cwd); }
  catch { return { command: null, ...unavailable('unreadable', 'the project test settings could not be read') }; }
  if (!tests) return { command: null, ...unavailable('no-command', 'the project has no test command') };
  const { command } = tests;
  if (command.startsWith('npx ') && !hasRunner(cwd, tests.runner))
    return { command, ...unavailable('missing', tests.runner + ' is not installed in this project') };
  return { tests, command };
}

function runTests(cwd, slot) {
  const { tests, ...found } = testsOf(cwd);
  if (!tests) return found;
  const { command } = tests;
  let output, error;
  try { output = runCheckedCommand(command + (command === 'npm test' ? '' : ownSettings(tests.framework, cwd)) + ' 2>&1', options(cwd, slot)); }
  catch (caught) { error = caught; output = caught.stdout; }
  return { command, ...classify(tests, output, error, optionsTimeout()) };
}

/**
 * The test runs after hooks and after returning borrowed documents. Persist only a proof of the exact clean checkout. Where tests
 * need a slot of this computer, the wait for it comes first and is no part of the time limit of the check.
 */
export async function testRevision(work, revision, commands = [], { signal, say } = {}) {
  requireClean(work, revision.commit);
  const run = (slot, requireSlot) => checksOn(work, revision, commands, slot, requireSlot);
  const proof = testsOf(work.cwd).tests || commands?.length ? await withTestSlot({ work, project: work.project, signal, say }, run) : run(null);
  const testProof = { commit: revision.commit, tree: revision.tree, at: new Date().toISOString(), ...proof };
  checkpoint(work, work.phase, { testProof });
  return testProof;
}

function checksOn(work, { commit }, commands, slot, requireSlot) {
  requireClean(work, commit); // the wait may have been long
  const before = beforeChecks(work);
  let proof;
  try {
    proof = runTests(work.cwd, slot);
    if (proof.testsAttested !== 'failed') runExtraChecks(work.cwd, commands, proof, slot, requireSlot);
  } finally { dropCheckOutput(work, before); }
  requireClean(work, commit);
  const previous = work.testProof;
  if (proof.testsAttested === 'no-signal' && ((previous?.commit === commit && previous.testsAttested === 'failed') ||
      (!previous && work.seal?.commit === commit && work.ready?.testsAttested === 'failed'))) {
    throw new WorkHeld('The previous test failed on this revision. On retry, ' + proof.testRunProblem +
      '. Nothing was merged. Restore the test setup and retry until the tests pass.', { hold: { kind: 'checks' } });
  }
  return proof;
}

export function requireNoFailure(proof, cwd) {
  if (proof?.testsAttested !== 'failed') return;
  if (proof.condition === 'timeout') {
    throw new WorkHeld(proof.testRunProblem + '. Nothing was merged. The saved copy is in ' + cwd +
      '. Run the full suite there and review the result before any manual Git merge.', { hold: { kind: 'checks', timedOut: true } });
  }
  throw new WorkHeld('Tests failed. ' + (proof.testRunProblem ?? 'The work is saved privately') + '.' + missingModules(cwd) +
    ' Nothing was merged. Correct the cause in the private copy and retry integration, or start the build again.', { hold: { kind: 'checks' } });
}

// An extra required check is never satisfied by a waiver for the test suite.
function runExtraChecks(cwd, commands, proof, slot, requireSlot = () => {}) {
  for (const command of commands ?? []) {
    if (command === proof.command && proof.testsAttested === 'passed') continue;
    if (command === proof.command) throw new WorkHeld('The required check could not be verified: ' + proof.testRunProblem +
      '. Nothing was merged. Fix the required check and retry.', { hold: { kind: 'checks' } });
    requireSlot();
    try { runCheckedCommand(command + ' 2>&1', options(cwd, slot)); }
    catch (error) {
      if (error.code === 'BUILD_COMMAND_UNAVAILABLE') throw error;
      const how = [126, 127].includes(error.status) ? 'is not installed on this machine'
        : typeof error.status === 'number' ? 'ended with exit code ' + error.status : 'could not finish within ' + limit + ' seconds';
      const last = String(error.stdout ?? '').trim().split('\n').at(-1).slice(0, 300);
      throw new WorkHeld('The check “' + command + '” ' + how + ' on the combined project.' + (last && ' It said: ' + last + '.') +
        missingModules(cwd) + ' Nothing was merged. Correct the cause and merge again, or start the build again.', { hold: { kind: 'checks' }, cause: error });
    }
  }
}

function missingModules(cwd) {
  const file = join(cwd, 'package.json');
  if (!existsSync(file) || existsSync(join(cwd, 'node_modules'))) return '';
  const { dependencies, devDependencies } = JSON.parse(readFileSync(file, 'utf8'));
  return Object.keys({ ...dependencies, ...devDependencies }).length ? ' The packages are not installed there: install them in ' + cwd + ' first.' : '';
}

/** Direct check for callers inspecting a combination, independent of an active build. */
export function checkCombination({ cwd }, commands = []) {
  const proof = runTests(cwd);
  requireNoFailure(proof, cwd);
  runExtraChecks(cwd, commands, proof);
  return { testsAttested: proof.testsAttested, testRunProblem: proof.testRunProblem };
}
