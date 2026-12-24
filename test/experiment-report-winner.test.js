/** A12 F4: the experiment report names no winner for a tie, an unknown value, or when a side did not finish. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregate, render } from '../lib/experiment-report.js';

const run = (configLabel, cost, { completed = true, testsPass = 4 } = {}) => ({
  configLabel, metrics: { cost: { tokensIn: 1000, wallMs: 60000, ...cost }, outcome: { completed, testsPass } },
});
const winnersOf = (runs) => render(aggregate(runs, 'x')).split('## Winner per Metric')[1].split('## Caveats')[0];
const table = (runs) => render(aggregate(runs, 'x')).split('## Results')[1].split('## Winner per Metric')[0];

test('a real difference between finished sides still has its winner, in the list and in bold', () => {
  const runs = [run('model-a', { usd: 0.4 }), run('model-b', { usd: 0.1 })];
  assert.match(winnersOf(runs), /: model-b\n/);
  assert.match(table(runs), /\| model-b \|.*\*\*/);
  assert.doesNotMatch(table(runs), /\| model-a \|.*\*\*/);
});

test('a tie names no winner, whichever side stands first', () => {
  for (const order of [['model-a', 'model-b'], ['model-b', 'model-a']]) {
    const runs = order.map((label) => run(label, { usd: 0.2 }));
    assert.doesNotMatch(winnersOf(runs), /: model-[ab]\n/);
    assert.match(winnersOf(runs), /no winner \(tie between/);
    assert.doesNotMatch(table(runs), /\*\*/);
  }
});

test('a value unknown for one side names no winner and says whose', () => {
  const text = winnersOf([run('model-a', { usd: 0.4 }), run('model-b', {})]);
  assert.match(text, /no winner \(unknown for model-b\)/);
  assert.doesNotMatch(text, /: model-a\n/);
});

test('a side that did not finish all its runs leaves every metric without a winner', () => {
  const runs = [run('model-a', { usd: 0.1 }), run('model-b', { usd: 0.4 }), run('model-b', { usd: 0.4 }, { completed: false, testsPass: 0 })];
  assert.doesNotMatch(winnersOf(runs), /: model-[ab]\n/);
  assert.match(winnersOf(runs), /no winner \(model-b finished 1 of 2 runs\)/);
  assert.match(table(runs), /1\/2/);
  assert.doesNotMatch(table(runs), /\*\*/);
});

test('one side alone wins nothing', () => {
  assert.doesNotMatch(winnersOf([run('model-a', { usd: 0.1 })]), /: model-a\n/);
});

test('a sum with unpriced calls in it is not a lower price', () => {
  const text = winnersOf([run('model-a', { usd: 0.4 }), run('model-b', { usd: 0.1, usdIsLowerBound: true })]);
  assert.match(text, /no winner \(unknown for model-b\)/);
  assert.doesNotMatch(text, /cost.*: model-b\n/i);
});

test('a run without a history record wrote 0 tokens and 0 time: that is unknown, not the smallest', () => {
  const runs = [run('model-a', { usd: 0.4 }), run('model-b', { usd: 0.4, tokensIn: 0, wallMs: 0 })];
  assert.doesNotMatch(winnersOf(runs), /: model-b\n/);
  assert.match(winnersOf(runs), /no winner \(unknown for model-b\)/);
});

test('every value carries the number of runs behind it', () => {
  const { configs: [side] } = aggregate([run('model-a', { usd: 0.4 }), run('model-a', {})], 'x');
  assert.deepEqual(side.metrics['cost.usd'], { median: 0.4, min: 0.4, max: 0.4, n: 1 });
});
