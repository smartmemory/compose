/**
 * COMP-UI-GATES-IN-DRAWER-1 fix round 3: a decision confirmed after a project switch carries the workspace of the gate it
 * was opened for (delta 2 H1). Each opener is replayed with a deferred confirmation: open for A, the switch to B lands
 * while the confirmation is open, confirm. Real vision store `resolveGate`, real DialogProvider; fetch faked at the edge.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));
// The store's vision socket must not reach a real port here: under the full tier its refused connection closes mid-test
// and `onClose` clears `snapshotWorkspace` (useVisionStore.js:348), which turned G25's second click into a "still
// loading" refusal (2 of 2 full runs). A socket that never opens or closes keeps the records this file places.
globalThis.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} addEventListener() {} removeEventListener() {} }; // assigned, not vi.stubGlobal: afterEach unstubs those
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { DialogProvider } = await import('../../src/components/ui/DialogProvider.jsx');
const { default: DashboardView } = await import('../../src/components/vision/DashboardView.jsx');
const { setWorkspaceId } = await import('../../src/lib/wsFetch.js');
const { GatePopover } = await import('../../src/components/vision/GraphView.jsx');
const { GateBannerActions } = await import('../../src/components/vision/ItemDetailPanel.jsx');
const { default: OpsStrip } = await import('../../src/components/cockpit/OpsStrip.jsx');
const { default: NotifyActions } = await import('../../src/components/cockpit/notify/NotifyActions.jsx');
const P = await import('../../src/components/cockpit/notify/gatePublishers.js');
const { NavigationContext } = await import('../../src/lib/navigation.jsx');
const { decisionOpts } = await import('../../src/components/vision/shared/gateDecision.js');

// A and B share the gate id (`<flow>:<step>:<round>` repeats across projects): the H1 precondition.
const G = { id: 'flow-1:design_gate:0', flowId: 'flow-1', stepId: 'design_gate', round: 0, itemId: 'i1', status: 'pending', fromPhase: 'design', createdAt: '2026-11-20T00:00:00Z' };
const items = [{ id: 'i1', title: 'My feature', type: 'feature', featureCode: 'FC-1', lifecycle: { featureCode: 'FC-1' } }];
let sent;
beforeEach(() => {
  sent = [];
  sessionStorage.clear();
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

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const A_KILL = { url: '/api/vision/gates/flow-1%3Adesign_gate%3A0/resolve', outcome: 'killed', comment: 'cancel A', workspaceId: 'ws-A' };
const store = () => useVisionStore.getState();

// Openers, each rendered as the app mounts it (the dialog provider above it).
const Home = () => <DialogProvider><DashboardView items={items} gates={store().gates} featureCode="FC-1" onResolveGate={store().resolveGate} /></DialogProvider>;

it('Home and Graph offer only the current review and history keeps the other rounds without inventing decisions', async () => {
  const { default: GateView } = await import('../../src/components/vision/GateView.jsx');
  const gates = [
    { ...G, id: 'old', status: 'superseded', supersededBy: G.id },
    { ...G, id: 'expired', status: 'expired' }, G,
  ];
  useVisionStore.setState({ gates });
  const home = render(<Home />);
  expect(screen.getAllByText('Approve')).toHaveLength(1);
  home.unmount();
  const graph = render(<Graph />);
  fireEvent.click(screen.getByText('Approve'));
  await waitFor(() => expect(sent[0]?.url).toContain(encodeURIComponent(G.id)));
  graph.unmount();
  useVisionStore.setState({ gates });
  render(<GateView gates={gates} items={items} backLabel="Home" />);
  expect(screen.getByText('Replaced')).toBeTruthy();
  expect(screen.getByText('Expired')).toBeTruthy();
  expect(screen.getByText(/1 approval is waiting/)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/NaN|Invalid Date/);
});

it('normalizes the decision on the receipt, but still rejects a different answer or review', async () => {
  for (const [sentWord, gateOutcome, confirmed, reviewedVersion = 'current'] of [
    ['approved', 'approve', true], ['revised', 'revise', true], ['killed', 'kill', true],
    ['approved', 'kill', false], ['approved', 'approve', false, 'other'],
  ]) {
    const gate = { ...G, reviewVersion: 'current' };
    useVisionStore.setState({ gates: [gate] });
    const response = { gateId: G.id, gateOutcome, reviewedVersion, resolvedAt: '2026-12-11T00:00:00Z' };
    vi.stubGlobal('fetch', vi.fn(async url => new Response(JSON.stringify(String(url).includes('/resolve') ? response : gate),
      { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const out = await store().resolveGate(G.id, sentWord, 'reason', { workspaceId: 'ws-A' });
    if (confirmed) {
      expect(out.error).toBeUndefined();
      expect(store().gates[0].outcome).toBe(gateOutcome);
    } else expect(out.error).toMatch(/unconfirmed/);
  }
});
// GraphView's own popover handler: `resolveGate(id, outcome, comment, decisionOpts(ref))` (GraphView.jsx, GatePopover onResolve).
const Graph = () => <DialogProvider><GatePopover featureCode="FC-1" gates={store().gates} items={items} badgePositions={[{ featureCode: 'FC-1', x: 0, y: 0, nodeId: items.find(i => (i.lifecycle?.featureCode ?? i.featureCode) === 'FC-1')?.id }]}
  onResolve={(id, o, c, ref) => store().resolveGate(id, o, c, decisionOpts(ref))} onClose={() => {}} /></DialogProvider>;
const Panel = () => <GateBannerActions gate={G} onResolveGate={store().resolveGate} />;
const nav = () => ({
  resolveGate: store().resolveGate,
  gateOf: (id, scope) => P.gateStateFor({ gates: store().gates, gateId: id, scope, workspaceId: null, connected: true, recordsWorkspace: store().snapshotWorkspace }),
});
const Drawer = () => <NavigationContext.Provider value={nav()}><NotifyActions row={P.composeGateRows([G], { scope: 'ws-A' })[0]} notify={null} /></NavigationContext.Provider>;

async function dialogKill(view) {
  render(view);
  fireEvent.click(screen.getByText('Kill'));
  await screen.findByText('Kill this gate?');
  fireEvent.change(screen.getByTestId('dialog-input'), { target: { value: 'cancel A' } });
}

describe('COMP-UI-GATES-IN-DRAWER-1 fix r3', () => {
  it('G22 (H1 replay): Home Kill opened for A, switch to B lands, confirm: nothing is sent for B\'s gate', async () => {
    await dialogKill(<Home />);
    switchToB();
    fireEvent.click(screen.getByTestId('dialog-confirm'));
    await tick();
    expect(sent).toEqual([]);
    expect(screen.getByTestId('dialog-error').textContent).toMatch(/^Project changed/);
    expect(screen.getByTestId('dialog-input').value).toBe('cancel A'); // the dialog and its reason stay
  });

  it('G22: Home Kill with no switch goes out scoped to A; Approve too', async () => {
    await dialogKill(<Home />);
    fireEvent.click(screen.getByTestId('dialog-confirm'));
    await waitFor(() => expect(sent).toEqual([A_KILL]));
    fireEvent.click(screen.getByText('Approve'));
    await waitFor(() => expect(sent.map((b) => [b.outcome, b.workspaceId])).toEqual([['killed', 'ws-A'], ['approved', 'ws-A']]));
  });

  it('G23 (graph popover): Kill opened for A, switch to B, confirm: zero POSTs, message shown; no switch: scoped to A', async () => {
    await dialogKill(<Graph />);
    switchToB();
    fireEvent.click(screen.getByTestId('dialog-confirm'));
    await tick();
    expect(sent).toEqual([]);
    expect(screen.getByTestId('dialog-error').textContent).toMatch(/^Project changed/);
    cleanup();
    act(() => { setWorkspaceId('ws-A'); useVisionStore.setState({ snapshotWorkspace: 'ws-A' }); });
    await dialogKill(<Graph />);
    fireEvent.click(screen.getByTestId('dialog-confirm'));
    await waitFor(() => expect(sent.map((b) => [b.outcome, b.comment, b.workspaceId])).toEqual([['kill', 'cancel A', 'ws-A']]));
  });

  it('keeps separate Revise and Kill drafts across item and alert, isolated by project', () => {
    render(<Panel />);
    fireEvent.click(screen.getByText('Revise'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'add another case' } });
    fireEvent.click(screen.getByText('Kill'));
    expect(screen.getByRole('textbox').value).toBe('');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'duplicate' } });
    cleanup();
    render(<Drawer />);
    fireEvent.click(screen.getByTestId('gate-revise'));
    expect(screen.getByTestId('gate-comment').value).toBe('add another case');
    fireEvent.change(screen.getByTestId('gate-comment'), { target: { value: 'add two cases' } });
    cleanup();
    render(<Panel />);
    fireEvent.click(screen.getByText('Kill'));
    expect(screen.getByRole('textbox').value).toBe('duplicate');
    fireEvent.click(screen.getByText('Revise'));
    expect(screen.getByRole('textbox').value).toBe('add two cases');
    cleanup();
    switchToB();
    render(<Panel />);
    fireEvent.click(screen.getByText('Revise'));
    expect(screen.getByRole('textbox').value).toBe('');
    expect(sent).toEqual([]);
  });

  it('G24 (item panel): Kill form opened for A, switch to B, Confirm Kill: zero POSTs, message shown, reason kept; no switch: scoped to A', async () => {
    render(<Panel />);
    fireEvent.click(screen.getByText('Kill'));
    fireEvent.change(screen.getByPlaceholderText('Kill reason (required)...'), { target: { value: 'cancel A' } });
    switchToB();
    fireEvent.click(screen.getByText('Confirm Kill'));
    await tick();
    expect(sent).toEqual([]);
    expect(screen.getByTestId('gate-banner-refusal').textContent).toMatch(/^Project changed/);
    expect(screen.getByPlaceholderText('Kill reason (required)...').value).toBe('cancel A');
    cleanup();
    act(() => { setWorkspaceId('ws-A'); useVisionStore.setState({ snapshotWorkspace: 'ws-A' }); });
    render(<Panel />);
    fireEvent.click(screen.getByText('Kill'));
    expect(screen.getByPlaceholderText('Kill reason (required)...').value).toBe('cancel A');
    fireEvent.change(screen.getByPlaceholderText('Kill reason (required)...'), { target: { value: 'cancel A' } });
    fireEvent.click(screen.getByText('Confirm Kill'));
    await waitFor(() => expect(sent).toEqual([A_KILL]));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    fireEvent.click(screen.getByText('Kill'));
    expect(screen.getByRole('textbox').value).toBe('');
  });

  it('G25 (ops strip): the one-click Approve names the shown project (A); mid-switch (HTTP on B, A shown) it sends nothing', async () => {
    const { container } = render(<OpsStrip />);
    const btn = () => container.querySelector('.ops-strip-approve');
    await waitFor(() => expect(btn()).not.toBeNull());
    // the live channel goes with the page, so A's records are unplaced at once; the moment before that is set by hand
    act(() => { setWorkspaceId('ws-B'); useVisionStore.setState({ snapshotWorkspace: 'ws-A', connected: true }); });
    fireEvent.click(btn());
    await tick();
    expect(sent).toEqual([]);
    act(() => { setWorkspaceId('ws-A'); useVisionStore.setState({ snapshotWorkspace: 'ws-A', connected: true }); });
    fireEvent.click(btn());
    await waitFor(() => expect(sent.map((b) => [b.outcome, b.workspaceId])).toEqual([['approve', 'ws-A']]));
  });

  it('G26 (alert drawer): Kill form on A\'s row, switch to B: the row is not actionable, says why, keeps the reason, sends nothing', async () => {
    const { rerender } = render(<Drawer />);
    fireEvent.click(screen.getByTestId('gate-kill'));
    fireEvent.change(screen.getByTestId('gate-comment'), { target: { value: 'cancel A' } });
    switchToB();
    rerender(<Drawer />); // App re-renders the drawer with a fresh navigation value on the store change
    expect(screen.getByTestId('gate-controls').dataset.actionable).toBe('false');
    expect(screen.getByTestId('gate-comment').value).toBe('cancel A');
    expect(screen.getByTestId('gate-submit').disabled).toBe(true);
    expect(screen.getByTestId('gate-unavailable').textContent.length).toBeGreaterThan(0);
    const out = await store().resolveGate(G.id, 'killed', 'cancel A', { workspaceId: 'ws-A' }); // the row's own send
    expect(out.workspaceMismatch).toBe(true);
    expect(sent).toEqual([]);
  });

  it('G27 (store): a decision that names no workspace is refused, never defaulted to the loaded records', async () => {
    const out = await store().resolveGate(G.id, 'killed', 'cancel A');
    expect(out).toMatchObject({ workspaceMismatch: true });
    expect(out.error).toMatch(/names no project/);
    expect(sent).toEqual([]);
  });
});
