/**
 * COMP-UI-GATES-IN-DRAWER-1 fix round 3: a decision confirmed after a project switch carries the workspace of the gate it
 * was opened for (delta 2 H1). Each opener is replayed with a deferred confirmation: open for A, the switch to B lands
 * while the confirmation is open, confirm. Real vision store `resolveGate`, real DialogProvider; fetch faked at the edge.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { DialogProvider } = await import('../../src/components/ui/DialogProvider.jsx');
const { default: DashboardView } = await import('../../src/components/vision/DashboardView.jsx');
const { setWorkspaceId } = await import('../../src/lib/wsFetch.js');

// A and B share the gate id (`<flow>:<step>:<round>` repeats across projects): the H1 precondition.
const G = { id: 'flow-1:design_gate:0', flowId: 'flow-1', stepId: 'design_gate', round: 0, itemId: 'i1', status: 'pending', fromPhase: 'design', createdAt: '2026-11-20T00:00:00Z' };
const items = [{ id: 'i1', title: 'My feature', type: 'feature', featureCode: 'FC-1' }];
let sent;
beforeEach(() => {
  sent = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    if (String(url).includes('/resolve')) sent.push({ url: String(url), ...JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' };
  }));
  setWorkspaceId('ws-A');
  useVisionStore.setState({ gates: [G], items, connected: true, snapshotWorkspace: 'ws-A' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); setWorkspaceId(null); });

// The switch finishing: B's HTTP workspace and B's records (same gate id, B's own gate) are both in place.
const switchToB = () => act(() => { setWorkspaceId('ws-B'); useVisionStore.setState({ snapshotWorkspace: 'ws-B', gates: [{ ...G }] }); });

describe('COMP-UI-GATES-IN-DRAWER-1 fix r3', () => {
  it('G22 (H1 replay): Home Kill opened for A, switch to B lands, confirm: nothing is sent for B\'s gate', async () => {
    render(<DialogProvider><DashboardView items={items} gates={useVisionStore.getState().gates} featureCode="FC-1" onResolveGate={useVisionStore.getState().resolveGate} /></DialogProvider>);
    fireEvent.click(screen.getByText('Kill'));
    await screen.findByText('Kill this gate?');
    fireEvent.change(screen.getByTestId('dialog-input'), { target: { value: 'cancel A' } });
    switchToB();
    fireEvent.click(screen.getByTestId('dialog-confirm'));
    await new Promise((r) => setTimeout(r, 30));
    expect(sent).toEqual([]);
  });
});
