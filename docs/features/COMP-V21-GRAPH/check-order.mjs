/** Offline G1 acceptance. Run from a source checkout. No enrolled project or agent is needed. */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planBuildAll } from '../../../lib/build-all-plan.js';
import { generateRoadmap } from '../../../lib/roadmap-gen.js';

import { capture } from '../../../lib/roadmap-reader/snapshot.js';
import { projectRoadmap } from '../../../lib/roadmap-reader/relationships.js';
import { proposalScope } from '../../../lib/proposal-scope.js';
import { proposalForecast } from '../../../src/components/roadmap/reader/proposalForecast.js';
import { proposalLinks } from '../../../lib/proposal-suggestions.js';
import { declaredPlan } from '../../../lib/roadmap-reader/plan-projection.js';
import { composedRoadmaps } from '../../../lib/roadmap-reader/composition.js';
import { catalog } from '../../../src/components/roadmap/reader/model.js';
import { combinedIndex, shortlistPlan, workKey } from '../../../src/components/roadmap/reader/shortlist.js';
import { wavePlan } from '../../../src/components/roadmap/reader/waves.js';

// Synthetic topology. Node 0 is done, 22 is the target, 23 is an optional follow-up.
const needs = [[], [0], [], [], [1], [1], [1], [3, 1], [4, 5, 6], [8], [9], [10, 2],
  [1, 2], [11], [12, 13], [11], [11], [15], [16, 17], [7, 11], [10, 7, 12], [15, 16],
  [14, 18, 19, 20, 21], [22]];
const code = i => 'DEMO-' + (100 + i);
const all = needs.map((_, i) => code(i));
const expected = needs.flatMap((parents, i) => parents.map(j => code(i) + ' needs ' + code(j))).sort();
const root = mkdtempSync(join(tmpdir(), 'test_compose_order_'));
const problems = [];
const local = row => row.localId ?? row.id;
const shape = view => view.waves.map(wave => wave.items.map(item => local(item.row)));

function previews(ids, width) {
  const data = projectRoadmap(capture(root, { readOnly: true }).data);
  const family = composedRoadmaps([{ id: data.workspace, root: realpathSync(root) }]);
  const projection = declaredPlan(family);
  assert.deepEqual(projection.problems, []);
  assert.deepEqual(projection.edges.map(e => e.consumer.work + ' needs ' + e.prerequisite.work).sort(), expected);
  const single = wavePlan({ data, index: catalog(data.features), observations: { rows: [] },
    route: { selection: 'shortlist', ownerIds: new Set(ids), width } });
  const combined = shortlistPlan(combinedIndex(family), ids.map(id => workKey(data.workspace, id)), width);
  assert.deepEqual(shape(combined), shape(single), 'The same selection must place the same work');
  return [single, combined];
}

// The extra sentence changes only the proposal, never the authoritative graph.
function checkSuggestion() {
  const { data } = capture(root, { readOnly: true });
  const family = composedRoadmaps([{ id: data.workspace, root: realpathSync(root) }]);
  const sent = { source: family.revision, content: { brief: 'DEMO-102 needs DEMO-101.', items: [] } };
  const { graph, suggestions } = proposalLinks(family, sent);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].edge.consumer.work, 'DEMO-102');
  assert.equal(suggestions[0].edge.prerequisite.work, 'DEMO-101');
  assert.equal(suggestions[0].edge.disposition, 'proposed');
  assert.deepEqual(graph.edges.filter(edge => edge.disposition === 'accepted'), declaredPlan(family).edges);
}

