/**
 * COMP-V21-5 5B: a unit picked in the feature context panel keeps its lane and id, on the way to Cadence and back.
 * Setup follows context-sources.test.jsx.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';

const fetchSpy = vi.fn(() => { throw new Error('real fetch called'); });
vi.mock('../../src/lib/wsFetch.js', () => ({ wsFetch: (...a) => fetchSpy(...a) }));
let _workspace = { id: 'w', root: '/p/w' };
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: _workspace }) }));
let _state;
vi.mock('../../src/components/vision/useVisionStore.js', () => ({
  useVisionStore: (selector) => (typeof selector === 'function' ? selector(_state) : _state),
}));
// the Recall probe is another feature's own fetch; it is off here so the spy sees only this block's reads
// The Errors badge reads the stored sessions when a feature is shown (feature-errors-stored.test.jsx). Here only the source cards count.
vi.mock('../../src/components/vision/useFeatureSessions.js', () => ({ default: () => ({ sessions: [], error: null }) }));
vi.mock('../../src/components/cockpit/useRecallEnabled.js', () => ({ default: () => false }));
vi.mock('../../src/components/vision/ItemDetailPanel.jsx', () => ({ default: () => <div data-testid="detail-stub" /> }));

import ContextItemDetail from '../../src/components/cockpit/ContextItemDetail.jsx';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import { rememberRoom, returningTo } from '../../src/components/cockpit/roomReturn.js';
import { requestRoomFocus, resetRoomFocus } from '../../src/components/cockpit/roomFocus.js';

const ITEMS = [
  { id: 'a', title: 'Alpha', status: 'in_progress', featureCode: 'FEAT-A' },
  { id: 'b', title: 'Beta', status: 'planned', featureCode: 'FEAT-B' },
];
const RUNS = [
  { id: 'run-old', featureCode: 'FEAT-A', flowName: 'old', status: 'complete', startedAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T01:00:00Z' },
  { id: 'run-new', featureCode: 'FEAT-A', flowName: 'new', status: 'running', startedAt: '2026-10-01T00:00:00Z', updatedAt: '2026-11-02T01:00:00Z' },
  { id: 'run-b', featureCode: 'FEAT-B', flowName: 'bflow', status: 'complete', updatedAt: '2026-11-02T01:00:00Z' },
];
const BELT = { units: [{ id: 'UNIT-A', lane: 'forge', column: 'ready', features: ['FEAT-A'] }, { id: 'UNIT-X', lane: 'forge', column: 'ready' }] };
const HUB = { items: [{ doc_id: 'd1' }, { doc_id: 'd2' }], total: 2, feature: { title: 'Alpha wiki', roadmap_status: 'IN_PROGRESS' } };
const ok = { stratum: 'yes', cadence: 'yes', wiki: 'yes' };

const fakeClients = (over = {}) => ({
  stratum: { listRuns: vi.fn(async () => RUNS) },
  cadence: { getBelt: vi.fn(async () => BELT) },
  wiki: { featureHub: vi.fn(async () => HUB) },
  ...over,
});
const mount = (props = {}, nav = null) => {
  const ui = (p) => (
    <NavigationContext.Provider value={nav}>
      <ContextItemDetail itemId="a" onSelect={() => {}} onClose={() => {}} wikiWorkspace="wk" availability={ok} {...p} />
    </NavigationContext.Provider>
  );
  const r = render(ui(props));
  return { ...r, again: (p) => r.rerender(ui({ ...props, ...p })) };
};
const state = (src) => screen.getByTestId(`context-source-${src}`).getAttribute('data-state');

let warn;
beforeEach(() => {
  _workspace = { id: 'w', root: '/p/w' };
  _state = { items: ITEMS, connections: [], gates: [], updateItem: vi.fn(), deleteItem: vi.fn(), createConnection: vi.fn(), deleteConnection: vi.fn(), resolveGate: vi.fn(), activeBuild: null, sessions: [] };
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); warn.mockRestore(); resetRoomFocus(); expect(fetchSpy).not.toHaveBeenCalled(); });

const unit = (lane, id = 'UNIT-A') => ({ id, lane, column: 'ready', features: ['FEAT-A'] });
const showUnits = async (units, nav) => {
  const page = mount({ sourceClients: fakeClients({ cadence: { getBelt: vi.fn(async () => ({ units })) } }) }, nav);
  await waitFor(() => expect(state('cadence')).toBe('data'));
  return page;
};

// Leaves from one row and comes back the way the app does it: the real history entry, then the room focus.
const leaveAndReturn = async (units, pick, back = units) => {
  const nav = {
    openRoom: vi.fn(),
    rememberRoom: (room, focus) => rememberRoom('w', room, focus, 'tree'),
  };
  await showUnits(units, nav);
  fireEvent.click(screen.getAllByRole('button', { name: /^Open unit/ })[pick]);
  cleanup();
  await showUnits(back, nav);
  const saved = returningTo(window.history.state, 'w', 'tree');
  await act(async () => { requestRoomFocus(saved.room, saved.focus); });
  return screen.queryAllByRole('button', { name: /^Open unit/ }).indexOf(document.activeElement);
};

describe('the same unit id in two lanes', () => {
  it('a row with no lane whose id stands in another row is not opened by guess', async () => {
    const nav = { openRoom: vi.fn(), rememberRoom: vi.fn() };
    // the other row carries no feature: it still shares the id on the Board
    await showUnits([unit(''), { ...unit('ops'), features: [] }], nav);
    expect(screen.queryByRole('button', { name: /^Open unit/ })).toBeNull();
    expect(screen.getByTestId('context-source-cadence').textContent).toMatch(/UNIT-A.*more than one board row fits/);
    expect(nav.openRoom).not.toHaveBeenCalled();
  });

  it('two records of one lane and id are not opened by guess either', async () => {
    await showUnits([unit('forge'), unit('forge')], { openRoom: vi.fn() });
    expect(screen.queryByRole('button', { name: /^Open unit/ })).toBeNull();
    expect(screen.getByTestId('context-source-cadence').textContent).toMatch(/more than one board row fits/);
  });

  it('a row with no lane whose id stands alone still opens by id', async () => {
    const nav = { openRoom: vi.fn(), rememberRoom: vi.fn() };
    await showUnits([unit('')], nav);
    fireEvent.click(screen.getByText('Open unit UNIT-A'));
    expect(nav.openRoom.mock.calls[0][1]).toMatchObject({ kind: 'unit', id: 'UNIT-A' });
    expect(nav.openRoom.mock.calls[0][1].lane || null).toBeNull();
  });

  it('coming back focuses the row that was left, in either lane', async () => {
    const units = [unit('forge'), unit('ops')];
    expect(await leaveAndReturn(units, 0)).toBe(0);
    cleanup();
    expect(await leaveAndReturn(units, 1)).toBe(1);
  });

  it('coming back focuses no other lane when the row that was left is gone', async () => {
    expect(await leaveAndReturn([unit('forge'), unit('ops')], 0, [unit('ops')])).toBe(-1);
  });

  it('a return point saved without a lane focuses the only row with that id, and none of two', async () => {
    for (const [units, expected] of [[[unit('ops')], 0], [[unit('forge'), unit('ops')], -1]]) {
      await showUnits(units, { openRoom: vi.fn() });
      await act(async () => { requestRoomFocus('context-origin', { featureId: 'FEAT-A', kind: 'unit', id: 'UNIT-A' }); });
      expect(screen.getAllByRole('button', { name: /^Open unit/ }).indexOf(document.activeElement)).toBe(expected);
      cleanup();
    }
  });

  it('each row asks Cadence for its own lane and id, and saves both for the way back', async () => {
    const nav = { openRoom: vi.fn(), rememberRoom: vi.fn() };
    await showUnits([unit('forge'), unit('ops')], nav);
    for (const button of screen.getAllByText('Open unit UNIT-A')) fireEvent.click(button);
    expect(nav.openRoom.mock.calls).toEqual([
      ['cadence', { kind: 'unit', id: 'UNIT-A', lane: 'forge' }],
      ['cadence', { kind: 'unit', id: 'UNIT-A', lane: 'ops' }],
    ]);
    expect(nav.rememberRoom.mock.calls).toEqual([
      ['context-origin', { featureId: 'FEAT-A', kind: 'unit', id: 'UNIT-A', lane: 'forge' }],
      ['context-origin', { featureId: 'FEAT-A', kind: 'unit', id: 'UNIT-A', lane: 'ops' }],
    ]);
  });
});
