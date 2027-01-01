/** COMPOSE-CADENCE-TAB-1: the Cadence tab renders @cadence/ui screens from a fake DataClient (no fetch). */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import CadenceView from '../../src/components/cockpit/CadenceView.jsx';
import { resetPaneMemory } from '../../src/components/cockpit/PaneSwitcher.jsx';
import { createCadenceDataClient } from '../../src/lib/clients/cadence.js';
import { locateView } from '../../lib/view-keys.js';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';
import { requestRoomFocus, resetRoomFocus } from '../../src/components/cockpit/roomFocus.js';

const linked = typeof __CADENCE_UI__ !== 'undefined' && __CADENCE_UI__;
const at = '2026-10-30T00:00:00Z';
const unit = {
  id: 'FAKE-UNIT-1', lane: 'ops', column: 'ready', rawState: 'ready', title: 'a fake unit', priority: 'P1', model: null,
  since: at, blocker: null, blockers: [], decision: null, dependsOn: [], sha: null,
};

function fakeClient() {
  return {
    getBelt: vi.fn(async () => ({ generatedAt: at, units: [unit], lanes: ['ops'], landedWindowH: 24, offBelt: 0, readiness: null, errors: [] })),
    getSeats: vi.fn(async () => ({ generatedAt: at, source: 'cadence', seats: [], recommendation: null, unassignedJobs: [], errors: [] })),
    getChains: vi.fn(async () => ({ generatedAt: at, chains: [], errors: [] })),
    getLive: vi.fn(async () => ({ generatedAt: at, lanes: [], errors: [] })),
    getAttention: vi.fn(async () => ({
      generatedAt: at, alerts: [], overdue: [], cadenceStatus: 'ok', cadenceTs: at, errors: [],
      asks: [{ id: 'ASK-1', by: 'main-coord', text: 'a fake owner ask', openedAt: at, unit: null }],
    })),
    getReview: vi.fn(async () => ({ generatedAt: at, inReview: [], inReviewByLane: {}, ungrouped: { count: 0, oldestLanded: null }, reviewMaxH: 24, errors: [] })),
    getDiary: vi.fn(async () => ({
      generatedAt: at, scanned: 1, skipped: 0, errors: [],
      events: [{ ts: at, kind: 'unit.land', family: 'unit', by: 'x', lane: 'ops', unit: 'FAKE-UNIT-1', detail: 'a fake landing' }],
    })),
  };
}

beforeEach(() => resetPaneMemory());
afterEach(() => vi.unstubAllGlobals());

