/** Detect the command shown in Settings and run it once against a saved private revision.
 * A command that exited successfully without reporting test verdicts proves nothing. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { deriveTestsAttested, parseTestSummary } from '../test-bootstrap.js';
import { beforeChecks, dropCheckOutput } from './check-output.js';
import { runCheckedCommand } from './commands.js';
import { gitEnvironment } from './git.js';
import { limit, projectTests } from './test-command.js';
import { WorkHeld } from './held.js';
import { checkpoint } from './record.js';
import { requireClean } from './seal.js';

const empty = { parsed: false, test_count: 0, pass_rate: 0 };
const unavailable = (condition, testRunProblem) => ({ testsAttested: 'no-signal', condition, testRunProblem, testSummary: empty });

// Node emits TAP at a pipe and a spec summary in some shells. A zero or skipped suite is not a pass.
function nodeSummary(out) {
  const counts = { pass: [], fail: [], cancelled: [] };
  for (const [, key, n] of out.matchAll(/^(?:#|ℹ) (pass|fail|cancelled) (\d+)[ \t]*\r?$/gm)) counts[key].push(Number(n));
  const total = numbers => numbers.reduce((a, b) => a + b, 0);
  const passed = total(counts.pass);
  const failed = total(counts.fail) + total(counts.cancelled);
  if (!Number.isSafeInteger(passed + failed)) return empty;
  // Incomplete output never proves a pass. A visible failure still counts.
  if (!failed && (!counts.pass.length || counts.pass.length !== counts.fail.length || counts.pass.length !== counts.cancelled.length)) return empty;
  return { parsed: true, test_count: passed + failed, pass_rate: Math.floor(100 * passed / (passed + failed || 1)) };
}

/** Preserve a failed exit or failed test even when the other reports success. */
function classify({ command, framework }, output, error) {
  const text = String(output ?? '').replace(/\x1b\[[\d;]*m/g, '');
  const testSummary = framework === 'node' ? nodeSummary(text) : parseTestSummary(framework, text);
  const failed = testSummary.parsed && testSummary.test_count > 0 && deriveTestsAttested(testSummary) === 'failed';
  if (failed) return { testsAttested: 'failed', testSummary, testRunProblem: command + ' reported failures' };
  if (error?.code === 'BUILD_COMMAND_UNAVAILABLE') throw error;
  if (error && [126, 127].includes(error.status) && !testSummary.parsed) return unavailable('missing', command + ' or its test runner is not installed');
  if (!testSummary.test_count && ((framework === 'pytest' && error?.status === 5) ||
      (!error && testSummary.parsed) || ((!error || error.status === 1) &&
        /^(?:no test(?: files?|s)? (?:ran|found|collected)|collected 0 items|0 tests? ran)\b/im.test(text.trim())))) {
    return unavailable('zero', command + ' ran zero tests');
  }
  if (error) {
    const why = error.code === 'ETIMEDOUT' ? 'timed out after ' + optionsTimeout() / 1000 + ' seconds'
      : error.signal ? 'stopped with signal ' + error.signal
      : typeof error.status === 'number' ? 'ended with exit code ' + error.status : 'could not run';
    return { testsAttested: 'failed', testSummary: empty, testRunProblem: command + ' ' + why + (testSummary.parsed ? ', although its tests passed' : '') };
  }
  if (!testSummary.parsed) return unavailable('unreadable', 'the output of ' + command + ' could not be read');
  return { testsAttested: 'passed', testSummary, testRunProblem: null };
}

const optionsTimeout = () => (process.env.NODE_ENV === 'test' && Number(process.env.COMPOSE_SHIP_TEST_TIMEOUT_MS)) || limit * 1000;
function options(cwd) {
  const env = gitEnvironment();
  delete env.NODE_TEST_CONTEXT; // A child project runs an independent suite, including in a Node test of Compose.
  return { cwd, env, encoding: 'utf8', timeout: optionsTimeout(), stdio: 'pipe', maxBuffer: 16 * 1024 * 1024 };
}

// npx would otherwise offer to fetch a different runner. Include hoisted workspace packages.
function hasRunner(cwd, runner) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'node_modules', '.bin', runner))) return true;
    if (existsSync(join(dir, '.git')) || dir === dirname(dir)) return false;
  }
}

function runTests(cwd) {
  let tests;
  try { tests = projectTests(cwd); }
  catch { return { command: null, ...unavailable('unreadable', 'the project test settings could not be read') }; }
  if (!tests) return { command: null, ...unavailable('no-command', 'the project has no test command') };
  const { command } = tests;
  if (command.startsWith('npx ') && !hasRunner(cwd, tests.runner))
    return { command, ...unavailable('missing', tests.runner + ' is not installed in this project') };
  let output, error;
  try { output = runCheckedCommand(command + ' 2>&1', options(cwd)); }
  catch (caught) { error = caught; output = caught.stdout; }
  return { command, ...classify(tests, output, error) };
}

/** The test runs after hooks and after returning borrowed documents. Persist only a proof of the exact clean checkout. */
export function testRevision(work, { commit, tree }, commands = []) {
  requireClean(work, commit);
  const before = beforeChecks(work);
  let proof;
  try {
    proof = runTests(work.cwd);
    if (proof.testsAttested !== 'failed') runExtraChecks(work.cwd, commands, proof);
  } finally { dropCheckOutput(work, before); }
  requireClean(work, commit);
  const previous = work.testProof;
  if (proof.testsAttested === 'no-signal' && ((previous?.commit === commit && previous.testsAttested === 'failed') ||
      (!previous && work.seal?.commit === commit && work.ready?.testsAttested === 'failed'))) {
    throw new WorkHeld('The previous test failed on this revision. On retry, ' + proof.testRunProblem +
      '. Nothing was merged. Restore the test setup and retry until the tests pass.', { hold: { kind: 'checks' } });
  }
  const testProof = { commit, tree, at: new Date().toISOString(), ...proof };
  checkpoint(work, work.phase, { testProof });
  return testProof;
}

export function requireNoFailure(proof, cwd) {
  if (proof.testsAttested !== 'failed') return;
  throw new WorkHeld('Tests failed. ' + proof.testRunProblem + '.' + missingModules(cwd) +
    ' Nothing was merged. Correct the cause in the private copy and merge again, or start the build again.', { hold: { kind: 'checks' } });
}

// An extra required check is never satisfied by a waiver for the test suite.
function runExtraChecks(cwd, commands, proof) {
  for (const command of commands ?? []) {
    if (command === proof.command && proof.testsAttested === 'passed') continue;
    if (command === proof.command) throw new WorkHeld('The required check could not be verified: ' + proof.testRunProblem +
      '. Nothing was merged. Fix the required check and retry.', { hold: { kind: 'checks' } });
    try { runCheckedCommand(command + ' 2>&1', options(cwd)); }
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
