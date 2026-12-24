/**
 * What one feature has cost, the ceiling a person set for it, and the calls nobody has a price for: three separate values.
 *
 * Run: node --test test/feature-budget.test.js
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appendEvent } from '../lib/dispatch-ledger.js';
import { appendBuildHistory } from '../lib/build-history.js';
import { readLedger, recordGsdUsage, recordIteration, resetGsdUsage } from '../lib/budget-ledger.js';
import {
  CeilingChanged, featureMoney, measuredSpend, moneyText, readFeatureBudget, removeCeiling, setCeiling, stopReason,
} from '../lib/feature-budget.js';

const CODE = 'BUD-1';
let root;
let composeDir;
const call = (more = {}) => appendEvent(root, {
  kind: 'dispatch', dispatch_id: Math.random().toString(36).slice(2), site: 'build-step', agent: 'claude', outcome: 'ok',
  feature_code: CODE, build_id: 'b1', usd: 1.25, usd_source: 'reported', ...more,
});
const pastBuild = (more = {}) => appendBuildHistory(join(composeDir, 'data'), {
  featureCode: CODE, status: 'complete', accumulator_build_id: 'b1', cost_usd: 9, stepCount: 1,
  steps: [{ id: 'execute', status: 'done', agent: 'claude' }], ...more,
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'feature-budget-'));
  composeDir = join(root, '.compose');
  mkdirSync(join(composeDir, 'data'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('measured spend', () => {
  test('nothing was ever called: nothing measured, which is not 0', () => {
    const spend = measuredSpend(root, CODE);
    assert.equal(spend.state, 'none');
    assert.equal(spend.usd, null);
    assert.equal(spend.calls, 0);
  });

  test('every call has a price: the sum is complete, other features are left out', () => {
    call(); call({ usd: 0.75, usd_source: 'estimated' }); call({ feature_code: 'OTHER-1', usd: 50 });
    const spend = measuredSpend(root, CODE);
    assert.deepEqual([spend.state, spend.usd, spend.calls, spend.unpricedCalls, spend.estimatedCalls], ['complete', 2, 2, 0, 1]);
  });

  test('a call with no price is counted apart and never added as 0', () => {
    call(); call({ usd: null, usd_source: null }); call({ usd: 0, usd_source: null });
    const spend = measuredSpend(root, CODE);
    assert.deepEqual([spend.state, spend.usd, spend.unpricedCalls], ['at_least', 1.25, 2]);
  });

  test('a reported price of 0 is a price', () => {
    call({ usd: 0 });
    assert.deepEqual([measuredSpend(root, CODE).state, measuredSpend(root, CODE).usd], ['complete', 0]);
  });

  test('only calls with no price: the sum is unknown', () => {
    call({ usd: null, usd_source: null });
    const spend = measuredSpend(root, CODE);
    assert.deepEqual([spend.state, spend.usd, spend.unpricedCalls], ['unknown', null, 1]);
  });

  test('an old build with no record of its calls makes the sum incomplete, its own cost is not added', () => {
    call(); pastBuild(); pastBuild({ accumulator_build_id: 'older', cost_usd: 7 });
    const spend = measuredSpend(root, CODE);
    assert.deepEqual([spend.state, spend.usd, spend.buildsWithoutCalls], ['at_least', 1.25, 1]);
  });

  test('only an old build: unknown, not "nothing measured"', () => {
    pastBuild({ accumulator_build_id: undefined, steps: undefined, stepCount: 4 });
    assert.equal(measuredSpend(root, CODE).state, 'unknown');
  });

  test('a build that called no agent is not a missing record', () => {
    pastBuild({ accumulator_build_id: 'gates', steps: [{ id: 'plan_gate', status: 'done', agent: null }] });
    pastBuild({ accumulator_build_id: null, stepCount: 0, steps: [], status: 'failed' });
    assert.equal(measuredSpend(root, CODE).state, 'none');
  });

  test('damaged lines in the record of calls: at least', () => {
    call(); appendFileSync(join(composeDir, 'data', 'dispatch-ledger.jsonl'), '{torn\n');
    assert.deepEqual([measuredSpend(root, CODE).state, measuredSpend(root, CODE).damagedLines], ['at_least', 1]);
  });

  test('a record that cannot be read is unknown and says so', () => {
    mkdirSync(join(composeDir, 'data', 'dispatch-ledger.jsonl'));
    const spend = measuredSpend(root, CODE);
    assert.deepEqual([spend.state, spend.usd, spend.unreadable], ['unknown', null, true]);
  });
});

describe('the ceiling a person set', () => {
  const set = (usd, revision, by = 'Ruze') => setCeiling(composeDir, CODE, { usd, by, revision });

  test('no ceiling is null and reads "no limit set", never "0 left"', () => {
    const money = featureMoney(root, CODE);
    assert.equal(money.ceiling, null);
    assert.equal(money.revision, 0);
    assert.equal(money.reached, false);
    assert.equal(moneyText(money).ceiling, 'No limit set');
  });

  test('set, changed and removed with who and when, and it survives a new read', () => {
    set(10, 0);
    const first = featureMoney(root, CODE);
    assert.deepEqual([first.ceiling.usd, first.ceiling.setBy, first.revision], [10, 'Ruze', 1]);
    assert.ok(!Number.isNaN(Date.parse(first.ceiling.setAt)));
    set(20, 1, 'Ana');
    removeCeiling(composeDir, CODE, { by: 'Ana', revision: 2 });
    const last = featureMoney(root, CODE);
    assert.equal(last.ceiling, null);
    assert.equal(last.revision, 3);
    assert.deepEqual(last.changes.map((c) => [c.action, c.usd, c.by]), [['set', 10, 'Ruze'], ['set', 20, 'Ana'], ['removed', 20, 'Ana']]);
  });

  test('a change made on an older ceiling is refused and changes nothing', () => {
    set(10, 0);
    assert.throws(() => set(99, 0), CeilingChanged);
    assert.throws(() => removeCeiling(composeDir, CODE, { by: 'Ana', revision: 0 }), CeilingChanged);
    assert.equal(featureMoney(root, CODE).ceiling.usd, 10);
  });

  test('an amount that is not a sum of money is refused', () => {
    for (const usd of [0, -1, NaN, Infinity, '5', null, 1.234, 1e9]) assert.throws(() => set(usd, 0), /amount/, String(usd));
    assert.equal(existsSync(join(composeDir, 'data', 'budget-ledger.json')), false);
  });

  test('removing where nothing is set is refused', () => {
    assert.throws(() => removeCeiling(composeDir, CODE, { by: 'Ana', revision: 0 }), CeilingChanged);
  });

  test('rounds, gsd usage and its reset keep the ceiling, and the ceiling keeps them', () => {
    recordIteration(composeDir, CODE, { iterations: 2, actions: 3, timeMs: 4000 });
    set(10, 0);
    recordGsdUsage(composeDir, CODE, { tokens: 5, costUsd: 1 });
    resetGsdUsage(composeDir, CODE);
    const kept = readLedger(composeDir).features[CODE];
    assert.deepEqual([kept.totalIterations, kept.totalActions, kept.ceiling.usd], [2, 3, 10]);
    assert.deepEqual(readdirSync(join(composeDir, 'data')).filter((f) => /tmp|lock/.test(f)), []);
  });

  test('a ledger that cannot be read is an error, not an empty one that gets written over', () => {
    writeFileSync(join(composeDir, 'data', 'budget-ledger.json'), '{broken');
    assert.throws(() => set(10, 0));
    assert.equal(readFileSync(join(composeDir, 'data', 'budget-ledger.json'), 'utf8'), '{broken');
  });
});

describe('reaching the ceiling', () => {
  const at = (usd) => setCeiling(composeDir, CODE, { usd, by: 'Ruze', revision: 0 });

  test('reached at the exact sum, not before', () => {
    call(); at(1.26);
    assert.equal(featureMoney(root, CODE).reached, false);
    call({ usd: 0.01 });
    assert.equal(featureMoney(root, CODE).reached, true);
  });

  test('ten calls of ten cents reach a dollar', () => {
    for (let i = 0; i < 10; i += 1) call({ usd: 0.1 });
    at(1);
    assert.equal(featureMoney(root, CODE).reached, true);
  });

  test('an unknown sum does not reach it, and the text says more may have been spent', () => {
    call({ usd: null, usd_source: null }); at(5);
    const money = featureMoney(root, CODE);
    assert.equal(money.reached, false);
    assert.equal(money.unsure, true);
    const text = moneyText(money);
    assert.deepEqual([text.spend, text.ceiling, text.unpriced], ['unknown', '$5.00', '1 call has no price']);
  });

  test('words for a sum that is not complete', () => {
    call(); call({ usd: null, usd_source: null });
    assert.equal(moneyText(featureMoney(root, CODE)).spend, 'at least $1.25');
  });

  test('the project setting decides what happens: warn by default, stop when chosen', () => {
    call(); at(1);
    assert.equal(featureMoney(root, CODE).atCeiling, 'warn');
    assert.equal(stopReason(featureMoney(root, CODE)), null);
    const stop = featureMoney(root, CODE, { budget: { at_ceiling: 'stop' } });
    assert.match(stopReason(stop), /limit of \$1\.00.*\$1\.25/);
    assert.doesNotMatch(stopReason(stop), /BUD-1|\.compose/);
  });

  test('the budget of the feature carries the money apart from rounds and time', () => {
    recordIteration(composeDir, CODE, { iterations: 3, actions: 1, timeMs: 1000 });
    call(); at(2);
    const budget = readFeatureBudget(root, CODE, { iterations: { review: { maxTotal: 5 } } });
    assert.equal(budget.per_loop_type.review.usedIterations, 3);
    assert.equal(budget.money.spend.usd, 1.25);
    assert.equal(budget.money.ceiling.usd, 2);
  });
});
