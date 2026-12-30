// tree-wide: scripts/compose-readiness.mjs reads the documents and tests it counts
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inventory, checklist } from '../scripts/compose-readiness.mjs';
const doc = (name) =>
  readFileSync(new URL('../docs/features/COMP-ROOM-ACCEPTANCE/' + name + '.md', import.meta.url), 'utf8');
test('all phases, user journeys, sources and shared backend guarantees have one checkpoint', () => {
  const coverage = inventory();
  const results = checklist(doc('readiness'), coverage);
  assert.deepEqual([results.phase.total, results.flow.total, results.contract.total], [8, 128, 187]);
  assert.deepEqual(coverage.live, '015 022 051 059 070 094 099 104 107 115'.split(' '));
  assert.deepEqual(coverage.owners, { Compose: 156, Stratum: 10, Cadence: 8, 'ops tools': 6, SmartMemory: 7 });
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

test('the release additions retain their plans, panels and reciprocal contract links', () => {
  const { tasks, paths, contracts } = inventory();
  for (let n = 119; n <= 128; n++) {
    const id = String(n), panel = 'P' + (n - 43);
    assert.ok(tasks.get(id)[4].startsWith(panel + ' '), id);
    assert.ok(paths.get(id)[6].startsWith(panel + ' · '), id);
  }
  assert.deepEqual(contracts.get('ARP').slice(2, 6), ['Compose', 'new', 'L', '123, 124, 125']);
  assert.deepEqual(contracts.get('DCS').slice(2, 6), ['Compose', 'changed', 'L', '126, 127, 128']);
  const audit = doc('wave-audit');
  assert.throws(() => inventory(doc('flows'), audit.replace('ARP, RLY, WR', 'RLY, WR')), /Unmatched contract ARP/);
  assert.throws(() => inventory(doc('flows'), audit.replace('126, 127, 128 | Join questions', '126, 127 | Join questions')), /Unmatched flow 128/);
  assert.throws(() => checklist(doc('readiness').replace(/^- .+ flow 128 .*$/m, ''), inventory()), /Missing checkpoint flow 128/);
  assert.throws(() => checklist(doc('readiness').replace(/^- .+ contract DCS .*$/m, ''), inventory()), /Missing checkpoint contract DCS/);
});

test('wave and owner totals agree with the individual audit rows', () => {
  const { contracts, paths } = inventory();
  const audit = doc('wave-audit');
  const totals = (label, rows, groups) => {
    const numbers = [rows.length];
    for (const [column, values] of groups) {
      for (const value of values) numbers.push(rows.filter(row => row[column].replace(/ \*$/, '') === value).length);
    }
    assert.ok(audit.split('\n').includes('| ' + [label, ...numbers].join(' | ') + ' |'), label);
  };
  const sizes = ['S', 'M', 'L', 'XL'];
  const tasks = [[3, sizes], [2, ['live', 'candidate', 'example', 'absent']]];
  const services = [[3, ['new', 'changed', 'existing']], [4, sizes]];
  totals('Total', [...paths.values()], tasks);
  totals('Total', [...contracts.values()], services);
  for (const [, wave, section] of audit.matchAll(/^### ([^\n]+) tasks\n([\s\S]*?)(?=^##)/gm)) {
    const list = [...section.matchAll(/^\| (\d{3}) \|/gm)].map(([, id]) => paths.get(id));
    totals(wave, list, tasks);
  }
  const rows = [...contracts.values()];
  for (const owner of new Set(rows.map(row => row[2]))) totals(owner, rows.filter(row => row[2] === owner), services);
});
