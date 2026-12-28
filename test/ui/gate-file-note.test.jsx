/** A gate whose file changed after it was opened: the drawer and the phone show the file as it is now and say so; a place
 *  that offers a decision without showing the file sends nothing and says where to read it. */
import React from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));
globalThis.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} addEventListener() {} removeEventListener() {} };
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { default: GateControls } = await import('../../src/components/cockpit/notify/GateControls.jsx');
const { default: GatePromptSheet } = await import('../../src/mobile/components/GatePromptSheet.jsx');
const { GateBannerActions } = await import('../../src/components/vision/ItemDetailPanel.jsx');
const { NavigationContext } = await import('../../src/lib/navigation.jsx');

const GATE = { id: 'f:plan_gate:1', flowId: 'f', stepId: 'plan_gate', itemId: 'i', status: 'pending', createdAt: new Date().toISOString(),
  artifactSnapshot: 'First text', reviewVersion: 'one' };
const CHANGED = { ...GATE, artifactChange: 'changed', artifactNow: 'Second text', reviewVersion: 'two' };
let sent;
beforeEach(() => {
  sent = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    if (String(url).includes('/resolve')) sent.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' };
  }));
  useVisionStore.setState({ gates: [GATE], items: [], snapshotWorkspace: 'ws-1' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const drawer = (gate, resolveGate) => (
  <NavigationContext.Provider value={{ resolveGate, gateOf: () => ({ gate, actionable: true }) }}>
    <GateControls gateId={gate.id} scope="ws-1" />
  </NavigationContext.Provider>
);

it('the drawer stops the old answer, then shows the file as it is now', () => {
  const resolveGate = vi.fn(async () => ({ ok: true }));
  const { rerender } = render(drawer(GATE, resolveGate));
  rerender(drawer(CHANGED, resolveGate));
  expect(screen.getByTestId('gate-approve').disabled).toBe(true);
  expect(screen.getByTestId('gate-file-note').textContent).toMatch(/changed after this gate was opened/);
  fireEvent.click(screen.getByText('Review latest version'));
  expect(screen.getByTestId('gate-artifact-body').textContent).toMatch(/Second text/);
  fireEvent.click(screen.getByTestId('gate-approve'));
  expect(resolveGate).toHaveBeenCalledWith(GATE.id, 'approved', undefined, { workspaceId: 'ws-1', reviewVersion: 'two' });
});

it('a file that may hold keys: its change is told, no text is promised', () => {
  render(drawer({ ...GATE, artifactSnapshot: null, artifactHoldsKeys: true, artifactChange: 'changed' }, vi.fn()));
  expect(screen.getByTestId('gate-file-note').textContent).toBe('The file changed after this gate was opened. It may hold keys, so its text is not kept with the gate.');
});

it('the phone shows the file as it is now', () => {
  render(<GatePromptSheet gate={CHANGED} onResolve={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByTestId('mobile-gate-file-note').textContent).toMatch(/changed after this gate was opened/);
  expect(screen.getByText('Second text')).toBeTruthy();
});

it('a place that does not show the file sends the version it opened with, and nothing once the file changed', async () => {
  const { resolveGate } = useVisionStore.getState();
  const { unmount } = render(<GateBannerActions gate={GATE} onResolveGate={resolveGate} />);
  fireEvent.click(screen.getByText('Approve'));
  await waitFor(() => expect(sent.length).toBe(1));
  expect(sent[0].reviewVersion).toBe('one');
  unmount();
  useVisionStore.setState({ gates: [CHANGED] });
  render(<GateBannerActions gate={CHANGED} onResolveGate={resolveGate} />);
  fireEvent.click(screen.getByText('Approve'));
  await screen.findByText(/Open the gate under Alerts/);
  expect(sent.length).toBe(1);
});
