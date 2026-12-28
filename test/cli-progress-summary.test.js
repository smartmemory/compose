import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';

import { buildFailureLine, CliProgress } from '../lib/cli-progress.js';

test('the terminal preserves the failure explanation and hides private values', () => {
  assert.equal(buildFailureLine('No reply, password=test-only-777'), 'Build failed: No reply, password=***');
});

function fixture(t, isTTY = false) {
  let now = 1000;
  let output = '';
  t.mock.method(Date, 'now', () => now);
  const stream = new Writable({
    write(chunk, _encoding, done) {
      output += chunk.toString();
      done();
    },
  });
  stream.isTTY = isTTY;
  stream.columns = 120;
  const progress = new CliProgress({ stream });
  t.after(() => progress.finish());
  return { progress, at: (time) => { now = time; }, output: () => output };
}

test('a workflow that left its item open says REVIEW instead of OK', t => {
  const { progress, output } = fixture(t);
  progress.finish({ status: 'complete', completionHeld: true });
  assert.match(output(), /result: REVIEW/);
  assert.doesNotMatch(output(), /result: OK/);
});

function finishThreeSteps(t, isTTY) {
  const { progress, at, output } = fixture(t, isTTY);

  progress.stepStart(1, 3, 'plan');
  at(13000); // 13000 - 1000 = 12000 ms = 12.0s
  progress.stepDone('plan');

  progress.stepStart(2, 3, 'execute');
  at(53000); // first attempt: 53000 - 13000 = 40000 ms
  progress.stepDone('execute', 'failed');
  progress.retry('build', 'execute', 'codex');
  progress.stepStart(2, 3, 'execute');
  at(108500); // 108500 - 53000 = 55500 ms; 40.0s + 55.5s = 1m35.5s
  progress.stepDone('execute');

  progress.stepStart(3, 3, 'review');
  at(138700); // 138700 - 108500 = 30200 ms = 30.2s
  progress.stepDone('review', 'failed');
  // Wall time: 138700 - 1000 = 137700 ms = 2m17.7s. Retries: 0 + 1 + 0 = 1.
  // Usage: 12,345 tokens and $0.42 from execute alone.
  // Feed usage through the same entry point used by the build accumulator.
  progress.recordUsage('execute', { tokens: 12345, costUsd: 0.42 });
  progress.finish();
  return output();
}

test('finish prints one table with each final status, duration and retry count', (t) => {
  const output = finishThreeSteps(t);
  assert.equal((output.match(/Build summary/g) ?? []).length, 1);
  assert.match(output, /^\s*plan\s+ok\s+12\.0s\s+0\s+n\/a\s+n\/a$/m);
  assert.match(output, /^\s*execute\s+ok\s+1m35\.5s\s+1\s+12,345\s+\$0\.42$/m);
  assert.match(output, /^\s*review\s+failed\s+30\.2s\s+0\s+n\/a\s+n\/a$/m);
});

test('totals show elapsed wall time, summed retries and available usage, and fail on a failed step', (t) => {
  assert.match(finishThreeSteps(t), /wall time: 2m17\.7s\s+retries: 1\s+tokens: 12,345\s+cost: \$0\.42\s+result: FAILED/);
});

for (const other of ['plan', 'execute']) {
  test('one unpriced observation in ' + other + ' prevents a partial total', t => {
    const { progress, output } = fixture(t);
    for (const id of ['plan', 'execute']) {
      progress.stepStart(1, 2, id);
      progress.stepDone(id);
    }
    progress.recordUsage('plan', { tokens: 1000, costUsd: 0.42 });
    progress.recordUsage(other, { tokens: 300 });
    progress.finish();
    assert.match(output(), /tokens: 1,300\s+cost: n\/a/);
    assert.match(output(), new RegExp(other + ' .*n/a$', 'm'));
  });
}

test('a missing earlier price overrides known prices in this invocation', t => {
  const { progress, output } = fixture(t);
  progress.stepStart(1, 1, 'plan');
  progress.recordUsage('plan', { tokens: 100, costUsd: 0 });
  progress.stepDone('plan');
  progress.finish({ usage: { tokens: 300, costUsd: undefined } });
  assert.match(output(), /plan\s+ok.*\$0\.00/);
  assert.match(output(), /tokens: 300\s+cost: n\/a/);
});

