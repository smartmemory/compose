import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { designReviewRecords } from '../helpers/design-review-fixture.js';

// Nothing serves this page: no request and no socket may reach a Compose that happens to run on this machine.
vi.stubGlobal('WebSocket', class IdleSocket { readyState = 0; send() {} close() {} });
vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' })));

const { gatesForPhase } = await import('../../src/components/roadmap/reader/decisionPaths.js');
const { default: DashboardView } = await import('../../src/components/vision/DashboardView.jsx');
const { deriveHomeSections } = await import('../../src/components/vision/homeSectionsState.js');

const filed = [{ title: 'Alpha export', featureCode: 'AX-1' }, { title: 'Tenth thing', featureCode: 'AX-10' }];
const build = { featureCode: 'AX-1', status: 'running', currentStepId: 'design_gate', flowId: 'flow-build' };
const show = (props) => render(<DashboardView featureCode="AX-1" onResolveGate={() => {}} {...props} />);
const approve = () => screen.queryByRole('button', { name: 'Approve' });

describe('Dashboard: a design review opened before its feature had an item', () => {
  afterEach(cleanup);

  it('lists it under the focused feature, by that feature name', async () => {
    const { items, gates } = await designReviewRecords(filed);
    expect([gates[0].itemId, gates[0].status]).toEqual([null, 'pending']);
    show({ items, gates });
    expect(screen.queryByText('No gates pending.')).toBeNull();
    expect(approve()).toBeTruthy();
    expect(screen.queryByText('Unknown')).toBeNull();
    expect(screen.getAllByText('Alpha export').length).toBe(2); // the feature heading and the approval
  });

  it('opens the review in the matching phase only, while keeping the full board unfiltered', async () => {
    const { items, gates } = await designReviewRecords(filed);
    const board = items.map(item => ({ ...item, phase: item.featureCode === 'AX-1' ? 'Now' : 'Later' }));
    expect(gatesForPhase(board, gates, null)).toBe(gates);
    expect(gatesForPhase(board, gates, 'Later')).toEqual([]);
    const selected = gatesForPhase(board, gates, 'Now');
    expect(selected).toEqual(gates);
    show({ items: board.filter(i => i.phase === 'Now'), allItems: board, gates: selected, allGates: gates });
    expect(approve()).toBeTruthy();
    const conflict = { ...gates[0], itemId: board.find(i => i.phase === 'Later').id };
    for (const phase of ['Now', 'Later']) expect(gatesForPhase(board, [conflict], phase)).toEqual([]);
    const duplicate = { ...board.find(i => i.phase === 'Now'), id: 'copy', phase: 'Later' };
    expect(gatesForPhase([...board, duplicate], gates, 'Now')).toEqual([]);
  });

  it('keeps it off another feature', async () => {
    const { items, gates } = await designReviewRecords(filed);
    show({ items, gates, featureCode: 'AX-10' });
    expect(screen.getByText('No gates pending.')).toBeTruthy();
  });

  it('tells two items with the code apart from one, also when a phase filter hides one of them', async () => {
    const { items, gates } = await designReviewRecords(
      [{ title: 'First copy', featureCode: 'AX-1' }, { title: 'Second copy', featureCode: 'AX-1' }]);
    show({ items: items.filter((item) => item.title === 'First copy'), allItems: items, gates, allGates: gates });
    expect(screen.getByText('No gates pending.')).toBeTruthy();
  });

  it('says a running build of that feature waits at its gate, and only of that feature', async () => {
    const { items, gates } = await designReviewRecords(filed);
    const waiting = (featureCode) => deriveHomeSections({ items, gates, activeBuild: { ...build, featureCode } }).running.waiting;
    expect(waiting('AX-1')).toBe(true);
    expect(waiting('AX-10')).toBe(false);
    expect(deriveHomeSections({ items, gates }).needsYou.gates[0].item?.title).toBe('Alpha export');
  });
});
