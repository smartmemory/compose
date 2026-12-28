import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inventory, checklist } from '../scripts/compose-readiness.mjs';
const doc = (name) =>
  readFileSync(new URL('../docs/features/COMP-ROOM-ACCEPTANCE/' + name + '.md', import.meta.url), 'utf8');
test('all phases, user journeys, sources and shared backend guarantees have one checkpoint', () => {
  const coverage = inventory();
  const results = checklist(doc('readiness'), coverage);
  assert.deepEqual([results.phase.total, results.flow.total, results.contract.total], [8, 118, 185]);
  assert.deepEqual(coverage.live, '015 022 051 059 070 094 099 104 107 115'.split(' '));
  assert.deepEqual(coverage.owners, { Compose: 154, Stratum: 10, Cadence: 8, 'ops tools': 6, SmartMemory: 7 });
});
test('missing dependencies, dropped or repeated checkpoints and unsupported sign-offs fail verification', () => {
  const coverage = inventory();
  const baseline = doc('readiness');
  assert.throws(() => inventory(doc('flows'), doc('wave-audit').replace('MAP1, MAP2, MI1', 'MAP1, MI1')), /Unmatched/);
  assert.throws(() => checklist(baseline.replace(/^- \[.\] flow 118 .*$/m, ''), coverage), /Missing checkpoint/);
  assert.throws(() => checklist(baseline + '\n- [ ] flow 118 repeated', coverage), /repeated/);
  assert.throws(
    () => checklist(baseline.replace(/^- \[.\] phase 8 .*$/m, '- [x] phase 8 shipped'), coverage),
    /Missing evidence/,
  );
});
