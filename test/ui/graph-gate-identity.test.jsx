import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { designReviewRecords } from '../helpers/design-review-fixture.js';
import cytoscape from 'cytoscape';
import { GatePopover } from '../../src/components/vision/GraphView.jsx';
import { codeNodes } from '../../src/components/vision/graphOpsOverlays.js';

// B carries A's code as its title (a copied or renamed item) and is filed first.
const filed = [{ title: 'AX-1', featureCode: 'BX-1' }, { title: 'Alpha export', featureCode: 'AX-1' }];
const records = () => designReviewRecords(filed, { early: ['BX-1'] });
const nodeOf = (items, code) => items.find(item => item.featureCode === code).id;
const reviewOf = (gates, code) => gates.find(gate => gate.flowId === 'design-' + code);
const open = ({ items, gates }, badge, onResolve = vi.fn()) => {
  const view = render(
    <GatePopover featureCode="AX-1" gates={gates} items={items} badgePositions={[{ featureCode: 'AX-1', x: 100, y: 100, ...badge }]}
      onResolve={onResolve} onClose={() => {}} />);
  return { ...view, onResolve };
};
const button = name => screen.queryByRole('button', { name });

describe('Graph: the decision on a mark belongs to exactly the marked node', () => {
  afterEach(cleanup);

  it('answers the review of the marked feature, not of an item titled like its code', async () => {
    const { items, gates } = await records();
    const { onResolve } = open({ items, gates }, { nodeId: nodeOf(items, 'AX-1') });
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(onResolve.mock.calls.map(call => call[0])).toEqual([reviewOf(gates, 'AX-1').id]);
  });

  it('puts a mark on the node that records the code, not on one whose slug reads like it', () => {
    const cy = cytoscape({ headless: true, elements: [
      { data: { id: 'b', slug: 'AX-1', featureCode: 'BX-1' } }, { data: { id: 'a', slug: 'alpha', featureCode: 'AX-1' } }] });
    expect(codeNodes(cy, 'AX-1').map(node => node.id())).toEqual(['a']);
    cy.destroy();
  });

  it('offers nothing and says why when the mark does not name one node of that code', async () => {
    const { items, gates } = await records();
    for (const nodeId of [undefined, nodeOf(items, 'BX-1')]) {
      const { container } = open({ items, gates }, { nodeId });
      expect(button('Approve')).toBeNull();
      expect(button('Kill')).toBeNull();
      expect(container.textContent).toContain('cannot tell which item this mark belongs to');
      cleanup();
    }
  });

  it('offers nothing and says why when two approvals wait for the marked item', async () => {
    const { items, gates } = await records();
    const review = reviewOf(gates, 'AX-1');
    const second = { ...review, id: 'second', flowId: 'flow-build', stepId: 'plan_gate', itemId: nodeOf(items, 'AX-1') };
    const { container } = open({ items, gates: [...gates, second] }, { nodeId: nodeOf(items, 'AX-1') });
    expect(button('Approve')).toBeNull();
    expect(container.textContent).toContain('2 approvals wait for this item');
  });

  it('keeps to the approval it opened with, and never moves on to another', async () => {
    const { items, gates } = await records();
    const review = reviewOf(gates, 'AX-1');
    const nodeId = nodeOf(items, 'AX-1');
    const onResolve = vi.fn();
    const popover = list => <GatePopover featureCode="AX-1" gates={list} items={items}
      badgePositions={[{ featureCode: 'AX-1', x: 100, y: 100, nodeId }]} onResolve={onResolve} onClose={() => {}} />;
    const view = render(popover(gates));
    const next = { ...review, id: 'next', flowId: 'flow-build', stepId: 'plan_gate', itemId: nodeId };
    view.rerender(popover([next, ...gates]));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(onResolve.mock.calls.map(call => call[0])).toEqual([review.id]);
    view.rerender(popover([next]));
    expect(button('Approve')).toBeNull();
    expect(view.container.textContent).toContain('no longer waiting');
  });
});
