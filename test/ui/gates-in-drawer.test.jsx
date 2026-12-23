/**
 * COMP-UI-GATES-IN-DRAWER-1 (#62, note G1): a pending Compose gate is approved, revised or killed from its alert drawer row,
 * and the request it sends is the one Review > Gates (GateView) sent: same URL, method and body. Both sides run through the
 * real vision store's `resolveGate` (the drawer gets it through the navigation context, as App provides it); fetch is faked
 * at the boundary and records every request. Fixture gates only.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

vi.mock('mermaid', () => ({
  default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) },
}));

// The store opens its live socket on import. Nothing serves it here, so the refused connection's close used to arrive at an
// arbitrary moment and unplace the records (`snapshotWorkspace: null`); on a slow machine that was mid-test, and the store then
// rightly refused the decision before sending. A socket that never opens or closes leaves the placement to the test.
vi.stubGlobal('WebSocket', class IdleSocket { readyState = 0; send() {} close() {} });

const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { default: GateView } = await import('../../src/components/vision/GateView.jsx');
const { default: NotifyActions } = await import('../../src/components/cockpit/notify/NotifyActions.jsx');
const { composeGateRows, gateStateFor } = await import('../../src/components/cockpit/notify/gatePublishers.js');
const { NavigationContext } = await import('../../src/lib/navigation.jsx');

const GATE = {
  id: 'flow-1:design_gate:0', flowId: 'flow-1', stepId: 'design_gate', itemId: 'item-1', status: 'pending',
  fromPhase: 'design', toPhase: 'blueprint', createdAt: new Date().toISOString(), artifactSnapshot: '# Design\n\nBody text',
};
const ITEMS = [{ id: 'item-1', title: 'Fixture feature' }];

let sent;
beforeEach(() => {
  sent = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/resolve')) sent.push({ url: u.replace(/^https?:\/\/[^/]+/, ''), method: init.method, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' };
  }));
  useVisionStore.setState({ gates: [GATE], items: ITEMS, snapshotWorkspace: 'ws-1' }); // r2: the server's snapshot names its records' workspace
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const drawerRow = () => composeGateRows([GATE], { items: ITEMS, scope: 'ws-1' })[0];
/** App's navigation value, the two members the drawer reads: the store's resolveGate and a gate lookup. */
const navValue = () => ({ resolveGate: useVisionStore.getState().resolveGate, gateOf: (id, scope) => gateStateFor({ gates: useVisionStore.getState().gates, gateId: id, scope, workspaceId: 'ws-1', connected: true }) });
const Drawer = ({ row }) => <NavigationContext.Provider value={navValue()}><NotifyActions row={row} notify={null} /></NavigationContext.Provider>;

/** Drive one outcome in a surface: approve | revise | kill, with the comment typed where it applies. */
async function drive(surface, outcome, comment) {
  // r2: a decision now marks the store's gate decided at once (M2), so each drive starts from the pending gate again.
  useVisionStore.setState({ gates: [GATE] });
  if (surface === 'drawer') {
    render(<Drawer row={drawerRow()} />);
    if (outcome === 'approve') fireEvent.click(screen.getByTestId('gate-approve'));
    else {
      fireEvent.click(screen.getByTestId(outcome === 'revise' ? 'gate-revise' : 'gate-kill'));
      fireEvent.change(screen.getByTestId('gate-comment'), { target: { value: comment } });
      fireEvent.click(screen.getByTestId('gate-submit'));
    }
  } else {
    render(<GateView gates={[GATE]} items={ITEMS} onResolve={useVisionStore.getState().resolveGate} onSelect={() => {}} />);
    if (outcome === 'approve') fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    else {
      fireEvent.click(screen.getByRole('button', { name: outcome === 'revise' ? 'Revise' : 'Kill' }));
      fireEvent.change(screen.getByPlaceholderText(/Feedback|Kill reason/), { target: { value: comment } });
      fireEvent.click(screen.getByRole('button', { name: outcome === 'revise' ? 'Submit' : 'Confirm Kill' }));
    }
  }
  await waitFor(() => expect(sent.length).toBe(1));
  const req = sent[0];
  cleanup();
  sent = [];
  return req;
}

describe('COMP-UI-GATES-IN-DRAWER-1: gate resolving in the alert drawer', () => {
  it('approve, revise and kill from the drawer send the same request Review > Gates sent (one row table)', async () => {
    const rows = [
      { outcome: 'approve', comment: null, want: { outcome: 'approved' } },
      { outcome: 'revise', comment: 'tighten the scope', want: { outcome: 'revised', comment: 'tighten the scope' } },
      { outcome: 'kill', comment: 'superseded', want: { outcome: 'killed', comment: 'superseded' } },
    ];
    for (const r of rows) {
      const drawer = await drive('drawer', r.outcome, r.comment);
      const gateView = await drive('gateview', r.outcome, r.comment);
      // Fix r1 (H1): the drawer's body also names the row's workspace (the server refuses another project's); the rest is
      // GateView's request, field for field.
      // Fix r2 (one door): every surface resolves through the store, which names the records' workspace and URI-encodes the
      // gate id in the path (Express decodes it back), so the drawer's request and GateView's are now equal field for field.
      const { workspaceId, ...rest } = drawer.body;
      expect(workspaceId, r.outcome).toBe('ws-1');
      expect(drawer, r.outcome).toEqual(gateView);
      expect({ ...drawer, body: rest }, r.outcome).toEqual({ url: `/api/vision/gates/${encodeURIComponent(GATE.id)}/resolve`, method: 'POST', body: r.want });
    }
  });

  it('kill needs a reason: the drawer submit is disabled until one is typed, and nothing is sent', () => {
    render(<Drawer row={drawerRow()} />);
    fireEvent.click(screen.getByTestId('gate-kill'));
    expect(screen.getByTestId('gate-submit').disabled).toBe(true);
    fireEvent.click(screen.getByTestId('gate-submit'));
    expect(sent).toEqual([]);
  });

  it('a failed resolve says so in the row and keeps the controls', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 409, json: async () => ({ error: 'gate already resolved' }), text: async () => '' })));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Drawer row={drawerRow()} />);
    fireEvent.click(screen.getByTestId('gate-approve'));
    expect((await screen.findByTestId('gate-error')).textContent).toMatch(/Not resolved/);
    expect(screen.getByTestId('gate-approve')).toBeTruthy();
  });

  it('the drawer row shows the gate artifact snapshot on demand; only open Compose gate rows carry gate controls', () => {
    render(<Drawer row={drawerRow()} />);
    expect(screen.queryByTestId('gate-artifact-body')).toBeNull();
    fireEvent.click(screen.getByTestId('gate-artifact-toggle'));
    expect(screen.getByTestId('gate-artifact-body').textContent).toMatch(/Body text/);
    cleanup();
    const others = [
      { key: 'stratum-gate:run-a:review:0', kind: 'stratum-gate', runId: 'run-a', stepId: 'review', title: 't' },
      { ...drawerRow(), cleared: { action: 'dismissed' } },
      { key: 'alert:x', kind: 'context', title: 't' },
    ];
    for (const row of others) {
      render(<Drawer row={row} />);
      expect(screen.queryByTestId('gate-controls'), row.key).toBeNull();
      cleanup();
    }
  });

  it('with no navigation provider (tests, the mobile shell) a gate row shows no gate controls and sends nothing', () => {
    render(<NotifyActions row={drawerRow()} notify={null} />);
    expect(screen.queryByTestId('gate-controls')).toBeNull();
    expect(sent).toEqual([]);
  });
});
