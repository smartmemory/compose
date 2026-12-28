/**
 * COMP-USABILITY-S4-UNITS-OPEN-WHERE-YOU-ARE: a unit link opens the unit's record panel where you are.
 *
 * The mechanism, piece by piece: the waiting drawer's unit link calls the shell's open-unit door (and the old Cadence jump
 * when `ui.unit_link_opens` is 'board'); the shell draws the panel over any view from `unit=<id>` (reload keeps it, ✕ drops
 * it, the Cadence board button leaves it in the history so Back returns to the panel); Day's own block panel writes the
 * address and opens its block from it.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act, within } from '@testing-library/react';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import NowDrawer from '../../src/components/ribbon/now/NowDrawer.jsx';
import { LiveWork } from '../../src/components/cockpit/ops/LiveWorkView.jsx';

const withNav = (ui, nav) => render(<NavigationContext.Provider value={nav}>{ui}</NavigationContext.Provider>);
const navOf = (extra = {}) => ({ openRoom: vi.fn(), openUnit: vi.fn(), closeUnit: vi.fn(), canNavigate: () => true, ...extra });
const WAITING = { units: [{ id: 'U-9', lane: 'ops', title: 'the title', waiting: 'review', authorDoneAt: '2026-11-02T00:00:00Z' }] };
const drawer = (nav) => withNav(<NowDrawer kind="waiting" onClose={() => {}} fleet={null} index={WAITING} now={Date.parse('2026-11-03T00:00:00Z')} />, nav);

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// 1. The waiting drawer's link ------------------------------------------------------------------------------------------

describe('the waiting drawer unit link (D08)', () => {
  it('default: opens the record panel where you are, not the Cadence board', () => {
    const nav = navOf({ unitLinkOpens: 'panel' });
    drawer(nav);
    fireEvent.click(screen.getByRole('button', { name: 'U-9' }));
    expect(nav.openUnit).toHaveBeenCalledWith('U-9');
    expect(nav.openRoom).not.toHaveBeenCalled();
  });

  it('the drawer closes on a unit link, so the panel it opened is not hidden under it', async () => {
    const nav = navOf({ unitLinkOpens: 'panel' });
    const onClose = vi.fn();
    withNav(<NowDrawer kind="waiting" onClose={onClose} fleet={null} index={WAITING} now={Date.parse('2026-11-03T00:00:00Z')} />, nav);
    fireEvent.click(screen.getByRole('button', { name: 'U-9' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(nav.openUnit).toHaveBeenCalledWith('U-9');
  });

  it("setting 'board': the old jump to the Cadence board on that unit; back to 'panel': the panel again", () => {
    const nav = navOf({ unitLinkOpens: 'board' });
    const { unmount } = drawer(nav);
    fireEvent.click(screen.getByRole('button', { name: 'U-9' }));
    expect(nav.openRoom).toHaveBeenCalledWith('cadence', { kind: 'unit', id: 'U-9' });
    expect(nav.openUnit).not.toHaveBeenCalled();
    unmount();
    const back = navOf({ unitLinkOpens: 'panel' });
    drawer(back);
    fireEvent.click(screen.getByRole('button', { name: 'U-9' }));
    expect(back.openUnit).toHaveBeenCalledWith('U-9');
  });
});

// 2. The shell: panel over any view, its address, ✕, the board and Back --------------------------------------------------

const none = { count: 0, line: null, file: null, withoutVerdict: [] };
const RECORD = {
  id: 'COMP-X-1', lane: 'forge', step: 'review', stampRow: true, why: { text: 'waiting on review', since: null, source: 'stamps' },
  waitsOn: [], verdicts: { review: none, report: none, verdict: none }, events: [], job: null, jobCount: 0, wave: null,
  files: [{ name: 'brief.md', kind: 'brief', size: 2048 }], sources: { stamps: 'ok', 'unit folder': 'ok' },
};
function mockFetch(record = RECORD) {
  global.fetch = vi.fn(async (url) => {
    const u = String(url);
    if (u.includes('/api/cadence-ui/available')) return { ok: true, status: 200, json: async () => ({ available: true }), text: async () => '' };
    if (u.includes(`/api/units/${record.id}/record`)) return { ok: true, status: 200, json: async () => record, text: async () => '' };
    return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
  });
}
async function renderApp() {
  const { default: App } = await import('../../src/App.jsx');
  return render(<App />);
}
// The board button needs the Cadence room, which exists only when the Cadence ui package is built in (as plan-look-r2-nav).
const CADENCE_LINKED = typeof __CADENCE_UI__ !== 'undefined' && __CADENCE_UI__;
const q = () => new URLSearchParams(window.location.search);
const goBack = async () => { await act(async () => { window.history.back(); await new Promise((r) => setTimeout(r, 50)); }); };

describe('the shell panel host', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {}; // jsdom has none; AgentStream calls it
    window.history.replaceState(null, '', '/');
  });

  it('a reload on Sessions with unit= opens the panel over Sessions; ✕ leaves Sessions as it was and drops unit= (note 6, D12)', async () => {
    window.history.replaceState(null, '', '/?view=sessions&pane=sessions&unit=COMP-X-1');
    mockFetch();
    await renderApp();
    const panel = await screen.findByTestId('unit-record-panel');
    expect(panel.getAttribute('data-unit')).toBe('COMP-X-1');
    expect(q().get('view')).toBe('sessions');
    expect(q().get('pane')).toBe('sessions');
    fireEvent.click(within(panel).getByRole('button', { name: 'Close record' }));
    await waitFor(() => expect(screen.queryByTestId('unit-record-panel')).toBeNull());
    expect(q().get('unit')).toBeNull();
    expect(q().get('view')).toBe('sessions');
    expect(q().get('pane')).toBe('sessions');
  }, 30000);

  it.skipIf(!CADENCE_LINKED)('"Show on the Cadence board" goes to the board on that unit; Back returns to the view with the panel open (D11)', async () => {
    window.history.replaceState(null, '', '/?view=sessions&pane=sessions&unit=COMP-X-1');
    mockFetch();
    await renderApp();
    const panel = await screen.findByTestId('unit-record-panel');
    const board = await within(panel).findByTestId('look-open-board');
    fireEvent.click(board);
    await waitFor(() => expect(q().get('view')).toBe('cadence'));
    expect(q().get('unit')).toBeNull();
    expect(screen.queryByTestId('unit-record-panel')).toBeNull();
    await goBack();
    await waitFor(() => expect(q().get('view')).toBe('sessions'));
    expect(q().get('unit')).toBe('COMP-X-1');
    expect((await screen.findByTestId('unit-record-panel')).getAttribute('data-unit')).toBe('COMP-X-1');
  }, 30000);

  it('a room change closes the panel and drops unit=; Back returns to the view with the panel open', async () => {
    window.history.replaceState(null, '', '/?view=sessions&pane=sessions&unit=COMP-X-1');
    mockFetch();
    await renderApp();
    await screen.findByTestId('unit-record-panel');
    fireEvent.click(screen.getByTestId('overview-nav-rooms'));
    fireEvent.click(await screen.findByTestId('all-rooms-library'));
    await waitFor(() => expect(q().get('view')).not.toBe('sessions'));
    expect(q().get('unit')).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('unit-record-panel')).toBeNull());
    await goBack();
    await waitFor(() => expect(q().get('view')).toBe('sessions'));
    expect(q().get('unit')).toBe('COMP-X-1');
    expect((await screen.findByTestId('unit-record-panel')).getAttribute('data-unit')).toBe('COMP-X-1');
  }, 30000);
});

// 3. Day's block panel and the address --------------------------------------------------------------------------------

const OFF_NOW = Date.parse('2026-12-01T17:20:00+08:00');
const INDEX = {
  asOf: '2026-12-01T09:20:00Z',
  units: [
    { id: 'COMP-OPEN-1', lane: 'forge', title: 'In review', state: 'review', dispatchedAt: '2026-11-29T09:00:00+08:00' },
    { id: 'A-LANDED-1', lane: 'main', title: 'Landed today', state: 'landed', landedAt: '2026-12-01T10:05:00+08:00' },
  ],
};
const ok = { data: INDEX, error: null, loading: false, stale: false };
const day = (props) => <LiveWork source={ok} roadmap={null} belt={null} now={OFF_NOW} reducedMotion settings={null} {...props} />;

describe("Day's block panel writes and reads unit= (D12)", () => {
  it('opening a block writes its unit, ✕ clears it, and Day says which unit its panel holds', () => {
    const onUnitAddress = vi.fn();
    const onHoldUnit = vi.fn();
    render(day({ onUnitAddress, onHoldUnit }));
    fireEvent.click(screen.getByLabelText(/COMP-OPEN-1, lane forge/));
    expect(onUnitAddress).toHaveBeenLastCalledWith('COMP-OPEN-1');
    expect(onHoldUnit).toHaveBeenLastCalledWith('COMP-OPEN-1');
    fireEvent.click(within(screen.getByTestId('look-panel')).getByRole('button', { name: /close/i }));
    expect(onUnitAddress).toHaveBeenLastCalledWith(null);
    expect(onHoldUnit).toHaveBeenLastCalledWith(null);
  });

  it('a load with unit= naming a block opens that block; the address going away (Back) closes it', () => {
    const onUnitAddress = vi.fn();
    const { rerender } = render(day({ unitAddress: 'COMP-OPEN-1', onUnitAddress }));
    expect(screen.getByTestId('look-panel').getAttribute('aria-label')).toBe('Unit COMP-OPEN-1');
    expect(onUnitAddress).not.toHaveBeenCalled(); // reading the address writes nothing
    rerender(day({ unitAddress: null, onUnitAddress }));
    expect(screen.queryByTestId('look-panel')).toBeNull();
  });

  it('the data arriving after the address still opens the block once', () => {
    const onUnitAddress = vi.fn();
    const { rerender } = render(day({ source: { data: null, loading: true }, unitAddress: 'COMP-OPEN-1', onUnitAddress }));
    expect(screen.queryByTestId('look-panel')).toBeNull();
    rerender(day({ unitAddress: 'COMP-OPEN-1', onUnitAddress }));
    expect(screen.getByTestId('look-panel').getAttribute('aria-label')).toBe('Unit COMP-OPEN-1');
  });

  it('a unit with no block here leaves Day closed and unheld, so the shell panel shows it over Day', () => {
    const onHoldUnit = vi.fn();
    const onUnitAddress = vi.fn();
    const { rerender } = render(day({ unitAddress: 'COMP-OPEN-1', onUnitAddress, onHoldUnit }));
    expect(onHoldUnit).toHaveBeenLastCalledWith('COMP-OPEN-1');
    rerender(day({ unitAddress: 'NOT-ON-DAY-1', onUnitAddress, onHoldUnit }));
    expect(screen.queryByTestId('look-panel')).toBeNull();
    expect(onHoldUnit).toHaveBeenLastCalledWith(null);
  });

  it('a bare render (no navigation) behaves as before: no address calls', () => {
    render(day({}));
    fireEvent.click(screen.getByLabelText(/COMP-OPEN-1, lane forge/));
    expect(screen.getByTestId('look-panel')).toBeTruthy();
  });
});