test('unavailable build cost is n/a with one debug warning and no zero cost', (t) => {
  const { progress, at, output } = fixture(t);
  progress.stepStart(1, 1, 'plan');
  at(13000); // 13000 - 1000 = 12.0s, zero retries and no usage
  progress.stepDone('plan');
  progress.finish();
  progress.finish();
  assert.match(output(), /wall time: 12\.0s\s+retries: 0\s+tokens: n\/a\s+cost: n\/a\s+result: OK/);
  assert.equal((output().match(/\[debug\] WARNING: .*cost/g) ?? []).length, 1);
  assert.doesNotMatch(output(), /\$0\.00/);
});

test('piped progress is plain text and TTY output can style the summary', (t) => {
  const plain = finishThreeSteps(t);
  assert.doesNotMatch(plain, /\x1b/);
  const tty = finishThreeSteps(t, true);
  assert.match(tty.slice(tty.indexOf('Build summary')), /\x1b\[/);
});

test('build totals use the accumulator when present and wall time includes time between steps', (t) => {
  const { progress, at, output } = fixture(t);
  progress.stepStart(1, 2, 'plan');
  at(13000); // 12.0s in plan
  progress.stepDone('plan');
  at(18000); // 5.0s outside steps
  progress.stepStart(2, 2, 'execute', { retries: 2 });
  at(19500); // 1.5s in execute; 12.0 + 5.0 + 1.5 = 18.5s wall time
  progress.stepDone('execute');
  progress.recordUsage('execute', { tokens: 345, costUsd: 0.02 });
  // The owner also has 1,000 tokens and $0.40 from prior work.
  // 345 + 1,000 = 1,345 tokens; $0.02 + $0.40 = $0.42.
  progress.finish({ status: 'failed', usage: { tokens: 1345, costUsd: 0.42 } });
  assert.match(output(), /^\s*execute\s+ok\s+1\.5s\s+2\s+345\s+\$0\.02$/m);
  assert.match(output(), /wall time: 18\.5s\s+retries: 2\s+tokens: 1,345\s+cost: \$0\.42\s+result: FAILED/);
});

// Over is over, with its real ending: a person who said no, or who pressed Ctrl+C, sees no failure.
for (const [status, word] of [['killed', 'KILLED'], ['aborted', 'STOPPED'], ['failed', 'FAILED']]) {
  test(`a build that ended as ${status} is summed up as ${word}`, (t) => {
    const { progress, output } = fixture(t);
    progress.stepStart(1, 1, 'design_gate');
    progress.finish({ status });
    assert.match(output(), new RegExp(`result: ${word}\\b`));
  });
}

test('Ctrl+C while an agent works is summed up as stopped', (t) => {
  const was = { isTTY: process.stdin.isTTY, setRawMode: process.stdin.setRawMode };
  Object.assign(process.stdin, { isTTY: true, setRawMode() { return process.stdin; } });
  const exit = t.mock.method(process, 'exit', () => {});
  const { progress, output } = fixture(t, true);
  progress.stepStart(1, 1, 'reproduce');
  process.stdin.emit('data', '\x03');
  Object.assign(process.stdin, was);
  assert.deepEqual(exit.mock.calls.map((c) => c.arguments), [[130]]);
  assert.match(output(), /result: STOPPED/);
});

test('only a build that takes keys names them: in the terminal of the server Ctrl+C aborts no build', () => {
  for (const [keys, named] of [[true, true], [false, false]]) {
    let output = '';
    const stream = Object.assign(new Writable({ write(chunk, _encoding, done) { output += chunk; done(); } }), { isTTY: true, columns: 120 });
    const progress = new CliProgress({ stream, keys });
    progress.stepStart(1, 1, 'reproduce');
    progress.toolUse('Read', 'sum.js');
    progress.finish();
    assert.match(output, /Read/);
    assert.equal(/abort/.test(output), named);
  }
});
