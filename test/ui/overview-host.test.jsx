/**
 * overview-host.test.jsx — COMP-OVERVIEW-1: the Overview is the first screen inside the shell. It reads the existing
 * efforts and fleet readers, keeps the last fleet reading on a failed refresh with a Retry, drills into a step and comes
 * Back with the filter kept, and its draft plan never writes anything. wsFetch is mocked: no network, no live store.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

const routes = { efforts: null, fleet: null, calls: [] };
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => {
    routes.calls.push({ url, opts });
    let r = null;
    if (url.startsWith('/api/efforts')) r = routes.efforts;
    else if (url.startsWith('/api/fleet')) r = typeof routes.fleet === 'function' ? routes.fleet() : routes.fleet;
    if (r == null) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));

import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';

const piece = (id, name, state) => ({ id, name, state, line: { text: name + ' line', cites: [] }, story: null, today: { unit: id } });
const efforts = {
  asOf: '2026-12-15T05:00:00Z', since: null, sources: { ledger: { ok: true } }, opening: { text: '', cites: [] },
  waiting: [], edges: [], done: [], doneNote: '', parked: [], seats: { line: '', bars: [{ name: 'seat1', room: '40%' }] },
  efforts: [{
    id: 'wave:W1', kind: 'wave', name: 'Release 2.0.28', state: 'held', line: { text: 'core is held', cites: [] },
    vis: null, beats: [], next: null, updatedAt: '2026-12-15T04:00:00Z',
    pieces: [piece('UNIT-HELD', 'Core landing', 'held'), piece('UNIT-NEXT', 'Docs flip', 'next')],
  }],
};
const fleet = { generated: '2026-12-15T05:00:00Z', sources: { stratum: { value: { count: 2, max: 4, jobs: [] } } } };
const open = (search) => render(<FirstScreen search={search} since={null} pollMs={600000} />);
const writes = () => routes.calls.filter((c) => (c.opts?.method ?? 'GET').toUpperCase() !== 'GET');

beforeEach(() => {
  cleanup(); resetSourceReads(); resetFleetPoller(); localStorage.clear();
  routes.efforts = efforts; routes.fleet = fleet; routes.calls = [];
  window.history.replaceState(null, '', '/?view=first');
});

describe('COMP-OVERVIEW-1 Overview host', () => {
  it('opens on the home page with the efforts reader and the Overview navigation', async () => {
    open('?view=first');
    const root = await screen.findByTestId('first-screen');
    expect(root.classList.contains('ov')).toBe(true);
    expect(root.getAttribute('data-page')).toBe('home');
    expect((await screen.findAllByText('Release 2.0.28')).length).toBeGreaterThan(0);
    for (const p of ['home', 'work', 'plan', 'review', 'capacity']) expect(screen.getByTestId('overview-nav-' + p)).toBeTruthy();
    for (const p of ['briefing', 'map', 'storylines']) expect(screen.queryByTestId('overview-nav-' + p)).toBeNull();
  });

  it('A13-F10: offers its efforts to Find work, but not those read from another project\'s folder', async () => {
    const { subscribeOverviewWork } = await import('../../src/overview/searchBridge.js');
    let published = null;
    const stop = subscribeOverviewWork((entry) => { published = entry; });
    try {
      open('?view=first');
      await waitFor(() => expect(published?.efforts?.length).toBeGreaterThan(0));
      cleanup(); resetSourceReads();
      expect(published).toBeNull();
      routes.efforts = { ...efforts, workElsewhere: true };
      open('?view=first');
      expect((await screen.findAllByText('Release 2.0.28')).length).toBeGreaterThan(0);
      expect(published).toBeNull();
    } finally { stop(); }
  });

  it('a failed fleet refresh keeps the last reading, says when it is from, and offers Retry', async () => {
    open('?view=first&tab=capacity');
    expect(await screen.findByText('2 / 4')).toBeTruthy();
    routes.fleet = null; // the fleet route now answers 503
    fireEvent.click(await screen.findByTestId('overview-fleet-retry'));
    const caution = await screen.findByTestId('overview-fleet-failed');
    expect(caution.textContent).toMatch(/^Fleet refresh failed\. Showing/);
    expect(caution.textContent).toMatch(/Showing the last reading, from/);
    expect(screen.getByText('2 / 4')).toBeTruthy();
    expect(screen.getByTestId('overview-fleet-retry').textContent).toBe('Retry');
    routes.fleet = fleet;
    fireEvent.click(screen.getByTestId('overview-fleet-retry'));
    await waitFor(() => expect(screen.queryByTestId('overview-fleet-failed')).toBeNull());
  });

  it('drills from an effort into a step and Back keeps the step filter; the draft plan sends nothing', async () => {
    // fix r1 (plan section 4): the draft takes a scope first, chosen in the planner.
    open('?view=first&tab=plan');
    fireEvent.change(await screen.findByTestId('plan-scope-picker'), { target: { value: 'wave:W1' } });
    fireEvent.click(screen.getByTestId('overview-nav-work'));
    fireEvent.click((await screen.findAllByTitle(/Release 2\.0\.28/))[0]);
    const drawer = await screen.findByTestId('overview-drawer');
    fireEvent.change(within(drawer).getByLabelText('Step status'), { target: { value: 'next' } });
    expect(within(drawer).queryByText('Core landing')).toBeNull();
    fireEvent.click(within(drawer).getByText('Docs flip'));
    const before = writes().length;
    fireEvent.click(await within(drawer).findByText('Add to draft plan'));
    expect(within(drawer).getByText('Remove from draft')).toBeTruthy();
    expect(writes().length).toBe(before);
    expect(before).toBe(0);
    fireEvent.click(within(drawer).getByText('Back'));
    await waitFor(() => expect(within(drawer).getByLabelText('Step status').value).toBe('next'));
    expect(within(drawer).queryByText('Core landing')).toBeNull();
  });

  it('flags missing data and dependency cycles in words', async () => {
    const w = efforts.efforts[0];
    routes.efforts = {
      ...efforts, sources: { ledger: { ok: true }, asks: { ok: false } },
      edges: [{ from: 'UNIT-HELD', to: 'UNIT-NEXT' }, { from: 'UNIT-NEXT', to: 'UNIT-HELD' }, { from: 'UNIT-A', to: 'UNIT-HELD' }],
      efforts: [{ ...w, pieces: [piece('UNIT-A', 'Contract', 'done'), ...w.pieces] }],
    };
    open('?view=first&tab=plan');
    expect((await screen.findByText(/Incomplete sources/)).textContent).toBe('Incomplete sources · asks');
    expect((await screen.findByText(/Cannot order/)).textContent).toBe('Cannot order 2 linked items. Check for cycles in the source.');
  });

  it('a legacy ?tab=map link opens Dependencies inside the Overview', async () => {
    open('?view=first&tab=map');
    expect((await screen.findByTestId('first-screen')).getAttribute('data-page')).toBe('plan');
    expect(screen.getByTestId('overview-nav-plan').getAttribute('aria-current')).toBe('page');
  });
  it('fix r1 (plan section 4): a checked model line shows in step detail with its source; a title fallback shows the source title', async () => {
    const w = efforts.efforts[0];
    routes.efforts = {
      ...efforts,
      efforts: [{ ...w, summary: 'titles', pieces: [
        { ...piece('UNIT-HELD', 'Core landing', 'held'), summary: 'model',
          line: { text: 'Core waits on the schema review before it lands.', cites: ['units/UNIT-HELD/report.md:12'] } },
        { ...piece('UNIT-NEXT', 'Docs flip', 'next'), summary: 'titles',
          line: { text: 'UNIT-NEXT Docs flip', cites: ['roadmap:UNIT-NEXT'] } },
      ] }],
    };
    open('?view=first&tab=work');
    fireEvent.click((await screen.findAllByTitle(/Release 2\.0\.28/))[0]);
    let drawer = await screen.findByTestId('overview-drawer');
    fireEvent.click(within(drawer).getByText('Core landing'));
    drawer = await screen.findByTestId('overview-drawer');
    const model = await within(drawer).findByLabelText('Source of: Core waits on the schema review before it lands.');
    expect(model.textContent).toBe('Core waits on the schema review before it lands.');
    expect(within(drawer).getByText('units/UNIT-HELD/report.md:12')).toBeTruthy();
    fireEvent.click(within(drawer).getByText('Back'));
    fireEvent.click(await within(await screen.findByTestId('overview-drawer')).findByText('Docs flip'));
    drawer = await screen.findByTestId('overview-drawer');
    expect((await within(drawer).findByLabelText('Source of: UNIT-NEXT Docs flip')).textContent).toBe('UNIT-NEXT Docs flip');
    expect(within(drawer).getByText('roadmap:UNIT-NEXT')).toBeTruthy();
    expect(within(drawer).queryByLabelText('Source of: Core waits on the schema review before it lands.')).toBeNull();
  });
});
