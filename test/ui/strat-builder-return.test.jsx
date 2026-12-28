/**
 * COMP-V2-ACCEPTANCE-FIXES-1 N7: opening a run and coming back to the builder keeps the opened workflow, its version and an unsaved
 * edit. The real room, the real builder, a fake client that never fetches.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import StratumView from '../../src/components/cockpit/StratumView.jsx';
import { resetPaneMemory } from '../../src/components/cockpit/PaneSwitcher.jsx';
import { requestRoomFocus, resetRoomFocus } from '../../src/components/cockpit/roomFocus.js';

const linked = typeof __STRATUM_UI__ !== 'undefined' && __STRATUM_UI__;
const at = '2026-12-24T00:00:00Z';
const doc = (id) => ({ version: 1, contracts: { Result: { summary: 'string' } }, flows: { entry: 'main', main: { input: {}, output: { from: id, contract: 'Result' }, steps: [{ id, do: 'write it', agent: 'claude' }] } } });
const host = (id) => ({ workspace: { id, root: `/tmp/${id}` } });
const pane = (name) => screen.getByRole('tab', { name });
const ids = (client) => client.saveSpec.mock.calls.at(-1)[1].flows.main.steps.map((s) => s.id);

let n = 0;
let ws;
function clientWith() {
  return {
    versionedSpecs: true,
    listRuns: vi.fn(async () => [{ id: 'r1', flowName: 'flow-r1', status: 'running', displayStatus: 'running', stepCount: 1, completedSteps: 0, currentStepId: 'g', round: 0, startedAt: at, updatedAt: at, spent: {}, waitingGates: 0 }]),
    getRun: vi.fn(async () => null), listGates: vi.fn(async () => []), resolveGate: vi.fn(),
    getRunSpec: vi.fn(async () => doc('from_run')),
    listSpecs: vi.fn(async () => [{ name: 'site' }, { name: 'other' }]),
    readSpec: vi.fn(async (name) => ({ spec: doc(`${name}_step`), version: `${name}-version-1`, workflowVersion: `${name}-version-1` })),
    saveSpec: vi.fn(async (name) => ({ ok: true, name, created: false, version: `${name}-version-2`, workflowVersion: `${name}-version-2` })),
  };
}
async function openSite(client) {
  fireEvent.click(pane('New pipeline'));
  await waitFor(() => expect(screen.getByRole('option', { name: 'site' })).toBeTruthy());
  fireEvent.change(screen.getByTestId('builder-open'), { target: { value: 'site' } });
  await waitFor(() => expect(screen.getByTestId('builder-status').textContent).toBe('Opened site'));
}
const addStep = () => fireEvent.click(screen.getByRole('button', { name: 'add set step' }));
const save = async () => { await act(async () => { screen.getByTestId('builder-save').click(); }); };

describe.skipIf(!linked)('the builder keeps what was open', () => {
  beforeEach(() => { resetPaneMemory(); resetRoomFocus(); ws = `ws-${++n}`; vi.stubGlobal('fetch', vi.fn(() => { throw new Error('a component fetched'); })); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('opening a run and coming back keeps the workflow, its version and the unsaved edit', async () => {
    const client = clientWith();
    render(<StratumView client={client} host={host(ws)} />);
    await openSite(client);
    addStep(); // and at once away, inside the builder's 400 ms
    act(() => requestRoomFocus('stratum', { kind: 'run', id: 'r1' }));
    expect(screen.queryByTestId('stratum-builder-pane')).toBeNull();
    fireEvent.click(pane('New pipeline'));
    expect(screen.getByTestId('builder-save-name').value).toBe('site');
    expect(screen.getByTestId('stratum-builder-pane').textContent).toContain('site-versi');
    await save();
    expect(client.saveSpec.mock.calls[0][0]).toBe('site');
    expect(client.saveSpec.mock.calls[0][2]).toBe('site-version-1');
    expect(ids(client)).toHaveLength(2);
    expect(ids(client)[0]).toBe('site_step');
  });

  it('leaving the whole room keeps it too, and another project never sees it', async () => {
    const client = clientWith();
    const first = render(<StratumView client={client} host={host(ws)} />);
    await openSite(client);
    addStep();
    first.unmount();
    const other = render(<StratumView client={client} host={host(`${ws}-b`)} />);
    fireEvent.click(pane('New pipeline'));
    expect(screen.getByTestId('builder-save-name').value).toBe('');
    other.unmount();
    render(<StratumView client={client} host={host(ws)} />);
    fireEvent.click(pane('New pipeline'));
    expect(screen.getByTestId('builder-save-name').value).toBe('site');
    await save();
    expect(ids(client)).toHaveLength(2);
  });

  it('a run opened in the builder is not read again over an edit', async () => {
    const client = clientWith();
    render(<StratumView client={client} host={host(ws)} />);
    act(() => requestRoomFocus('stratum', { kind: 'flow', runId: 'r1' }));
    await waitFor(() => expect(screen.getByTestId('builder-status').textContent).toContain("Opened run r1's spec"));
    addStep();
    fireEvent.click(pane('Runs'));
    fireEvent.click(pane('New pipeline'));
    await act(async () => {});
    expect(client.getRunSpec).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByTestId('builder-save-name'), { target: { value: 'copy' } });
    await save();
    expect(ids(client)).toHaveLength(2);
  });

  it('opening another workflow over an unsaved edit sets it aside, and one button brings it back with its version', async () => {
    const client = clientWith();
    render(<StratumView client={client} host={host(ws)} />);
    await openSite(client);
    expect(screen.queryByTestId('builder-aside')).toBeNull();
    addStep();
    fireEvent.change(screen.getByTestId('builder-open'), { target: { value: 'other' } });
    await waitFor(() => expect(screen.getByTestId('builder-status').textContent).toBe('Opened other'));
    fireEvent.click(screen.getByTestId('builder-aside'));
    expect(screen.getByTestId('builder-save-name').value).toBe('site');
    expect(screen.queryByTestId('builder-aside')).toBeNull();
    await save();
    expect(client.saveSpec.mock.calls[0][2]).toBe('site-version-1');
    expect(ids(client)).toHaveLength(2);
  });

  it('a workflow with nothing unsaved in it is replaced without a word', async () => {
    const client = clientWith();
    render(<StratumView client={client} host={host(ws)} />);
    await openSite(client);
    addStep();
    await save();
    fireEvent.change(screen.getByTestId('builder-open'), { target: { value: 'other' } });
    await waitFor(() => expect(screen.getByTestId('builder-status').textContent).toBe('Opened other'));
    expect(screen.queryByTestId('builder-aside')).toBeNull();
  });

  it('a save that ends after the pane left the screen still moves the version on', async () => {
    const client = clientWith();
    let done;
    client.saveSpec = vi.fn(() => new Promise((resolve) => { done = resolve; }));
    render(<StratumView client={client} host={host(ws)} />);
    await openSite(client);
    addStep();
    fireEvent.click(screen.getByTestId('builder-save'));
    fireEvent.click(pane('Runs'));
    await act(async () => { done({ ok: true, name: 'site', created: false, version: 'site-version-2' }); });
    fireEvent.click(pane('New pipeline'));
    fireEvent.click(screen.getByTestId('builder-save'));
    expect(client.saveSpec.mock.calls[1][2]).toBe('site-version-2');
    await act(async () => { done({ ok: true, name: 'site', created: false, version: 'site-version-3' }); });
  });
});
