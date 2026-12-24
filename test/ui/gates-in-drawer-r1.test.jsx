/**
 * COMP-UI-GATES-IN-DRAWER-1 fix round 1: the review's findings as a user hits them (notes G7-G16), through the real drawer
 * components, the real vision store's `resolveGate` and the real publishers. fetch is faked at the boundary (it records each
 * resolve body and answers what the case needs, after a delay so a second click lands while the first is in flight).
 */
import '../helpers/idle-socket.js'; // first: the store connects when it is loaded
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { default: NotifyActions } = await import('../../src/components/cockpit/notify/NotifyActions.jsx');
const { default: NotifyChip, focusGateRow } = await import('../../src/components/cockpit/notify/NotifyChip.jsx');
const P = await import('../../src/components/cockpit/notify/gatePublishers.js');
const { NavigationContext } = await import('../../src/lib/navigation.jsx');
const { setWorkspaceId } = await import('../../src/lib/wsFetch.js');

const G = { id: 'flow-1:design_gate:0', flowId: 'flow-1', stepId: 'design_gate', round: 0, itemId: 'item-1', status: 'pending', createdAt: '2026-11-20T00:00:00Z' };
let sent; let reply; let ws;
beforeEach(() => {
  sent = []; reply = { ok: true }; ws = 'ws-A';
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    if (String(url).includes('/resolve')) sent.push(JSON.parse(init.body));
    await new Promise((r) => setTimeout(r, 20));
    return { ok: true, status: 200, json: async () => reply, text: async () => '' };
  }));
  useVisionStore.setState({ gates: [G], items: [], connected: true, snapshotWorkspace: 'ws-A' }); // r2: records placed in ws-A
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); setWorkspaceId(null); });

/** App's navigation members the drawer reads (App.jsx `gateOf` is `gateStateFor` over the store and the open workspace). */
const nav = () => ({
  resolveGate: useVisionStore.getState().resolveGate,
  gateOf: (id, scope) => P.gateStateFor({ gates: useVisionStore.getState().gates, gateId: id, scope, workspaceId: ws, connected: useVisionStore.getState().connected }),
});
const Drawer = ({ row }) => <NavigationContext.Provider value={nav()}><NotifyActions row={row} notify={null} /></NavigationContext.Provider>;
const rowIn = (scope, gates = [G]) => P.composeGateRows(gates, { scope })[0];
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const fakeStore = (s) => ({ s, getState() { return this.s; }, subscribe() { return () => {}; }, getInitialState() { return { gates: [] }; } });