// A new consumer belongs only to the simulated target. The producer and
// its original 22 open items keep the exact same order in all three displays.
function checkForecast() {
  const { data } = capture(root, { readOnly: true });
  const family = composedRoadmaps([{ id: data.workspace, root: realpathSync(root) }]);
  const producer = declaredPlan(family).records.find(row => row.id.work === code(22)).id;
  const target = { ...producer, work: 'VERIFY-1' };
  const content = { brief: 'Check the output.', target, workers: 2, machine: null,
    items: [{ id: target, title: 'Verify results', needs: [], remainingMinutes: 5 }],
    outputs: [{ producer, consumer: target, name: 'Results', check: 'Verify every row' }] };
  const saved = proposalScope(family, { source: family.revision, content });
  const result = proposalForecast({ content, ...saved, revision: saved.projection });
  const order = result.waves.map(wave => wave.items.map(item => item.row.code));
  const [baseline] = previews([producer.work], 2);
  assert.deepEqual(order, [...shape(baseline), [target.work]]);
  assert.equal(result.path.edges.length, 35);
  assert.equal(result.timing.elapsed, null);
}

function checkWaves(target) {
  const items = all.slice(1, target ? -1 : undefined);
  for (const view of previews(target ? [code(22)] : items, 2)) {
    const { columns, edges } = view.path;
    assert.equal(columns.length, target ? 10 : 11);
    assert.deepEqual(columns[0].map(local).sort(), all.slice(1, 4));
    assert.equal(edges.length, target ? 34 : 35);
    const waves = shape(view);
    assert.equal(waves.length, target ? 12 : 13);
    assert.deepEqual(waves.flat().sort(), items);
    const ready = new Set([code(0)]);
    for (const wave of waves) {
      assert.ok(wave.length > 0 && wave.length <= 2);
      for (const item of wave) assert.ok(needs[all.indexOf(item)].every(j => ready.has(code(j))), item);
      for (const item of wave) ready.add(item);
    }
  }
}
try {
  mkdirSync(join(root, '.compose'));
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ version: 2, paths: { roadmap: 'ROADMAP.md', features: 'docs/features' } }));
  const table = join(root, 'ROADMAP.md');
  writeFileSync(table, '# Roadmap\n');
  const natural = needs.map((_, i) => i);
  const swapped = [...natural];
  [swapped[1], swapped[4]] = [swapped[4], swapped[1]];
  for (const [name, permutation] of [['original', natural], ['swapped', swapped], ['reverse', [...natural].reverse()]]) {
    function writeItem(i, planningFactors) {
      const parents = needs[i];
      const dir = join(root, 'docs/features', code(i));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'feature.json'), JSON.stringify({
        code: code(i), planningFactors, description: 'Sample ' + i, phase: 'Sample', position: permutation.indexOf(i) + 1,
        status: i === 0 ? 'COMPLETE' : 'PLANNED', links: parents.map(j => ({ kind: 'depends_on', to_code: code(j) })),
      }));
    }
    for (const i of natural) writeItem(i);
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
    checkSuggestion();
    checkWaves(false);
    checkWaves(true);
    checkForecast();
    if (name === 'reverse') {
      writeItem(3, { version: 1, release: 'hold' });
      const [single, combined] = previews([code(22)], 2);
      const affected = [3, 7, 19, 20, 22].map(code);
      assert.deepEqual(single.holds.map(({ row }) => local(row)).sort(), affected);
      assert.deepEqual([...combined.plan.releaseHolds.values()].map(({ row }) => local(row)).sort(), affected);
      assert.equal(combined.holds.size, 1, 'Only the target is selected');
      assert.deepEqual(shape(combined).flat().sort(), all.slice(1, -1).filter(id => !affected.includes(id)));
      assert.equal(combined.path.edges.length, 34, 'A temporary hold preserves the graph');
      for (const i of [1, 2, 3]) writeItem(i, { version: 1, people: ['Alex'], files: ['index.js'] });
      for (const view of previews(all.slice(1, 4), 3)) {
        assert.deepEqual(shape(view), all.slice(1, 4).map(id => [id]));
        const shared = view.waves[1].items[0].conflicts;
        assert.ok(shared.includes('person alex') && shared.some(key => key.endsWith('/index.js')));
      }
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
assert.deepEqual(problems, [], 'Build selection must use the declared graph. ' + problems.join(', '));
