/** gsd-unknown-cost.test.js: a budget does not take a cost nobody reported as free. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { recordTsAgentUsage } from '../lib/gsd.js';
import { budgetStateFromLedger, composeBudgetDiagnostic, trippedAxis } from '../lib/gsd-budget.js';
import { checkGsdCumulativeBudget, resetGsdUsage } from '../lib/budget-ledger.js';

async function run(t, usages, limits = { cost: true, tokens: true }) {
  const cwd = mkdtempSync(join(tmpdir(), 'gsd-unknown-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const said = [];
  t.mock.method(console, 'warn', (line) => said.push(line));
  const ctx = { cwd, featureCode: 'F-1', limits };
  for (const usage of usages) await recordTsAgentUsage(ctx, usage, {});
  return { ctx, said, dir: join(cwd, '.compose') };
}

test('a call without a cost is counted as unknown, and the limit says so once', async (t) => {
  const { said, dir } = await run(t, [
    { input_tokens: 100, output_tokens: 5, cost_usd: 0.5, usd_source: 'reported' },
    { ms: 900 },
    { input_tokens: 10, output_tokens: 1, cost_usd: 0, usages: [{ input_tokens: 10, output_tokens: 1 }] },
    null,
  ]);
  const { usage, exceeded } = checkGsdCumulativeBudget(dir, 'F-1', { maxTotalCostUsd: 1 });
  assert.equal(exceeded, false);
  assert.deepEqual([usage.totalCostUsd, usage.unknownCostCalls, usage.unknownTokenCalls], [0.5, 3, 2]);
  assert.deepEqual(said, ['[gsd] The cost of 1 call and the tokens of 1 call are unknown. The limit counts only what is known, so more may have been spent.']);
  // What is known stops a run as before.
  assert.equal(checkGsdCumulativeBudget(dir, 'F-1', { maxTotalCostUsd: 0.5 }).exceeded, true);
  resetGsdUsage(dir, 'F-1');
  assert.equal(checkGsdCumulativeBudget(dir, 'F-1', {}).usage.unknownCostCalls, undefined);
});

test('a measured cost of nothing is not unknown, and a run without a limit says nothing', async (t) => {
  const free = await run(t, [{ tokens: 5, usd: 0, usd_source: 'estimated' }]);
  assert.equal(checkGsdCumulativeBudget(free.dir, 'F-1', {}).usage.unknownCostCalls, undefined);
  assert.deepEqual(free.said, []);
  const open = await run(t, [{ tokens: 5 }], { cost: false, tokens: false });
  assert.deepEqual(open.said, []);
});

test('the record of a halt reads unknown or at least, never a cost of 0', () => {
  const budget = { usd: 2, dispatches: 3 };
  const page = (spent, unknown) => composeBudgetDiagnostic(budgetStateFromLedger({ spent, budget }, unknown), { feature: 'F-1' }).md;
  assert.match(page({ dispatches: 3 }), /cost \(USD\) \| unknown \| 2\.0000/);
  assert.match(page({ dispatches: 3, usd: 0 }, { unknownCostCalls: 1 }), /cost \(USD\) \| unknown \|/);
  assert.match(page({ dispatches: 3, usd: 1.5 }, { unknownCostCalls: 2 }), /cost \(USD\) \| at least 1\.5000, 2 calls did not report it \|/);
  assert.match(page({ dispatches: 3, usd: 1.5 }), /cost \(USD\) \| 1\.5000 \|/);
  assert.equal(trippedAxis(budgetStateFromLedger({ spent: { dispatches: 1 }, budget })), null);
  assert.equal(trippedAxis(budgetStateFromLedger({ spent: { dispatches: 1, usd: 2 }, budget }, { unknownCostCalls: 2 })), 'usd');
});
