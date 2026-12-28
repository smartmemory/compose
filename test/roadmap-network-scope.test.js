import assert from 'node:assert/strict';
import test from 'node:test';
import { catalog } from '../src/components/roadmap/reader/model.js';
import { network, subgraph, layout } from '../src/components/roadmap/reader/network.js';
import { nextNode } from '../src/components/roadmap/reader/networkKeys.js';

test('status and project apply together, including only immediate context across owners', () => {
  const rows = [
    ['app:A', 'BLOCKED', ['engine:A', 'missing']],
    ['app:B', 'PLANNED', ['app:A']],
    ['app:C', 'BLOCKED', []],
    ['engine:A', 'COMPLETE', ['engine:B']],
    ['engine:B', 'BLOCKED', ['app:B']],
  ].map(([id, status, depends_on]) => ({ id, parent: id.split(':')[0], status, depends_on }));
  const map = network([{ id: 'app' }, { id: 'engine' }], catalog(rows));
  const scope = subgraph(map, 'app', 'BLOCKED');
  assert.deepEqual(scope.links.map(({ from, to }) => [to, from]), [['app:A', 'engine:A'], ['app:B', 'app:A']]);
  assert.deepEqual(scope.nodes.filter(n => n.outside).map(n => n.id), ['engine:A', 'app:B']);
  assert.equal(scope.external, 2);
  assert.deepEqual(scope.missing, [['app:A', 'missing']]);
  assert.deepEqual(scope.isolated.map(n => n.id), ['app:C']);
  assert.equal(subgraph(map, 'app', 'PLANNED').missing.length, 0);
  assert.equal(subgraph(map, 'gone').nodes.length, 0);
  assert.equal(subgraph(map, '', 'unknown').nodes.length, 0);
  assert.equal(subgraph(map).links.length, 4);
});

// Intersect the open interior of a card with the segment on each axis.
function enters(a, b, node) {
  let start = 0, end = 1;
  for (const [key, size] of [['x', node.width], ['y', node.height]]) {
    const min = node[key] - size / 2, max = min + size;
    const delta = b[key] - a[key];
    if (!delta) {
      if (a[key] <= min || a[key] >= max) return false;
      continue;
    }
    const t = (min - a[key]) / delta, u = (max - a[key]) / delta;
    start = Math.max(start, Math.min(t, u));
    end = Math.min(end, Math.max(t, u));
  }
  return end - start > 1e-7;
}

test('compact and layered drawings preserve the same immutable graph with cycles', () => {
  const nodes = Array.from({ length: 86 }, (_, i) => Object.freeze({ id: String(i) }));
  const links = nodes.slice(1).map(n => ({ from: '0', to: n.id }));
  links.push({ from: '1', to: '0' }, { from: '2', to: '2' });
  links.forEach(Object.freeze);
  const plot = layout(nodes, links, false);
  assert.equal(plot.large, true);
  assert.deepEqual(plot, layout(nodes, links, false));
  const pairs = (rows) => rows.map(e => [e.from, e.to]).sort();
  assert.deepEqual(pairs(plot.edges), pairs(links));
  assert.deepEqual(pairs(layout(nodes, links, false, true).edges), pairs(links));
  assert.deepEqual(plot.nodes.filter(n => n.cycle).map(n => n.id).sort(), ['0', '1', '2']);
  assert.equal(plot.nodes.length, nodes.length);
  for (const a of plot.nodes) {
    assert.ok(a.x >= a.width / 2 && a.x + a.width / 2 <= plot.width);
    assert.ok(a.y >= a.height / 2 && a.y + a.height / 2 <= plot.height);
    for (const b of plot.nodes) {
      if (a !== b) assert.ok(Math.abs(a.x - b.x) >= a.width || Math.abs(a.y - b.y) >= a.height);
    }
    for (const edge of plot.edges) {
      if (edge.from === a.id || edge.to === a.id) continue;
      for (let i = 1; i < edge.points.length; i++)
        assert.equal(enters(edge.points[i-1], edge.points[i], a), false, 'link under ' + a.id);
    }
  }
  for (const e of plot.edges) {
    for (const p of e.points) assert.ok(p.x >= 0 && p.x <= plot.width && p.y >= 0 && p.y <= plot.height);
  }
});

test('keyboard movement follows the shape on screen and stops at a boundary', () => {
  const nodes = [{ x: 0, y: 0 }, { x: 2, y: 30 }, { x: 10, y: 1 }];
  assert.equal(nextNode(nodes, nodes[0], 'ArrowRight'), nodes[2]);
  assert.equal(nextNode(nodes, nodes[2], 'ArrowLeft'), nodes[0]);
  assert.equal(nextNode(nodes, nodes[0], 'ArrowUp'), undefined);
  assert.equal(nextNode(nodes, nodes[2], 'Home'), nodes[0]);
  assert.equal(nextNode(nodes, nodes[0], 'End'), nodes[2]);
});
