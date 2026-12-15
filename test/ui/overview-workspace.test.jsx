/**
 * overview-workspace.test.jsx — COMP-OVERVIEW-1 workspace isolation: switching the shell's workspace remounts the Overview,
 * so nothing (open drawer, draft plan, label, readings) carries from one workspace into the next. wsFetch and the workspace
 * context are mocked: no network, no live store.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

const routes = { calls: [] };
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => {
    // fix r1: the reading is chosen by the workspace open when the request starts; a held request answers late.
    const at = ws.current.workspace.id;
    routes.calls.push({ url, opts, ws: at });
    if (url.startsWith('/api/efforts') && routes.by) {
      const hold = routes.hold?.[at];
      if (hold) { routes.held = (routes.held ?? 0) + 1; await hold.promise; }
      return { ok: true, status: 200, json: async () => routes.by[at] };
    }
    if (url.startsWith('/api/efforts')) return { ok: true, status: 200, json: async () => routes.efforts };
    return { ok: false, status: 503, json: async () => ({}) };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));
const ws = { current: { workspace: { id: 'a', root: '/work/alpha' } } };
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ws.current, WorkspaceProvider: ({ children }) => children }));

import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';
import { subscribeOverviewWork } from '../../src/overview/searchBridge.js';

const piece = (id, name, state) => ({ id, name, state, line: { text: name + ' line', cites: [] }, story: null, today: { unit: id } });
beforeEach(() => {
  cleanup(); resetSourceReads(); resetFleetPoller(); routes.calls = []; routes.by = null; routes.hold = null; routes.held = 0;
  ws.current = { workspace: { id: 'a', root: '/work/alpha' } };
  routes.efforts = {
    asOf: '2026-12-15T05:00:00Z', since: null, sources: {}, opening: { text: '', cites: [] }, waiting: [], edges: [], done: [],
    doneNote: '', parked: [], seats: { line: '', bars: [] },
    efforts: [{ id: 'wave:W1', kind: 'wave', name: 'Release 2.0.28', state: 'held', line: { text: '', cites: [] }, vis: null, beats: [], next: null,
      updatedAt: null, pieces: [piece('UNIT-NEXT', 'Docs flip', 'next')] }],
  };
  window.history.replaceState(null, '', '/?view=first&tab=work');
});

describe('COMP-OVERVIEW-1 workspace isolation', () => {
  it('a workspace switch drops the open drawer and the draft, renames the workspace and reads the efforts again', async () => {
    const view = render(<FirstScreen search="?view=first&tab=plan" since={null} pollMs={600000} />);
    expect(await screen.findByText('alpha')).toBeTruthy();
    // fix r1 (plan section 4): the draft takes a scope first, chosen in the planner.
    fireEvent.change(await screen.findByTestId('plan-scope-picker'), { target: { value: 'wave:W1' } });
    fireEvent.click(screen.getByTestId('overview-nav-work'));
    fireEvent.click((await screen.findAllByTitle(/Release 2\.0\.28/))[0]);
    const drawer = await screen.findByTestId('overview-drawer');
    fireEvent.click(within(drawer).getByText('Docs flip'));
    fireEvent.click(await within(drawer).findByText('Add to draft plan'));
    expect(within(drawer).getByText('Remove from draft')).toBeTruthy();
    const reads = routes.calls.filter((c) => c.url.startsWith('/api/efforts')).length;

    ws.current = { workspace: { id: 'b', root: '/work/beta' } };
    view.rerender(<FirstScreen search="?view=first&tab=work" since={null} pollMs={600000} />);
    expect(await screen.findByText('beta')).toBeTruthy();
    expect(screen.queryByText('alpha')).toBeNull();
    expect(screen.queryByTestId('overview-drawer')).toBeNull();
    await waitFor(() => expect(routes.calls.filter((c) => c.url.startsWith('/api/efforts')).length).toBeGreaterThan(reads));
    fireEvent.click((await screen.findAllByTitle(/Release 2\.0\.28/))[0]);
    const again = await screen.findByTestId('overview-drawer');
    fireEvent.click(within(again).getByText('Docs flip'));
    // Neither the scope nor the draft came along: the step asks for a scope, and is not in a draft.
    expect((await within(again).findByTestId('draft-not-offered')).textContent).toBe('Not offered for the draft: choose an effort or an area in the planner first.');
    expect(within(again).queryByText('Remove from draft')).toBeNull();
    fireEvent.click(within(again).getByLabelText('Close'));
    fireEvent.click(screen.getByTestId('overview-nav-plan'));
    fireEvent.change(await screen.findByTestId('plan-scope-picker'), { target: { value: 'wave:W1' } });
    fireEvent.click(screen.getByTestId('overview-nav-work'));
    fireEvent.click((await screen.findAllByTitle(/Release 2\.0\.28/))[0]);
    const third = await screen.findByTestId('overview-drawer');
    fireEvent.click(within(third).getByText('Docs flip'));
    expect(await within(third).findByText('Add to draft plan')).toBeTruthy();
  });

  it('A -> B -> A with a drawer, a filter, an area, a scope and a draft active: nothing crosses, a late A answer included', async () => {
    const reading = (name, area, effortName, stepName) => ({
      asOf: '2026-12-15T05:00:00Z', since: null, sources: {}, opening: { text: '', cites: [] }, waiting: [], edges: [], done: [],
      doneNote: '', parked: [], seats: { line: '', bars: [] }, areas: [{ id: area, name, efforts: 1 }],
      efforts: [{ id: 'wave:' + area, kind: 'wave', name: effortName, state: 'held', area, line: { text: '', cites: [] }, vis: null, beats: [],
        next: null, updatedAt: null, pieces: [piece('STEP-' + area, stepName, 'next')] }],
    });
    routes.by = { a: reading('Area A', 'AA', 'Alpha effort', 'Alpha step'), b: reading('Area B', 'BB', 'Beta effort', 'Beta step') };
    const published = [];
    const stop = subscribeOverviewWork((entry) => published.push(entry ? entry.key + ':' + entry.efforts.map((e) => e.name).join(',') : null));
    const search = '?view=first&tab=plan';
    const view = render(<FirstScreen search={search} since={null} pollMs={40} />);
    expect(await screen.findByText('alpha')).toBeTruthy();

    // In A: an area, a scope, the work filter, a drawer on a step, and that step in the draft.
    fireEvent.click(await screen.findByTestId('overview-area-AA'));
    fireEvent.change(await screen.findByTestId('plan-scope-picker'), { target: { value: 'wave:AA' } });
    fireEvent.click(screen.getByTestId('overview-nav-work'));
    fireEvent.change(await screen.findByLabelText('Effort status'), { target: { value: 'held' } });
    fireEvent.click((await screen.findAllByTitle(/Alpha effort/))[0]);
    const drawer = await screen.findByTestId('overview-drawer');
    fireEvent.click(within(drawer).getByText('Alpha step'));
    fireEvent.click(await within(drawer).findByText('Add to draft plan'));
    expect(within(drawer).getByText('Remove from draft')).toBeTruthy();
    expect(published.at(-1)).toBe('a:Alpha effort');

    // A's next poll is held, then the shell switches to B while it is in flight.
    let release;
    routes.hold = { a: { promise: new Promise((r) => { release = r; }) } };
    await waitFor(() => expect(routes.held).toBeGreaterThan(0)); // every held A read answers late, all at once
    ws.current = { workspace: { id: 'b', root: '/work/beta' } };
    view.rerender(<FirstScreen search={search} since={null} pollMs={40} />);
    expect(await screen.findByText('beta')).toBeTruthy();
    expect((await screen.findAllByText('Beta effort')).length).toBeGreaterThan(0);
    release();
    await new Promise((r) => setTimeout(r, 120));
    expect(screen.queryAllByText(/Alpha effort|Alpha step|Area A/)).toEqual([]);
    expect(screen.queryByTestId('overview-drawer')).toBeNull();
    expect(screen.getByTestId('overview-area-all').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('plan-scope-prompt')).toBeTruthy();
    expect(published.at(-1)).toBe('b:Beta effort');
    expect(published.filter((p) => p?.startsWith('b:') && p.includes('Alpha'))).toEqual([]);

    // Back to A: a fresh reading of A, and none of the first visit's drawer, filter, area, scope or draft.
    routes.hold = null;
    ws.current = { workspace: { id: 'a', root: '/work/alpha' } };
    view.rerender(<FirstScreen search={search} since={null} pollMs={40} />);
    expect(await screen.findByText('alpha')).toBeTruthy();
    expect((await screen.findAllByText('Alpha effort')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/Beta effort|Beta step|Area B/)).toEqual([]);
    expect(screen.queryByTestId('overview-drawer')).toBeNull();
    expect(screen.getByTestId('overview-area-all').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('plan-scope-picker').value).toBe('');
    expect(screen.getByTestId('plan-scope-prompt')).toBeTruthy();
    await waitFor(() => expect(published.at(-1)).toBe('a:Alpha effort'));
    fireEvent.click(screen.getByTestId('overview-nav-work'));
    expect((await screen.findByLabelText('Effort status')).value).toBe('all');
    fireEvent.click((await screen.findAllByTitle(/Alpha effort/))[0]);
    const again = await screen.findByTestId('overview-drawer');
    fireEvent.click(within(again).getByText('Alpha step'));
    expect(within(again).queryByText('Remove from draft')).toBeNull();
    stop();
  });
});
