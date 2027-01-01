/**
 * A14 P1: the project's decided approvals can be reached and read again, also those linked to no feature. On the real App and the
 * real store, with 1 waiting approval and 6 decided ones of which 3 are linked to nothing. `fetch` answers at the boundary and
 * records every write, the live socket never connects: the test puts the records where the server's first message would.
 */
import '../helpers/idle-socket.js'; // first: the store connects when it is loaded
import React from 'react';
import { WorkspaceProvider } from '../../src/contexts/WorkspaceContext.jsx';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));

const { default: App } = await import('../../src/App.jsx');
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');

const at = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const ITEMS = [
  { id: 'i1', title: 'Search page', type: 'feature', phase: 'planning', status: 'in_progress' },
  { id: 'i2', title: 'Export page', type: 'feature', phase: 'planning', status: 'complete' },
];
const decided = (id, itemId, outcome, h, more) => ({ id: `${id}:design_gate:1`, flowId: id, stepId: 'design_gate', round: 1, itemId, status: 'resolved', outcome, createdAt: at(h + 1), resolvedAt: at(h), resolvedBy: 'human', comment: `note ${id}`, ...more });
const GATES = [
  { id: 'w1:plan_gate:1', flowId: 'w1', stepId: 'plan_gate', round: 1, itemId: 'i1', status: 'pending', createdAt: at(1) },
  decided('d1', 'i1', 'approved', 2), decided('d2', 'i2', 'revised', 3), decided('d3', 'i2', 'killed', 4),
  decided('d4', null, 'approved', 5), decided('d5', null, 'revised', 6), decided('d6', null, 'killed', 7, { resolvedBy: 'system', policyMode: 'skip' }),
];

let writes;
beforeEach(() => {
  writes = [];
  localStorage.clear(); sessionStorage.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    if (/\/resolve\b/.test(String(url))) writes.push(String(url));
    const body = String(url).includes('/api/workspace') ? { id: 'ws-a', root: '/w/ws-a' } : {};
    return { ok: true, status: 200, json: async () => body, text: async () => '' };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.history.pushState({}, '', '/'); });

async function open(search, gates = GATES) {
  window.history.pushState({}, '', '/' + search);
  render(<WorkspaceProvider><App /></WorkspaceProvider>);
  await act(async () => { useVisionStore.setState({ items: ITEMS, gates: useVisionStore.getInitialState().gates, connected: true }); });
  await act(async () => { useVisionStore.setState({ gates, snapshotWorkspace: 'ws-a' }); });
}
const page = () => screen.findByTestId('approvals-history');
const rows = (el) => within(el).queryAllByTestId('decided-approval');
const view = () => new URLSearchParams(window.location.search).get('view');

