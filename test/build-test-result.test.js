/** Reporter boundaries for delivery. The companion build-merge-tests suite executes real projects. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify } from '../lib/build-work/test-result.js';

const classifyRun = (framework, output, failure) =>
  classify({ framework, command: 'project tests', runner: framework ?? 'run-tests' }, output, failure, 120000);

for (const [name, framework, text] of [
  ['two Jest projects', 'jest', 'Tests: 2 passed, 2 total\nTests: 1 failed, 1 total'],
  ['a Vitest file failure', 'vitest', 'Tests 2 passed (2)\nTest Files 1 failed | 1 passed (2)'],
  ['a canceled TAP suite', null, '# pass 1\n# fail 0\n# cancelled 1'],
  ['a workspace failure', null, 'No tests found\nTests: 1 failed'],
  ['a Mocha failure', null, '  1 passing\n  1 failing'],
  ['another pytest summary', 'pytest', '2 passed in 0.2s\n=== 3 passed, 1 error in 0.2s ==='],
  ['a Go failure', null, '--- FAIL: TestExample (0.00s)'],
  ['a Rust failure', null, 'test result: FAILED. 1 passed; 1 failed;'],
]) test(name + ' overrides a successful exit and a later missing command', () => {
  for (const failure of [undefined, { status: 1 }, { status: 127 }]) {
    const result = classifyRun(framework, text, failure);
    assert.equal(result.testsAttested, 'failed');
    assert.notEqual(result.testSummary.pass_rate, 100);
  }
});

test('only a direct, recognized empty run can explain an unsuccessful exit', () => {
  for (const [framework, message, status] of [['vitest', 'No test files found, exiting with code 1', 1],
    ['jest', 'No tests found, exiting with code 1', 1], ['pytest', 'collected 0 items', 5]]) {
    assert.equal(classifyRun(framework, message, { status }).condition, 'zero');
    assert.equal(classifyRun(null, message, { status }).testsAttested, 'failed');
    assert.equal(classifyRun(framework, message, { status, code: 'ETIMEDOUT' }).testsAttested, 'failed');
    assert.equal(classifyRun(framework, message, { status, signal: 'SIGTERM' }).testsAttested, 'failed');
  }
});

test('an empty-suite diagnostic cannot explain other output on an error exit', () => {
  for (const [framework, diagnostic, status] of [['jest', 'No tests found', 1],
    ['vitest', 'No test files found, exiting with code 1', 1], ['pytest', 'collected 0 items', 5]]) {
    for (const output of [diagnostic + '\nDatabase unavailable', 'Compilation aborted\n' + diagnostic,
      diagnostic + ' but the next package failed to load']) {
      assert.equal(classifyRun(framework, output, { status }).testsAttested, 'failed', output);
    }
  }
});

test('a timeout with no visible failure explains the limit even after partial results', () => {
  const result = classifyRun('vitest', 'Tests 2 passed (2)', { code: 'ETIMEDOUT', signal: 'SIGTERM' });
  assert.equal(result.testsAttested, 'failed');
  assert.equal(result.condition, 'timeout');
  assert.match(result.testRunProblem, /the tests did not finish in 120 seconds/i);
  assert.doesNotMatch(result.testRunProblem, /passed|tests failed/i);
});

test('a missing command must match the direct runner and a real shell diagnostic', () => {
  for (const text of ['sh: run-tests: command not found', '/bin/sh: 1: run-tests: not found']) {
    assert.equal(classifyRun(null, text, { status: 127 }).condition, 'missing');
    assert.equal(classifyRun(null, text, { status: 126 }).testsAttested, 'failed');
  }
  for (const text of ['', 'No tests found', 'sh: another-command: command not found']) {
    assert.equal(classifyRun(null, text, { status: 127 }).testsAttested, 'failed');
  }
});

test('successful totals and test names containing failure words remain valid', () => {
  const report = 'ok 1 - No tests found when filters match nothing\nok 2 - 1 failed retry\n# pass 2\n# fail 0\n# cancelled 0';
  assert.equal(classifyRun('node', report).testsAttested, 'passed');
  assert.equal(classifyRun('vitest', 'Tests 0 failed | 12 passed (12)').testsAttested, 'passed');
  assert.equal(classifyRun(null, report).testsAttested, 'no-signal');
});
