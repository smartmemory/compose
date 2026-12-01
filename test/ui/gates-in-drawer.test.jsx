/**
 * COMP-UI-GATES-IN-DRAWER-1 (#62, note G1): a pending Compose gate is approved, revised or killed from its alert drawer row,
 * and the request it sends is the one Review > Gates (GateView) sent: same URL, method and body. Both sides run through the
 * real vision store's `resolveGate`; fetch is faked at the boundary and records every request. Fixture gates only.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

vi.mock('mermaid', () => ({
  default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) },
}));

const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { default: GateView } = await import('../../src/components/vision/GateView.jsx');
const { default: NotifyActions } = await import('../../src/components/cockpit/notify/NotifyActions.jsx');
const { composeGateRows } = await import('../../src/components/cockpit/notify/gatePublishers.js');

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
  useVisionStore.setState({ gates: [GATE], items: ITEMS });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const drawerRow = () => composeGateRows([GATE], { items: ITEMS, scope: 'ws-1' })[0];

/** Drive one outcome in a surface: approve | revise | kill, with the comment typed where it applies. */
async function drive(surface, outcome, comment) {
  if (surface === 'drawer') {
    render(<NotifyActions row={drawerRow()} notify={null} />);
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
      expect(drawer, r.outcome).toEqual(gateView);
      expect(drawer, r.outcome).toEqual({ url: `/api/vision/gates/${GATE.id}/resolve`, method: 'POST', body: r.want });
    }
  });

  it('kill needs a reason: the drawer submit is disabled until one is typed, and nothing is sent', () => {
    render(<NotifyActions row={drawerRow()} notify={null} />);
    fireEvent.click(screen.getByTestId('gate-kill'));
    expect(screen.getByTestId('gate-submit').disabled).toBe(true);
    fireEvent.click(screen.getByTestId('gate-submit'));
    expect(sent).toEqual([]);
  });

  it('a failed resolve says so in the row and keeps the controls', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 409, json: async () => ({ error: 'gate already resolved' }), text: async () => '' })));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<NotifyActions row={drawerRow()} notify={null} />);
    fireEvent.click(screen.getByTestId('gate-approve'));
    expect((await screen.findByTestId('gate-error')).textContent).toMatch(/Not resolved/);
    expect(screen.getByTestId('gate-approve')).toBeTruthy();
  });

  it('the drawer row shows the gate artifact snapshot on demand; only open Compose gate rows carry gate controls', () => {
    render(<NotifyActions row={drawerRow()} notify={null} />);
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
      render(<NotifyActions row={row} notify={null} />);
      expect(screen.queryByTestId('gate-controls'), row.key).toBeNull();
      cleanup();
    }
  });
});
