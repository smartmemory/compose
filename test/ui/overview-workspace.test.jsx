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
    routes.calls.push({ url, opts });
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

const piece = (id, name, state) => ({ id, name, state, line: { text: name + ' line', cites: [] }, story: null, today: { unit: id } });
beforeEach(() => {
  cleanup(); resetSourceReads(); resetFleetPoller(); routes.calls = [];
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
});
