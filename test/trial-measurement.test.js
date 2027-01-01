// What a correction trial reports: only its own time, only what could be read, only work nobody had done before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { trialProject } from './helpers/trial-history.js';

const counts = ({ offered, used, known, recurred, unknown, retries, unmatched, spentUsd, costUnknown }) =>
  ({ offered, used, known, recurred, unknown, retries, unmatched, spentUsd, costUnknown });

/** An approved trial of the second text, with one comparable build. */
async function approved(t) {
  const p = await trialProject(t);
  const { first, second } = await p.ready();
  await p.propose(second);
  await p.decide('approve');
  const uses = second.revisionId;
  await p.build('F3', ['complete'], { uses });
  return { p, first, second, uses };
}

test('a replaced trial keeps the results it had when it was replaced', async t => {
  const { p, second, uses } = await approved(t);
  await p.propose(second, { correction:'Name both words.' });
  const [, before] = (await p.saved()).trials;
  assert.equal(before.state, 'replaced');
  assert.equal(before.measurement.known, 1, JSON.stringify(before.measurement));
  await p.build('F4', ['complete'], { uses });
  const [, after] = (await p.saved()).trials;
  assert.deepEqual(after.measurement, before.measurement);
  assert.equal(after.measurement.spentUsd, 2);
});

test('a trial approved a second time and then replaced keeps what it measured since', async t => {
  const { p, second, uses } = await approved(t);
  await p.decide('retire');
  await p.decide('reopen');
  await p.decide('approve');
  await p.build('F4', ['complete'], { uses });
  await p.propose(second, { correction:'Name both words.' });
  const [, trial] = (await p.saved()).trials;
  assert.equal(trial.state, 'replaced');
  assert.deepEqual(trial.measurement.rows.map(r => r.reason), ['Comparable work']);
});

test('an incomplete lesson history gives no numbers, never zero runs and zero cost', async t => {
  const { p } = await approved(t);
  assert.equal((await p.saved()).trials[0].measurement.spentUsd, 2);
  writeFileSync(join(p.store, 'broken.json'), '{');
  const base = await p.saved();
  assert.equal(base.incomplete, true);
  const [trial] = base.trials;
  assert.equal(trial.measurement, null);
  assert.ok(!trial.allowed.includes('keep'));
  assert.match(trial.hold, /incomplete/);
});

test('a feature that was built before is not new work, whether or not the retry was recorded', async t => {
  const p = await trialProject(t);
  const { second } = await p.ready();
  const uses = second.revisionId;
  await p.build('F3', ['complete'], { uses }); // after the baseline, before the approval
  await p.propose(second);
  await p.decide('approve');
  await p.build('F3', ['complete'], { uses });
  await p.build('F4', ['complete'], { offered:false });
  await p.build('F4', ['complete'], { uses }); // its first build had no offer, so it is no row of this trial
  await p.build('F5', ['complete'], { uses });
  const [trial] = (await p.saved()).trials;
  assert.deepEqual(trial.measurement.rows.map(r => r.reason),
    ['Earlier work or retry', 'Earlier work or retry', 'Comparable work']);
  assert.deepEqual(counts(trial.measurement), { offered:3, used:3, known:1, recurred:0, unknown:0, retries:2,
    unmatched:0, spentUsd:6, costUnknown:false });
  // Nor is work that an earlier version of the trial already counted.
  await p.propose(second, { correction:'Name both words.' });
  await p.decide('approve');
  await p.build('F5', ['complete'], { uses });
  assert.equal((await p.saved()).trials[0].measurement.known, 0);
});

test('a retried step inside a trial is shown as a retry and its cost counts', async t => {
  const { p, uses } = await approved(t);
  await p.build('F4', ['done', 'complete'], { uses });
  const { measurement } = (await p.saved()).trials[0];
  assert.deepEqual(counts(measurement), { offered:2, used:2, known:1, recurred:0, unknown:0, retries:1, unmatched:0,
    spentUsd:4, costUnknown:false });
});

test('a build that was running at the approval is outside the trial, not a retry of itself', async t => {
  const p = await trialProject(t);
  const { second } = await p.ready();
  await p.propose(second);
  // The step is offered its text at the start, so the retry is the only thing after the approval.
  await p.build('F3', ['done', 'complete'], { uses:second.revisionId, during:[() => p.decide('approve')] });
  assert.deepEqual((await p.saved()).trials[0].measurement.rows, []);
});

test('runs under a text that came back belong to its trial, with their cost', async t => {
  const { p, first, second, uses } = await approved(t);
  await p.use(first);
  await p.build('F4');
  await p.use(second);
  await p.build('F5', ['complete'], { uses });
  const { measurement } = (await p.saved()).trials[0];
  assert.deepEqual(counts(measurement), { offered:2, used:2, known:2, recurred:0, unknown:0, retries:0, unmatched:0,
    spentUsd:4, costUnknown:false });
});

// The second answer fails on another fault, so Stratum judges the text by what the retry did.
test('a text changed and changed back during one step: the last result is not credited to the text between', async t => {
  const p = await trialProject(t);
  await p.build('F0', ['done'], { offered:false });
  const { first, second } = await p.texts();
  await p.use(first);
  const runId = await p.build('F1', ['done', 7, 'complete'],
    { during:[() => p.use(second), () => p.use(first)] });
  const history = await p.read();
  const raw = history.offers.filter(o => o.runId === runId);
  assert.deepEqual(raw.map(o => o.outcome).sort(), ['held', 'not-holding'], 'Stratum credits the retry to the text between');
  const of = async text => (await p.sample(text.revisionId)).rows.find(r => r.runId === runId).outcome;
  assert.equal(await of(second), 'unknown');
  assert.equal(await of(first), 'not-holding', 'its own failure came before the change and stays');
});

test('a failure under the text between, before the first text came back, stays with that text', async t => {
  const p = await trialProject(t);
  await p.build('F0', ['done'], { offered:false });
  const { first, second } = await p.texts();
  await p.use(first);
  const runId = await p.build('F1', ['done', 'finished', 7, 'complete'],
    { during:[() => p.use(second), undefined, () => p.use(first)] });
  assert.equal((await p.sample(second.revisionId)).rows.find(r => r.runId === runId).outcome, 'not-holding');
});

test('a retry after the text was withdrawn is not credited to it', async t => {
  const p = await trialProject(t);
  await p.build('F0', ['done'], { offered:false });
  const { first } = await p.texts();
  await p.use(first);
  const runId = await p.build('F1', [7, 'complete'], { during:[() => p.withdraw()] });
  assert.equal((await p.read()).offers.find(o => o.runId === runId).outcome, 'held', 'Stratum credits the retry to the text');
  assert.equal((await p.sample(first.revisionId)).rows.find(r => r.runId === runId).outcome, 'unknown');
});

test('the newest text comes first, whatever the runs are called', async t => {
  const p = await trialProject(t);
  const { first, second } = await p.ready();
  await p.build('F3');
  assert.deepEqual((await p.read()).learning.available.map(s => s.revisionId), [second.revisionId, first.revisionId]);
});