describe('A14 P1: every decided approval of the project', () => {
  it('an approval of a deleted item names the later item only when its design was verified for it', async () => {
    const filed = { ...ITEMS[0], featureCode: 'SP-1' };
    const gone = { flowId: 'design-SP-1', itemId: 'old', deletedItem: { title: 'First search page', type: 'feature', featureCode: 'SP-1', deletedAt: at(1) } };
    await open('?view=gates', [decided('d1', null, 'approved', 2, gone), decided('d2', null, 'approved', 3, { ...gone, round: 2, reusedFor: ['i1'] })]);
    await act(async () => { useVisionStore.setState({ items: [filed, ITEMS[1]] }); });
    const [bare, reused] = rows(await page());
    expect(bare.textContent).toContain('First search page (deleted)');
    expect(bare.textContent).not.toContain('reused for');
    expect(reused.textContent).toContain('First search page (deleted)');
    expect(reused.textContent).toContain('Same design reused for Search page');
  });

  for (const status of ['expired', 'superseded']) it('search opens the exact unlinked ' + status + ' review without a decision time', async () => {
    const closed = { ...GATES[0], id: 'old-review', itemId: null, fromPhase: 'specification', status };
    await open('?view=build-history', [closed, ...GATES]);
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const search = await screen.findByPlaceholderText(/Search items/);
    fireEvent.change(search, { target: { value: 'specification' } });
    fireEvent.click((await screen.findAllByText(status))[0]);
    const history = await page();
    await waitFor(() => {
      const highlighted = rows(history).filter(el => el.dataset.highlighted === 'true');
      expect(highlighted).toHaveLength(1);
      expect(highlighted[0].textContent).toContain(status === 'expired' ? 'Expired' : 'Replaced');
    });
    expect(writes).toEqual([]);
  });

  it('a later round leaves the prior human decision visible and read-only', async () => {
    const [waiting] = GATES;
    await open('?view=gates', [waiting, decided('old', 'i1', 'revised', 2, { supersededBy: waiting.id })]);
    const history = await page();
    const prior = within(history).getByTestId('decided-approval');
    expect(prior.textContent).toMatch(/Revised/);
    expect(prior.textContent).toContain('note old');
    expect(prior.textContent).not.toMatch(/Replaced/);
    expect(within(prior).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(writes).toEqual([]);
  });

  it('older questions without a current item remain actionable through Open waiting approvals', async () => {
    const gone = { title: 'Old stock check', type: 'task', deletedAt: at(1) };
    const waiting = { ...GATES[0], itemId: null, createdAt: at(4), summary: 'Review the older plan' };
    await open('?view=gates', [waiting, decided('deleted', 'gone', 'approved', 3, { deletedItem: gone })]);
    await act(async () => { useVisionStore.setState({
      buildHistoryWorkspace: 'ws-a', buildHistory: [{ flowId: 'unrelated', startedAt: at(2) }],
    }); });
    const el = await page();
    expect(el.textContent).toContain('1 approval is waiting');
    fireEvent.click(within(el).getByRole('button', { name: 'Open waiting approvals' }));
    const tray = await screen.findByTestId('notify-tray');
    const row = await within(tray).findByText(/Review the older plan/);
    expect(within(row.closest('[data-gate-row]')).getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(within(el).getByTestId('decided-approval').textContent).toContain('Old stock check (deleted)');
    expect(writes).toEqual([]);
    await act(async () => { useVisionStore.setState({ buildHistory: [], buildHistoryWorkspace: null }); });
  });

  it('?view=gates shows all six decided, the unlinked ones too, read-only, and says what is still waiting', async () => {
    await open('?view=gates');
    const el = await page();
    expect(view()).toBe('gates');
    expect(screen.getByTestId('room-name').textContent).toBe('Review');
    const text = rows(el).map((r) => r.textContent);
    expect(text.map((t) => /note (d\d)/.exec(t)?.[1])).toEqual(['d1', 'd2', 'd3', 'd4', 'd5', 'd6']); // newest first
    expect(text.map((t) => /Search page|Export page|Not linked to a feature/.exec(t)?.[0])).toEqual(
      ['Search page', 'Export page', 'Export page', 'Not linked to a feature', 'Not linked to a feature', 'Not linked to a feature']);
    expect(text.map((t) => /Approved|Revised|Killed/.exec(t)?.[0])).toEqual(['Approved', 'Revised', 'Killed', 'Approved', 'Revised', 'Killed']);
    expect(el.textContent).toContain('1 approval is waiting');
    expect(within(el).queryAllByRole('button').map((b) => b.textContent)).toEqual(['Back to Monitor', 'Open waiting approvals']);
    expect(within(el).queryAllByRole('textbox')).toEqual([]);

    // the waiting one is where approvals are decided, the alerts drawer
    fireEvent.click(within(el).getByRole('button', { name: 'Open waiting approvals' }));
    const tray = await screen.findByTestId('notify-tray');
    await waitFor(() => expect(within(tray).getAllByTestId('notify-row').filter((r) => r.dataset.kind === 'compose-gate')).toHaveLength(1));
    expect(writes).toEqual([]);
  }, 30000);

  it('is reached from the alerts drawer, and goes back to where the person was, resolving nothing', async () => {
    await open('?view=build-history');
    fireEvent.click(await screen.findByTestId('notify-chip'));
    fireEvent.click(within(await screen.findByTestId('notify-tray')).getByRole('button', { name: 'Decided approvals' }));
    const el = await page();
    expect(rows(el)).toHaveLength(6);
    expect(screen.queryByTestId('notify-tray')).toBeNull();
    fireEvent.click(within(el).getByRole('button', { name: 'Back to Delivery › Builds' }));
    await waitFor(() => expect(view()).toBe('build-history'));
    expect(screen.getByTestId('room-name').textContent).toBe('Delivery');
    expect(screen.getByTestId('sub-tab-build-history').getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByTestId('approvals-history')).toBeNull();
    expect(useVisionStore.getState().gates).toEqual(GATES);
    expect(writes).toEqual([]);
  }, 30000);

  it('more than fifty are all there, one whose feature was removed says so, and none at all is said in words', async () => {
    const many = Array.from({ length: 60 }, (_, n) => decided(`m${n}`, n ? null : 'gone', 'approved', n + 1));
    await open('?view=gates', many);
    expect(rows(await page())).toHaveLength(60);
    expect(rows(await page())[0].textContent).toContain('A feature no longer on the board');
    await act(async () => { useVisionStore.setState({ gates: [] }); });
    expect((await page()).textContent).toContain('No approval has been decided in this project yet.');
  }, 30000);
});
