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

// A direct runner owns its summary. The application under test may print words such as
// "3 failed login attempts". Keep all verdict rows so that a later failure still wins.
function verdictRows(framework, text) {
  const row = {
    node: /^(?:#|ℹ) (?:pass|fail|cancelled) \d+\s*$/,
    vitest: /^\s*(?:Tests|Test Files)\s+\d+\s+/,
    jest: /^\s*(?:Tests|Test Suites):\s+\d+\s+/,
    pytest: /^[= \t]*\d+ (?:passed|failed|errors?|skipped|xfailed|xpassed|deselected|warnings?)\b(?:, .*)?(?: in [\d.]+s.*)?[= \t]*$/,
    mocha: /^\s*\d+ (?:passing|failing|pending)(?: \([^)]+\))?\s*$/,
    'go-test': /^\s*--- (?:PASS|FAIL):/,
    'cargo-test': /^\s*test result:/,
  }[framework];
  return row ? text.split(/\r?\n/).filter(line => row.test(line)).join('\n') : text;
}

function emptySuite(framework, text, error, summary) {
  if (summary.test_count) return false;
  if (!error && summary.parsed) return true;
  // Allow the runner's own header or footer alongside the empty diagnostic.
  // The same words in a workspace script do not explain an error exit.
  if (error) {
    const output = text.trim().replace(/^> [^\n]+\n> [^\n]+\n/, '').trim();
    if (framework === 'pytest' && error.status === 5) {
      return /^(?:collected 0 items|no tests ran)$/i.test(output) || /^[= \t]*no tests ran in [\d.]+s[= \t]*$/im.test(output);
    }
    if (error.status !== 1 || !['jest', 'vitest', 'mocha'].includes(framework)) return false;
    const emptyLine = /^no test(?: files?|s)? (?:ran|found|collected)(?:, exiting with code 1)?\.?$/i;
    if (emptyLine.test(output)) return true;
    const banner = (framework === 'vitest' && /^\s*RUN\s+v\d+/m.test(output)) ||
      (framework === 'jest' && /^Run with .*--passWithNoTests/m.test(output));
    return banner && output.split(/\r?\n/).some(line => emptyLine.test(line.trim()));
  }
  return /^(?:no test(?: files?|s)? (?:ran|found|collected)|collected 0 items|0 tests? ran)\b/im.test(text.trim());
}

export function classify({ command, framework, runner, wrapped }, output, error, timeout) {
  if (error?.code === 'BUILD_COMMAND_UNAVAILABLE') throw error;
  const text = String(output ?? '').replace(/\x1b\[[\d;]*m/g, '');
  const report = wrapped ? text : verdictRows(framework, text);
  const testSummary = framework === 'node' ? nodeSummary(report) : parseTestSummary(framework, report);
  const failed = testSummary.parsed && testSummary.test_count > 0 && deriveTestsAttested(testSummary) === 'failed';
  // Only a confirmed successful direct run can distinguish application logs from failures.
  if (failed || hasFailure(!error && testSummary.parsed ? report : text)) {
    return { testsAttested: 'failed', testSummary: failed ? testSummary : empty, testRunProblem: command + ' reported failures' };
  }
  if (error?.code === 'ETIMEDOUT') {
    const seconds = timeout / 1000;
    return { testsAttested: 'failed', condition: 'timeout', testSummary: empty,
      testRunProblem: 'The tests did not finish in ' + seconds + (seconds === 1 ? ' second' : ' seconds') + ' (' + command + ')' };
  }
  if (!error?.signal && !error?.code) {
    if (!testSummary.parsed && missingRunner(runner, text, error)) return unavailable('missing', command + ' or its test runner is not installed');
    if (emptySuite(wrapped ? null : framework, text, error, testSummary)) return unavailable('zero', command + ' ran zero tests');
  }
  if (error) {
    const why = error.signal ? 'stopped with signal ' + error.signal
      : typeof error.status === 'number' ? 'ended with exit code ' + error.status : 'could not run';
    return { testsAttested: 'failed', testSummary: empty, testRunProblem: command + ' ' + why + (testSummary.parsed ? ', although its tests passed' : '') };
  }
  if (!testSummary.parsed) return unavailable('unreadable', 'the output of ' + command + ' could not be read');
  return { testsAttested: 'passed', testSummary, testRunProblem: null };
}
