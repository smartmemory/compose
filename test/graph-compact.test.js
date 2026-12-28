import { test } from 'node:test';
import assert from 'node:assert/strict';
import cytoscape from 'cytoscape';
import { compactPositions } from '../src/components/vision/graphCompact.js';

function graph(grouped) {
  const elements = [];
  for (let i = 0; i < 2000; i++) {
    const group = i < 180 ? 0 : i < 1500 ? Math.floor(i / 8) : null;
    const parent = grouped && group !== null ? 'g' + group : undefined;
    if (parent && (i === 0 || i === 180 || i % 8 === 0)) {
      elements.push({ data: { id: parent, label: 'A GROUP\n(2 active, 8 total)', isGroup: true } });
    }
    elements.push({ data: { id: 'n' + i, parent, status: 'ready' } });
    if (i > 0 && i % 2) elements.push({ data: { id: 'e' + i, source: 'n' + i, target: 'n' + (i - 1) } });
  }
  return elements;
}

for (const grouped of [true, false]) {
  test('compact layout retains the full ' + (grouped ? 'grouped' : 'flat') + ' graph without overlaps or empty expanses', (t) => {
    const elements = graph(grouped);
    const positions = compactPositions(elements);
    assert.deepEqual(compactPositions([...elements].reverse()), positions);
    assert.equal(Object.keys(positions).length, 2000);
    const cy = cytoscape({
      headless: true, styleEnabled: true, elements,
      style: [
        { selector: 'node[status]', style: { width: 150, height: 60 } },
        { selector: ':parent', style: { label: 'data(label)', padding: 24, 'font-size': 10, 'text-valign': 'top' } },
      ],
      layout: { name: 'preset', fit: false, positions },
    });
    t.after(() => cy.destroy());
    assert.equal(cy.edges().length, 1000);
    const bounds = cy.nodes().boundingBox();
    assert.ok(2000 * 150 * 60 / (bounds.w * bounds.h) > 0.32);
    function checkBoxes(nodes) {
      const boxes = nodes.map((node) => node.boundingBox());
      for (let i = 0; i < boxes.length; i++) {
        const a = boxes[i];
        for (let j = 0; j < i; j++) {
          const b = boxes[j];
          if (a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2) {
            assert.fail('overlap between ' + nodes[i].id() + ' and ' + nodes[j].id());
          }
        }
      }
    }
    checkBoxes(cy.nodes().filter((n) => !n.parent().length));
    cy.nodes(':parent').forEach((group) => {
      checkBoxes(group.children());
      const box = group.boundingBox();
      assert.ok(group.children().length * 150 * 60 / (box.w * box.h) > 0.25, group.id());
    });
  });
}
