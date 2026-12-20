/**
 * COMP-UI-GATES-IN-DRAWER-1 (note G5): Cmd+K does not open on "Blocked items" (it listed Compose's own roadmap). The default
 * keeps the pending gates; a blocked item is still one search away. Real vision store, fixture items and gates.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { default: CommandPalette } = await import('../../src/components/vision/shared/CommandPalette.jsx');

const ITEMS = [
  { id: 'b1', title: 'Stuck thing', type: 'feature', status: 'blocked' },
  { id: 'p1', title: 'Planned thing', type: 'feature', status: 'planned' },
];
const GATE = { id: 'f:design_gate:0', itemId: 'p1', status: 'pending', stepId: 'design_gate', fromPhase: 'design', toPhase: 'blueprint' };

afterEach(cleanup);

describe('Cmd+K default (COMP-UI-GATES-IN-DRAWER-1)', () => {
  it('opens with no Blocked items section; pending gates stay; a blocked item is found by search', () => {
    useVisionStore.setState({ items: ITEMS, gates: [GATE], sessions: [] });
    const onSelectGate = vi.fn();
    render(<CommandPalette open onClose={() => {}} onSelectItem={() => {}} onSelectGate={onSelectGate} />);
    expect(screen.queryByText(/Blocked Items/i)).toBeNull();
    expect(screen.queryByText('Stuck thing')).toBeNull();
    expect(screen.getByText('Pending Gates')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/Search items/), { target: { value: 'stuck' } });
    expect(screen.getByText('Stuck thing')).toBeTruthy();
  });

  it('with no pending gate the default is empty and says how to search', () => {
    useVisionStore.setState({ items: ITEMS, gates: [], sessions: [] });
    render(<CommandPalette open onClose={() => {}} onSelectItem={() => {}} onSelectGate={() => {}} />);
    expect(screen.getByText(/No pending gates\. Type to search/)).toBeTruthy();
    expect(screen.queryByText('Stuck thing')).toBeNull();
  });
});

it('keeps a previous project’s published work and pending gates out of search', async () => {
  const { publishOverviewWork } = await import('../../src/overview/searchBridge.js');
  const clear = publishOverviewWork('atlas', [{ id: 'effort', name: 'Shared label in Atlas' }]);
  try {
    useVisionStore.setState({ items: ITEMS, gates: [GATE], sessions: [] });
    const palette = workspaceId => <CommandPalette open workspaceId={workspaceId}
      recordsReady={workspaceId === 'atlas'} onClose={() => {}} onSelectWork={() => {}} />;
    const { rerender } = render(palette('beacon'));
    expect(screen.queryByText('Pending Gates')).toBeNull();
    const input = screen.getByLabelText('Search Compose');
    fireEvent.change(input, { target: { value: 'shared label' } });
    expect(screen.queryByText('Shared label in Atlas')).toBeNull();
    rerender(palette('atlas'));
    expect(screen.getByText('Shared label in Atlas')).toBeTruthy();
    rerender(palette('beacon'));
    expect(screen.queryByText('Shared label in Atlas')).toBeNull();
  } finally {
    clear();
  }
});
