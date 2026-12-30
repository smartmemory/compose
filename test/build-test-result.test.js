/** Reporter boundaries for delivery. The companion build-merge-tests suite executes real projects. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { classify } from '../lib/build-work/test-result.js';
import { projectTests } from '../lib/build-work/test-command.js';
import { project, put } from './helpers/build-work.js';

const classifyRun = (framework, output, failure) =>
  classify({ framework, command: 'project tests', runner: framework ?? 'run-tests' }, output, failure, 120000);

// Captured with Vitest 4.1.12 and pytest 9.0.3. Remove terminal color, normalize only the local paths and spacing.
const reports = JSON.parse(readFileSync(new URL('./fixtures/reporter-output.json', import.meta.url), 'utf8'));
for (const [name, runner, status] of [['vit-empty', 'vitest', 1], ['py-empty', 'pytest', 5]]) {
  test(runner + ' recognizes a full empty run and does not grant a pass', () => {
    const output = reports[name].join('\n');
    const result = classifyRun(runner, output, { status });
    assert.equal(result.testsAttested, 'no-signal');
    assert.equal(result.condition, 'zero');
    assert.equal(classifyRun(null, output, { status }).testsAttested, 'failed');
    assert.equal(classifyRun(runner, output + '\nTests: 1 failed', { status }).testsAttested, 'failed');
  });
}

test('a real Vitest summary distinguishes application logging from failed tests', () => {
  const output = reports['vit-log'].join('\n');
  const result = classifyRun('vitest', output);
  assert.equal(result.testsAttested, 'passed');
  assert.equal(result.testSummary.test_count, 1);
  assert.equal(classifyRun('vitest', output, { status: 1 }).testsAttested, 'failed');
  assert.equal(classifyRun(null, output).testsAttested, 'failed');
});

for (const [framework, output] of [
  ['pytest', '1 error while parsing row 3, skipped\n===== 12 passed in 0.31s ====='],
  ['jest', '1 failed job requeued\nTests:       12 passed, 12 total'],
  ['node', 'not ok 1 - inner fixture\n2 failing checks were retried\n# pass 12\n# fail 0\n# cancelled 0'],
  ['mocha', '2 failing checks were retried\n  12 passing (34ms)'],
]) test(framework + ' uses the runner verdict when a test prints an error message', () => {
  const result = classifyRun(framework, output);
  assert.equal(result.testsAttested, 'passed');
  assert.equal(result.testSummary.test_count, 12);
  assert.equal(classifyRun(null, output).testsAttested, 'failed');
});

test('only a single test command can distinguish its own output from logs', t => {
  const root = project(t);
  const outcome = scripts => {
    put(root, 'package.json', JSON.stringify({ scripts }));
    return classify(projectTests(root), reports['vit-log'].join('\n'), undefined, 120000).testsAttested;
  };
  assert.equal(outcome({ test: 'vitest run' }), 'passed');
  for (const scripts of [{ test: 'vitest run && npm test --workspaces' }, { test: 'vitest run', pretest: 'node check' },
    { test: 'vitest run', posttest: 'node check' }, { test: 'vitest run\nnode check' }, { test: 'node vitest-helper.js' }]) {
    assert.equal(outcome(scripts), 'failed', JSON.stringify(scripts));
  }
});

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
