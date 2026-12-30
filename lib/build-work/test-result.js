/** A test command may run several suites. A visible failure in any suite outweighs an empty or successful one. */
import { deriveTestsAttested, parseTestSummary } from '../test-bootstrap.js';

const empty = { parsed: false, test_count: 0, pass_rate: 0 };
export const unavailable = (condition, testRunProblem) => ({ testsAttested: 'no-signal', condition, testRunProblem, testSummary: empty });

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

// A wrapper can mix reporters or even exit successfully after a failing child. Only use
// evidence from another reporter to reject a run, never to manufacture a passing result.
function hasFailure(text) {
  return /^(?:#|ℹ) (?:fail|cancelled) [1-9]\d*\s*$|^\s*(?:not ok \d+\b|--- FAIL:|FAIL\s+\S|test result: FAILED\.|[1-9]\d* failing\b)/m.test(text) ||
    /^[ \t]*(?:Tests?|Test Suites?|Test Files):?[ \t]+.*\b[1-9]\d* failed\b/im.test(text) ||
    /^[= \t]*(?:\d+ (?:passed|skipped|xfailed|xpassed), )*[1-9]\d* (?:failed|errors?)\b/im.test(text);
}

function missingRunner(runner, text, error) {
  if (!runner || error?.status !== 127) return false;
  const match = /^(?:\/bin\/)?(?:ba)?sh: (?:line \d+: |\d+: )?([^:\n]+): (?:command )?not found\s*$/m.exec(text);
  return match?.[1] === runner;
}

function emptySuite(framework, text, error, summary) {
  if (summary.test_count) return false;
  if (!error && summary.parsed) return true;
  // An error exit needs an unambiguous empty-suite message from a known runner.
  // A single package in a larger failing command can print the same line.
  if (error) {
    if (framework === 'pytest' && error.status === 5) return /^(?:collected 0 items|no tests ran)$/i.test(text.trim());
    return error.status === 1 && ['jest', 'vitest', 'mocha'].includes(framework) &&
      /^no test(?: files?|s)? (?:ran|found|collected)(?:, exiting with code 1)?\.?$/i.test(text.trim());
  }
  return /^(?:no test(?: files?|s)? (?:ran|found|collected)|collected 0 items|0 tests? ran)\b/im.test(text.trim());
}

export function classify({ command, framework, runner }, output, error, timeout) {
  if (error?.code === 'BUILD_COMMAND_UNAVAILABLE') throw error;
  const text = String(output ?? '').replace(/\x1b\[[\d;]*m/g, '');
  const testSummary = framework === 'node' ? nodeSummary(text) : parseTestSummary(framework, text);
  const failed = testSummary.parsed && testSummary.test_count > 0 && deriveTestsAttested(testSummary) === 'failed';
  if (failed || hasFailure(text)) {
    return { testsAttested: 'failed', testSummary: failed ? testSummary : empty, testRunProblem: command + ' reported failures' };
  }
  if (error?.code === 'ETIMEDOUT') {
    const seconds = timeout / 1000;
    return { testsAttested: 'failed', condition: 'timeout', testSummary: empty,
      testRunProblem: 'The tests did not finish in ' + seconds + (seconds === 1 ? ' second' : ' seconds') + ' (' + command + ')' };
  }
  if (!error?.signal && !error?.code) {
    if (!testSummary.parsed && missingRunner(runner, text, error)) return unavailable('missing', command + ' or its test runner is not installed');
    if (emptySuite(framework, text, error, testSummary)) return unavailable('zero', command + ' ran zero tests');
  }
  if (error) {
    const why = error.signal ? 'stopped with signal ' + error.signal
      : typeof error.status === 'number' ? 'ended with exit code ' + error.status : 'could not run';
    return { testsAttested: 'failed', testSummary: empty, testRunProblem: command + ' ' + why + (testSummary.parsed ? ', although its tests passed' : '') };
  }
  if (!testSummary.parsed) return unavailable('unreadable', 'the output of ' + command + ' could not be read');
  return { testsAttested: 'passed', testSummary, testRunProblem: null };
}
