/** Offline G1 acceptance. Run from a source checkout. No enrolled project or agent is needed. */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planBuildAll } from '../../../lib/build-all-plan.js';
import { generateRoadmap } from '../../../lib/roadmap-gen.js';

// Synthetic topology. Node 0 is done, 22 is the target, 23 is an optional follow-up.
const needs = [[], [0], [], [], [1], [1], [1], [3, 1], [4, 5, 6], [8], [9], [10, 2],
  [1, 2], [11], [12, 13], [11], [11], [15], [16, 17], [7, 11], [10, 7, 12], [15, 16],
  [14, 18, 19, 20, 21], [22]];
const code = i => 'DEMO-' + (100 + i);
const all = needs.map((_, i) => code(i));
const expected = needs.flatMap((parents, i) => parents.map(j => code(i) + ' needs ' + code(j))).sort();
const root = mkdtempSync(join(tmpdir(), 'test_compose_order_'));
const problems = [];
try {
  mkdirSync(join(root, '.compose'));
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ version: 2, paths: { roadmap: 'ROADMAP.md', features: 'docs/features' } }));
  const table = join(root, 'ROADMAP.md');
  writeFileSync(table, '# Roadmap\n');
  const natural = needs.map((_, i) => i);
  const swapped = [...natural];
  [swapped[1], swapped[4]] = [swapped[4], swapped[1]];
  for (const [name, permutation] of [['original', natural], ['swapped', swapped], ['reverse', [...natural].reverse()]]) {
    for (const [i, parents] of needs.entries()) {
      const dir = join(root, 'docs/features', code(i));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'feature.json'), JSON.stringify({
        code: code(i), description: 'Sample ' + i, phase: 'Sample', position: permutation.indexOf(i) + 1,
        status: i === 0 ? 'COMPLETE' : 'PLANNED', links: parents.map(j => ({ kind: 'depends_on', to_code: code(j) })),
      }));
    }
    const render = () => generateRoadmap(root, { suppressDrift: true });
    writeFileSync(table, render());
    const preview = planBuildAll({ cwd: root, filter: 'DEMO-' });
    const rows = preview.entries.filter(row => all.includes(row.code));
    assert.equal(rows.length, all.length);
    assert.deepEqual(rows.map(r => r.code), permutation.map(code), 'The display permutation did not reach the table');
    assert.deepEqual(rows.flatMap(row => row.needs.map(p => row.code + ' needs ' + p)).sort(), expected);
    const graph = preview.dag.filter(row => all.includes(row.code));
    const edges = graph.flatMap(row => row.deps.map(p => row.code + ' needs ' + p)).sort();
    const listed = preview.order.map(row => row.code);
    const result = { name, listed: listed.length, declared: expected.length, matching: edges.filter(x => expected.includes(x)).length, returned: edges.length };
    console.log(JSON.stringify(result));
    if (JSON.stringify([...listed].sort()) !== JSON.stringify(all.slice(1))) problems.push(name + ': membership');
    if (JSON.stringify(edges) !== JSON.stringify(expected)) problems.push(name + ': edges');
    const ready = new Set([code(0)]);
    for (const item of listed) {
      if (!needs[all.indexOf(item)].every(j => ready.has(code(j)))) problems.push(name + ': prerequisite order for ' + item);
      ready.add(item);
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
assert.deepEqual(problems, [], 'Build selection must use the declared graph. ' + problems.join(', '));
