/**
 * COMP-UI-GATES-IN-DRAWER-1 fix round 2: the delta review's findings as a user hits them (notes G17+), through the real
 * drawer, the real vision store's `resolveGate` and the real publishers. fetch is faked at the boundary.
 */
import '../helpers/idle-socket.js'; // first: the store connects when it is loaded
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { default: NotifyActions } = await import('../../src/components/cockpit/notify/NotifyActions.jsx');
const P = await import('../../src/components/cockpit/notify/gatePublishers.js');
const { rowTarget } = await import('../../src/components/cockpit/notify/notifyLogic.js');
const { NavigationContext } = await import('../../src/lib/navigation.jsx');
const { setWorkspaceId } = await import('../../src/lib/wsFetch.js');

const G = { id: 'flow-1:design_gate:0', flowId: 'flow-1', stepId: 'design_gate', round: 0, itemId: 'item-1', status: 'pending', createdAt: '2026-11-20T00:00:00Z' };
const U = { id: '6f1c2b9e-7d4a-4c1e-9b0a-2f3e4d5c6b7a', itemId: 'item-1', status: 'pending', createdAt: '2026-11-20T00:00:00Z' };
let sent; let reply; let ws;
beforeEach(() => {
  sent = []; reply = { ok: true }; ws = 'ws-A';
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    if (String(url).includes('/resolve')) sent.push(JSON.parse(init.body));
    await new Promise((r) => setTimeout(r, 20));
    return { ok: true, status: 200, json: async () => reply, text: async () => '' };
  }));
  setWorkspaceId('ws-A');
  useVisionStore.setState({ gates: [G, U], items: [], connected: true, snapshotWorkspace: 'ws-A' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); setWorkspaceId(null); });

const nav = () => ({
  resolveGate: useVisionStore.getState().resolveGate,
  gateOf: (id, scope) => P.gateStateFor({ gates: useVisionStore.getState().gates, gateId: id, scope, workspaceId: ws, connected: useVisionStore.getState().connected, recordsWorkspace: useVisionStore.getState().snapshotWorkspace }),
});
const Drawer = ({ row }) => <NavigationContext.Provider value={nav()}><NotifyActions row={row} notify={null} /></NavigationContext.Provider>;
const rowOf = (scope, gate) => P.composeGateRows([gate], { scope })[0];
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

describe('COMP-UI-GATES-IN-DRAWER-1 fix r2', () => {
  it('G17 (H1): the item panel path (no workspace given) sends nothing while the records are project A\'s and B is open', async () => {
    setWorkspaceId('ws-B'); // B's HTTP workspace refresh landed; B's vision snapshot has not
    expect(useVisionStore.getState().snapshotWorkspace).toBeNull(); // the live channel goes with the page, A's records are unplaced at once
    useVisionStore.setState({ snapshotWorkspace: 'ws-A', connected: true }); // the moment before that: the guard itself
    const out = await useVisionStore.getState().resolveGate(G.id, 'killed', 'from A', { workspaceId: 'ws-A' }); // r3: the panel names the project it showed
    expect(sent).toEqual([]);
    expect(out.error).toMatch(/another project/);
    setWorkspaceId('ws-A');
    useVisionStore.setState({ snapshotWorkspace: 'ws-A', connected: true });
    const ok = await useVisionStore.getState().resolveGate(G.id, 'approved', undefined, { workspaceId: 'ws-A' });
    expect(sent).toEqual([{ outcome: 'approved', workspaceId: 'ws-A' }]);
    expect(ok.error).toBeUndefined();
  });

  it('G17 (H1): a row\'s Open carries its workspace', () => {
    expect(rowTarget(rowOf('ws-A', G))).toEqual({ to: 'gate', id: G.id, workspaceId: 'ws-A' });
  });

  it('G18 (UUID): a UUID gate in the open project is actionable from the drawer and sends its own id', async () => {
    const row = rowOf('ws-A', U);
    expect(row.gateRef).toEqual({ workspaceId: 'ws-A', gateId: U.id });
    expect(P.gateKeyOf(row.key).scope).toBe('ws-A');
    render(<Drawer row={row} />);
    expect(screen.getByTestId('gate-approve').disabled).toBe(false);
    fireEvent.click(screen.getByTestId('gate-approve'));
    await waitFor(() => expect(sent).toEqual([{ outcome: 'approved', workspaceId: 'ws-A' }]));
    await tick();
  });

  it('G19 (M1): a lazily expired gate is re-read after the refused send, so it stops being offered', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      if (String(url).includes('/resolve')) { sent.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ alreadyResolved: true, status: 'expired' }) }; }
      return { ok: true, status: 200, json: async () => ({ ...G, status: 'expired' }) };
    }));
    await useVisionStore.getState().resolveGate(G.id, 'approved', undefined, { workspaceId: 'ws-A' });
    expect(sent).toHaveLength(1);
    expect(useVisionStore.getState().gates.find((g) => g.id === G.id).status).toBe('expired');
    expect(P.gateStateFor({ gates: useVisionStore.getState().gates, gateId: G.id, scope: 'ws-A', workspaceId: 'ws-A', connected: true, recordsWorkspace: 'ws-A' }).actionable).toBe(false);
  });

  it('G20 (M2): an applied decision marks the gate decided at once, so a late broadcast cannot let a second send through', async () => {
    await useVisionStore.getState().resolveGate(G.id, 'approved', undefined, { workspaceId: 'ws-A' });
    expect(useVisionStore.getState().gates.find((g) => g.id === G.id).status).toBe('resolved');
    const st = P.gateStateFor({ gates: useVisionStore.getState().gates, gateId: G.id, scope: 'ws-A', workspaceId: 'ws-A', connected: true, recordsWorkspace: 'ws-A' });
    expect(st.actionable).toBe(false);
  });

  it('G21 (M4, M7): rows whose records are not loaded show no gate and no prior round; a failed provider read falls back to the server stamp', () => {
    const loading = P.gateStateFor({ gates: [G], gateId: G.id, scope: 'ws-A', workspaceId: 'ws-A', connected: true, recordsWorkspace: null });
    expect(loading).toMatchObject({ gate: null, prior: null, actionable: false });
    expect(loading.why).toMatch(/still loading/);
    const noProvider = P.gateStateFor({ gates: [G], gateId: G.id, scope: 'ws-A', workspaceId: null, connected: true, recordsWorkspace: 'ws-A' });
    expect(noProvider.actionable).toBe(true);
  });
});
