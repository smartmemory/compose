// Project and group scope must reconcile against feature-level edges.
import assert from 'node:assert/strict';
import test from 'node:test';
import { catalog } from '../src/components/roadmap/reader/model.js';
import { network, subgraph, layout, focusGraph } from '../src/components/roadmap/reader/network.js';

test('the status filter goes by what the own project of an out-of-date copy says', () => {
  const row = (id, status, says) => ({ id, parent: 'p', depends_on: [], title: id, status, ...(says && { ownerSays: { workspace: 'desk', status: says } }) });
  const map = network([{ id: 'p', title: 'p' }], catalog([row('A', 'PLANNED', 'COMPLETE'), row('B', 'PLANNED'), row('C', 'COMPLETE', 'PLANNED')]));
  const shown = (status) => subgraph(map, 'p', status).isolated.map((r) => r.id);
  assert.deepEqual([shown('PLANNED'), shown('COMPLETE')], [['B', 'C'], ['A']]);
});

test('a group drill-down keeps inbound, outbound, internal and unresolved edges distinct', () => {
  const blocks = ['alpha', 'beta', 'other', 'empty'].map((id) => ({ id, title: id }));
  const features = [
    ['A', 'alpha', []],
    ['B', 'alpha', ['A', 'C']],
    ['C', 'beta', ['A', 'B', 'D']],
    ['D', 'other', []],
    ['E', 'alpha', ['missing']],
    ['F', 'other', []],
  ].map(([id, parent, depends_on]) => ({ id, parent, depends_on, status: 'PLANNED', title: id }));
  const map = network(blocks, catalog(features));
  assert.equal(map.links.length, 5);
  assert.equal(map.groups.get('alpha').internal, 1);
  assert.equal(map.bundles.find((e) => e.from === 'alpha' && e.to === 'beta').count, 2);
  assert.equal(map.groups.get('empty').members.length, 0);
  assert.equal(map.missing.length, 1);
  assert.equal(map.linked.size, 4);
  const scope = subgraph(map, 'alpha');
  assert.equal(scope.links.length, 4);
  assert.deepEqual([...scope.linked].sort(), ['A', 'B', 'C']);
  assert.deepEqual(
    scope.isolated.map((row) => row.id),
    ['E'],
  );
  assert.equal(scope.external, 1);
  assert.equal(scope.missing.length, 1);
  for (const scope of [subgraph(map), subgraph(map, 'alpha')]) {
    const plot = layout(scope.nodes, scope.links, false);
    assert.equal(plot.nodes.length, scope.linked.size);
    assert.equal(plot.edges.length, scope.links.length);
    assert.ok(plot.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y)));
    assert.deepEqual(
      plot.nodes
        .filter((n) => n.cycle)
        .map((n) => n.id)
        .sort(),
      ['B', 'C'],
    );
  }
  assert.equal(subgraph(map, 'empty').nodes.length, 0);
});

test('independent records remain accessible without drawing invented dependencies', () => {
  const rows = [{ id: 'A', parent: 'X', depends_on: [], status: 'COMPLETE' }];
  const map = network([{ id: 'X', title: 'X' }], catalog(rows));
  assert.deepEqual(subgraph(map).isolated, rows);
  assert.equal(map.bundles.length, 0);
  assert.deepEqual(layout([], [], true).nodes, []);
});

test('a focused graph keeps shared siblings out of impact and parent links out of prerequisites', () => {
  const data = [
    ['root', []],
    ['client', ['root'], 'root'],
    ['other', ['root']],
    ['release', ['client', 'unknown']],
    ['task', [], 'client'],
    ['leaf', ['release']],
  ].map(([id, depends_on, itemParent]) => ({ id, parent: 'p', depends_on, itemParent }));
  const map = network([{ id: 'p' }], catalog(data));
  const focus = (mode) => focusGraph(map, 'client', mode);
  assert.deepEqual([...focus('direct').ids], ['client', 'root', 'release']);
  assert.deepEqual([...focus('impact').ids], ['client', 'release', 'leaf']);
  assert.deepEqual([...focus('needs').ids], ['client', 'root']);
  assert.deepEqual(focus('impact').missing, [['release', 'unknown']]);
  assert.equal(focus('family').external, 2);
  assert.deepEqual(
    focus('family').isolated.map((i) => i.id),
    ['task'],
  );
  assert.equal(focus('family').links.length, 2);
  assert.equal(focusGraph(map, 'unknown', 'needs'), null);
  assert.equal(map.links.length, 4);
});