describe('Cadence tab', () => {
  it('is a sub-tab of the Fleet room', () => expect(locateView('cadence')).toEqual({ top: 'fleet', sub: 'cadence' }));

  it.skipIf(!linked)('renders every screen from the injected client without fetching', async () => {
    const fetchSpy = vi.fn(() => { throw new Error('a component fetched'); });
    vi.stubGlobal('fetch', fetchSpy);
    const client = fakeClient();
    render(<CadenceView client={client} />);
    expect(await screen.findByText(/FAKE-UNIT-1/)).toBeTruthy();
    expect(client.getSeats).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Chains' }));
    await waitFor(() => expect(client.getChains).toHaveBeenCalled());
    // TAB-DEPTH-1 (M1): Attention is no pane, its rows are the notify inbox's typed rows
    expect(screen.queryByRole('tab', { name: 'Attention' })).toBeNull();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Board', 'Chains', 'Diary', 'Live']);
    fireEvent.click(screen.getByRole('tab', { name: 'Diary' }));
    expect(await screen.findByText(/a fake landing/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Live' }));
    await waitFor(() => expect(client.getLive).toHaveBeenCalled());
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // COMP-V21-5: a reload, or a visit to another app and Back, used to drop the lane filter and the open unit.
  it.skipIf(!linked)('keeps the lane filter and the open unit for this project, and shows a unit another page asks for', async () => {
    const units = [{ ...unit, id: 'U-OPS' }, { ...unit, id: 'U-DESK', lane: 'desk' }];
    const client = { ...fakeClient(), getBelt: async () => ({ generatedAt: at, units, lanes: ['desk', 'ops'], landedWindowH: 24, offBelt: 0, readiness: null, errors: [] }) };
    const open = async (project) => {
      cleanup();
      resetPaneMemory(); // a reload empties what only the page held
      setWorkspaceId(project);
      const { container } = render(<CadenceView client={client} host={{ workspace: { id: project, root: '/w/' + project } }} />);
      await waitFor(() => expect(container.querySelector('.cb-card[data-unit]')).toBeTruthy());
      return () => ({
        lane: screen.getByLabelText('lane').value,
        cards: [...container.querySelectorAll('.cb-card[data-unit]')].map((c) => c.getAttribute('data-unit')),
        unit: container.querySelector('aside.cb-detail')?.getAttribute('aria-label') ?? null,
      });
    };
    try {
      let see = await open('one');
      fireEvent.change(screen.getByLabelText('lane'), { target: { value: 'desk' } });
      act(() => requestRoomFocus('cadence', { kind: 'unit', id: 'U-DESK', lane: 'desk' }));
      const left = { lane: 'desk', cards: ['U-DESK'], unit: 'unit U-DESK' };
      expect(see()).toEqual(left);
      see = await open('one');
      expect(see()).toEqual(left);
      // Cadence closes its panel on a press anywhere else. The press that leaves for another room is no wish to close the unit.
      fireEvent.mouseDown(document.body);
      expect(see().unit).toBeNull();
      see = await open('one');
      expect(see()).toEqual(left);
      fireEvent.mouseDown(document.body); // closed, and still here at the next press
      fireEvent.mouseDown(document.body);
      see = await open('one');
      expect(see()).toEqual({ ...left, unit: null });
      see = await open('two');
      expect(see()).toMatchObject({ lane: 'all', unit: null });
      requestRoomFocus('cadence', { kind: 'unit', id: 'U-OPS', lane: 'ops' });
      see = await open('one');
      expect(see()).toEqual({ lane: 'all', cards: ['U-OPS', 'U-DESK'], unit: 'unit U-OPS' });
    } finally {
      setWorkspaceId(null);
      resetRoomFocus();
      sessionStorage.clear();
    }
  });
});

describe('Compose cadence DataClient', () => {
  it('reads only GET /api/cadence-ui/* and passes the diary query', async () => {
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      calls.push([String(url), opts.method || 'GET']);
      return { ok: true, status: 200, json: async () => ({}) };
    }));
    const client = createCadenceDataClient();
    await client.getBelt();
    await client.getSeats();
    await client.getChains();
    await client.getAttention();
    await client.getReview();
    await client.getLive();
    await client.getDiary();
    await client.getDiary({ family: 'job', limit: 5 });
    expect(calls.map(([u]) => u)).toEqual([
      '/api/cadence-ui/belt', '/api/cadence-ui/seats', '/api/cadence-ui/chains', '/api/cadence-ui/attention',
      '/api/cadence-ui/review', '/api/cadence-ui/live', '/api/cadence-ui/diary', '/api/cadence-ui/diary?family=job&limit=5',
    ]);
    expect(calls.every(([, m]) => m === 'GET')).toBe(true);
  });

  // CADENCE-UI-LINKS-1-FU-2: the Diary's unit filter must reach the server (M1), and any later key rides along without an edit
  it('sends the diary unit, every defined key, and leaves out undefined and empty ones', async () => {
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => { calls.push(String(url)); return { ok: true, status: 200, json: async () => ({}) }; }));
    const client = createCadenceDataClient();
    await client.getDiary({ family: 'all', limit: 200, unit: 'U-1' });
    await client.getDiary({ family: undefined, limit: undefined, unit: '' });
    await client.getDiary({ later: 'x' });
    expect(calls).toEqual(['/api/cadence-ui/diary?family=all&limit=200&unit=U-1', '/api/cadence-ui/diary', '/api/cadence-ui/diary?later=x']);
  });

  // CADENCE-LANE-HISTORY-1: without this method the Cadence screens offer no look back and no unit history
  it('asks the board history for a time, for one unit, or for what it covers', async () => {
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => { calls.push([String(url), opts.method || 'GET']); return { ok: true, status: 200, json: async () => ({}) }; }));
    const client = createCadenceDataClient();
    await client.getHistory();
    await client.getHistory({ at: '2026-12-24T09:00:00.000Z' });
    await client.getHistory({ lane: 'desk', unit: 'U-1' });
    expect(calls).toEqual([['/api/cadence-ui/history', 'GET'], ['/api/cadence-ui/history?at=2026-12-24T09%3A00%3A00.000Z', 'GET'], ['/api/cadence-ui/history?lane=desk&unit=U-1', 'GET']]);
  });

  it('throws the server message on an error status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'family must be one of' } }) })));
    await expect(createCadenceDataClient().getDiary({ family: 'x' })).rejects.toThrow('family must be one of');
  });
});
