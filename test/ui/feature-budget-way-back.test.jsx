/**
 * From the warning that a feature is at its limit to the budget of that feature, and back to what was open before, on the real
 * App with the real store and alerts. `fetch` is faked at the boundary, the socket never connects.
 */
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

class StubSocket { constructor() { this.readyState = 0; } close() {} send() {} addEventListener() {} removeEventListener() {} }
vi.stubGlobal('WebSocket', StubSocket);

const LIMIT = { usd: 1, setBy: 'sam', setAt: '2026-12-24T12:00:00.000Z' };
const loop = { usedIterations: 0, maxTotal: null, remaining: null, rounds: { used: 0, state: 'complete' } };
const BUDGET = {
  featureCode: 'FEAT-1', feature_total: { usedIterations: 0, usedActions: 0, totalTimeMs: 0 }, per_loop_type: { review: loop, coverage: loop }, computed_at: '',
  money: { spend: { state: 'complete', usd: 2, calls: 1, unpricedCalls: 0, estimatedCalls: 0, buildsWithoutCalls: 0, damagedLines: 0 }, revision: 1, ceiling: LIMIT, changes: [], reached: true, unsure: false, atCeiling: 'warn' },
};
const answers = (url) => {
  if (url.endsWith('/api/workspace')) return { id: 'ws-a', root: '/w/ws-a' };
  if (url.endsWith('/budget/limits')) return { limits: [{ featureCode: 'FEAT-1', title: 'Checkout', text: 'It has reached its limit.', stops: false }] };
  if (url.includes('/api/lifecycle/budget?')) return BUDGET;
  return {};
};
globalThis.fetch = vi.fn(async (url) => ({ ok: true, status: 200, json: async () => answers(String(url)), text: async () => '' }));

const { default: App } = await import('../../src/App.jsx');
const { WorkspaceProvider } = await import('../../src/contexts/WorkspaceContext.jsx');
const { DialogProvider } = await import('../../src/components/ui/DialogProvider.jsx');
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { attentionSink } = await import('../../src/components/cockpit/subappHost.js');
const { openAlertsTray } = await import('../../src/components/cockpit/notify/NotifyChip.jsx');

const item = (id, title, code) => ({ id, title, type: 'feature', status: 'in_progress', phase: 'build', files: [], lifecycle: { featureCode: code, currentPhase: 'design' } });

beforeAll(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); useVisionStore.setState({ items: [], snapshotWorkspace: null }); });

async function openWarning() {
  await waitFor(() => expect(attentionSink.read().some((row) => row.kind === 'feature-limit')).toBe(true));
  act(() => { openAlertsTray(); });
  const row = await waitFor(() => screen.getAllByTestId('notify-row').find((r) => r.getAttribute('data-kind') === 'feature-limit') ?? expect.fail('no warning'));
  fireEvent.click(within(row).getByTestId('notify-row-action'));
}

describe('the warning leads to its feature and back', () => {
  it('to the budget, and back to the item that was open', async () => {
    render(<WorkspaceProvider><DialogProvider><App /></DialogProvider></WorkspaceProvider>);
    await waitFor(() => expect(attentionSink.read().some((row) => row.kind === 'feature-limit')).toBe(true));
    act(() => useVisionStore.setState({ snapshotWorkspace: 'ws-a', items: [item('i-1', 'Checkout', 'FEAT-1'), item('i-2', 'Search', 'FEAT-2')] }));
    act(() => { window.dispatchEvent(new CustomEvent('compose:select-feature', { detail: { featureCode: 'FEAT-2' } })); });
    await waitFor(() => expect(screen.getByTestId('focus-feature').textContent).toContain('FEAT-2'));
    await openWarning();
    await waitFor(() => expect(screen.getByTestId('focus-feature').textContent).toContain('FEAT-1'));
    fireEvent.click(await screen.findByTestId('budget-back'));
    await waitFor(() => expect(screen.getByTestId('focus-feature').textContent).toContain('FEAT-2'));
    expect(screen.queryByTestId('budget-back')).toBeNull();
  }, 30000);

  it('back to nothing when nothing was open; a warning of another project opens nothing', async () => {
    render(<WorkspaceProvider><DialogProvider><App /></DialogProvider></WorkspaceProvider>);
    act(() => useVisionStore.setState({ snapshotWorkspace: 'ws-other', items: [item('i-1', 'Checkout', 'FEAT-1')] }));
    await openWarning();
    expect(screen.queryByTestId('budget-panel')).toBeNull();
    act(() => useVisionStore.setState({ snapshotWorkspace: 'ws-a' }));
    await openWarning();
    fireEvent.click(await screen.findByTestId('budget-back'));
    await waitFor(() => expect(screen.queryByTestId('budget-panel')).toBeNull());
  }, 30000);
});