describe('COMP-UI-GATES-IN-DRAWER-1 fix r1', () => {
  it('G7 (H1): a row kept from project A cannot decide while project B is open, and a decision names its workspace', async () => {
    ws = 'ws-B';
    render(<Drawer row={rowIn('ws-A')} />);
    expect(screen.getByTestId('gate-approve').disabled).toBe(true);
    expect(screen.getByTestId('gate-unavailable').textContent).toMatch(/another project/);
    fireEvent.click(screen.getByTestId('gate-approve'));
    await tick();
    expect(sent).toEqual([]);
    cleanup();
    ws = 'ws-A';
    render(<Drawer row={rowIn('ws-A')} />);
    fireEvent.click(screen.getByTestId('gate-approve'));
    await waitFor(() => expect(sent).toEqual([{ outcome: 'approved', workspaceId: 'ws-A' }]));
    await tick(); // let the request settle: the store's one-in-flight guard is shared across tests
  });

  it('G7 (H1): disconnected, a kept row is read-only', () => {
    useVisionStore.setState({ connected: false });
    render(<Drawer row={rowIn('ws-A')} />);
    expect(screen.getByTestId('gate-approve').disabled).toBe(true);
    expect(screen.getByTestId('gate-unavailable').textContent).toMatch(/Not connected/);
  });

  it('G8 (H2): the previous project\'s newer build history does not hide this project\'s gates; its own history does', async () => {
    const pubs = []; const sink = { publish: (src, rows) => pubs.push(rows) };
    const hist = [{ startedAt: '2026-11-30T00:00:00Z', flowId: 'a-flow' }];
    P.trackComposeGates({ store: fakeStore({ connected: true, gates: [G], items: [], buildHistory: hist, buildHistoryWorkspace: 'ws-A' }), sink, readWorkspaceId: async () => 'ws-B' });
    await tick(5);
    expect(pubs.at(-1).filter((r) => r.kind === 'compose-gate').map((r) => r.gateId)).toEqual([G.id]);
    pubs.length = 0;
    P.trackComposeGates({ store: fakeStore({ connected: true, gates: [G], items: [], buildHistory: hist, buildHistoryWorkspace: 'ws-B' }), sink, readWorkspaceId: async () => 'ws-B' });
    await tick(5);
    expect(pubs.at(-1).filter((r) => r.kind === 'compose-gate')).toEqual([]);
  });

  it('G8 (H2): a build-history reply that lands after a project switch is dropped, with one WARNING', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setWorkspaceId('ws-A');
    vi.stubGlobal('fetch', vi.fn(async () => { setWorkspaceId('ws-B'); return { ok: true, json: async () => ({ builds: [{ startedAt: '2026-11-30T00:00:00Z' }] }) }; }));
    useVisionStore.setState({ buildHistory: [], buildHistoryWorkspace: null });
    await useVisionStore.getState().fetchBuildHistory();
    expect(useVisionStore.getState().buildHistory).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/previous project dropped/));
  });

  it('G9 (M1): an expired gate is no drawer row, and a reply that did not apply the decision is shown, not read as success', async () => {
    expect(P.composeGateRows([{ ...G, status: 'expired' }], { scope: 'ws-A' })).toEqual([]);
    for (const [r, want] of [
      [{ gateId: G.id, alreadyResolved: true, status: 'expired' }, /expired, so your revise was not recorded/],
      [{ gateId: G.id, alreadyResolved: true, gateOutcome: 'approve', status: 'resolved' }, /already decided \(approve\), so your revise/],
    ]) {
      reply = r;
      render(<Drawer row={rowIn('ws-A')} />);
      fireEvent.click(screen.getByTestId('gate-revise'));
      fireEvent.change(screen.getByTestId('gate-comment'), { target: { value: 'fix it' } });
      fireEvent.click(screen.getByTestId('gate-submit'));
      expect((await screen.findByTestId('gate-error')).textContent).toMatch(want);
      expect(screen.getByTestId('gate-comment').value).toBe('fix it');
      cleanup();
    }
  });

  it('G10 (M2): repeated Enter sends one decision; a second surface during the send is told, and sends nothing', async () => {
    render(<Drawer row={rowIn('ws-A')} />);
    fireEvent.click(screen.getByTestId('gate-revise'));
    const inp = screen.getByTestId('gate-comment');
    fireEvent.change(inp, { target: { value: 'x' } });
    fireEvent.keyDown(inp, { key: 'Enter' });
    fireEvent.keyDown(inp, { key: 'Enter' });
    const other = await useVisionStore.getState().resolveGate(G.id, 'killed', 'from the item panel', { workspaceId: 'ws-A' }); // r3: openers name their project
    expect(other).toEqual({ error: 'A decision for this gate is already being sent', inFlight: true });
    await tick();
    expect(sent).toEqual([{ outcome: 'revised', comment: 'x', workspaceId: 'ws-A' }]);
  });

  it('G11 (M3): a decided dual-source gate does not come back as a Stratum row; a new revision round still shows', () => {
    const strat = (round) => P.stratumGateRows([{ runId: 'flow-1', stepId: 'design_gate', round }]).rows;
    const decided = [{ ...G, status: 'resolved', resolvedAt: '2026-11-21T00:00:00Z', outcome: 'revise' }];
    const publish = (gates) => [...P.composeGateRows(gates, { scope: 'w' }), ...P.decidedGateMarks(gates)];
    expect(P.mergeGateRows([...publish([G]), ...strat(0)]).map((r) => r.kind)).toEqual(['compose-gate']);
    expect(P.mergeGateRows([...publish(decided), ...strat(0)])).toEqual([]);
    expect(P.mergeGateRows([...publish(decided), ...strat(1)]).map((r) => r.key)).toEqual(['stratum-gate:flow-1:design_gate:1']);
  });

  it('G12 (M4): the returning round shows the last round\'s revise instructions and the artifact change', () => {
    const g1 = { ...G, id: 'flow-1:design_gate:1', round: 1, artifactSnapshot: 'new text' };
    useVisionStore.setState({ gates: [{ ...G, status: 'resolved', resolvedAt: '2026-11-21T00:00:00Z', outcome: 'revise', comment: 'tighten scope', artifactSnapshot: 'old text' }, g1] });
    render(<Drawer row={rowIn('ws-A', [g1])} />);
    expect(screen.getByTestId('gate-prior-revision').textContent).toMatch(/Last round asked: tighten scope/);
  });

  it('G13 (M5): a jump to a gate with no owning item opens the tray on that gate\'s row', async () => {
    const itemless = { ...G, itemId: null };
    const sink = (await import('../../src/components/cockpit/subappHost.js')).attentionSink;
    sink.publish(P.COMPOSE_SOURCE, P.composeGateRows([itemless], { scope: 'ws-A' }), { scope: 'ws-A' });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<NavigationContext.Provider value={nav()}><NotifyChip /></NavigationContext.Provider>);
    expect(screen.queryByTestId('notify-tray')).toBeNull();
    focusGateRow(G.id);
    const tray = await screen.findByTestId('notify-tray');
    expect(tray.querySelector(`[data-gate-row="${G.id}"]`)?.getAttribute('data-focused')).toBe('true');
    sink.retire(P.COMPOSE_SOURCE);
  });

  it('G14 (M6): a same-flow gate older than the last build start is stale once that build has ended; kept while it is live', () => {
    const old = { ...G, createdAt: '2026-11-30T00:00:00Z' };
    expect(P.isStaleGate(old, { at: '2026-12-01T00:00:00Z', flowId: 'flow-1', live: false })).toBe(true);
    expect(P.isStaleGate(old, { at: '2026-12-01T00:00:00Z', flowId: 'flow-1', live: true })).toBe(false);
    expect(P.lastBuildStart({ startedAt: '2026-12-01T00:00:00Z', flowId: 'flow-1', status: 'waiting_gate' }, []).live).toBe(true);
    expect(P.lastBuildStart({ startedAt: '2026-12-01T00:00:00Z', flowId: 'flow-1', status: 'complete' }, []).live).toBe(false);
  });

  it('G15 (M7): a failed workspace read is retried while connected, with one WARNING, and the rows come back', async () => {
    vi.useFakeTimers();
    try {
      const warn = vi.fn();
      let n = 0; const pubs = []; const sink = { publish: (src, rows) => pubs.push(rows) };
      P.trackComposeGates({ store: fakeStore({ connected: true, gates: [G], items: [] }), sink, warn, readWorkspaceId: async () => { n += 1; if (n < 3) throw new Error('down'); return 'w'; } });
      await vi.advanceTimersByTimeAsync(P.RETRY_MS[0] + P.RETRY_MS[1] + 10);
      expect(n).toBe(3);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(pubs.at(-1).map((r) => r.gateId)).toEqual([G.id]);
    } finally { vi.useRealTimers(); }
  });

  it('G16 (L1): the reason box takes focus, and Escape closes only the form', () => {
    render(<Drawer row={rowIn('ws-A')} />);
    fireEvent.click(screen.getByTestId('gate-revise'));
    expect(document.activeElement?.dataset?.testid).toBe('gate-comment');
    const bubbled = vi.fn(); document.addEventListener('keydown', bubbled);
    fireEvent.keyDown(screen.getByTestId('gate-comment'), { key: 'Escape' });
    document.removeEventListener('keydown', bubbled);
    expect(screen.queryByTestId('gate-comment')).toBeNull();
    expect(bubbled).not.toHaveBeenCalled();
    expect(screen.getByTestId('gate-controls')).toBeTruthy();
  });
});
