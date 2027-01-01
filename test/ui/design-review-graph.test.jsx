import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { designReviewRecords } from '../helpers/design-review-fixture.js';
import { GatePopover } from '../../src/components/vision/GraphView.jsx';
import { computeBuildStateMap } from '../../src/components/vision/graphOpsOverlays.js';

const filed = [{ title: 'Alpha export', featureCode: 'AX-1' }, { title: 'Tenth thing', featureCode: 'AX-10' }];
const running = (featureCode) => ({ featureCode, status: 'running', currentStepId: 'design_gate', flowId: 'flow-build' });
const mark = ({ items, gates }, code = 'AX-1') => computeBuildStateMap(running(code), items, [], gates)[code];
const popover = ({ items, gates }, code = 'AX-1') => render(
  <GatePopover featureCode={code} gates={gates} items={items}
    badgePositions={[{ featureCode: code, x: 100, y: 100, nodeId: items.find((item) => item.featureCode === code)?.id }]}
    onResolve={vi.fn()} onClose={() => {}} />);

describe('Graph: a design review opened before its feature had an item', () => {
  afterEach(cleanup);

  it('marks the running feature as waiting and offers the decision on its mark', async () => {
    const records = await designReviewRecords(filed);
    expect(records.gates[0].itemId).toBeNull();
    expect(mark(records)).toBe('gate_pending');
    popover(records);
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  it('leaves another feature, and one of two items with the code, unmarked', async () => {
    const records = await designReviewRecords(filed);
    expect(mark(records, 'AX-10')).toBe('building');
    expect(popover(records, 'AX-10').container.textContent).toBe('');
    const twice = await designReviewRecords(
      [{ title: 'First copy', featureCode: 'AX-1' }, { title: 'Second copy', featureCode: 'AX-1' }]);
    expect(mark(twice)).toBe('building');
  });

  it('marks nothing once the review is decided', async () => {
    expect(mark(await designReviewRecords(filed, { outcome: 'approve' }))).toBe('building');
  });
});
