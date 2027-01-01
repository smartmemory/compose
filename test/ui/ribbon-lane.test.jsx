/**
 * ribbon-lane.test.jsx — COMP-COCKPIT-RIBBON-LANE-1: the lane drawer and lane page on the Day front page.
 * One row table of steps over one rendered DayView (`/api/ribbon` answered from `test/fixtures/ribbon/day.json`); each step
 * names what it does and the value it must produce. Cadence is not reachable here, so the chain block must say so.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// COMP-PLAN-LOOK-DAY-1: the Day page opens on the Live work look (tested in day-look.test.jsx); these tests read the
// lanes timeline side, so it is picked here and the look is stubbed.
vi.mock('../../src/components/cockpit/ops/LiveWorkView.jsx', () => ({ default: () => null }));
beforeEach(() => { try { localStorage.setItem('compose:dayUpper', 'lanes'); } catch { /* a test's own throwing storage */ } });
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' })) })); // the vision store asks for the open session as it loads
import { wsFetch } from '../../src/lib/wsFetch.js';
import DayView from '../../src/components/ribbon/DayView.jsx';
import LanePage from '../../src/components/ribbon/lane/LanePage.jsx';
import LaneDrawer from '../../src/components/ribbon/lane/LaneDrawer.jsx';
import { sessionsSource } from '../../src/components/ribbon/lane/laneLogic.js';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import CadenceView from '../../src/components/cockpit/CadenceView.jsx';
import { requestRoomFocus, resetRoomFocus } from '../../src/components/cockpit/roomFocus.js';

// The UI tests supply the availability and data responses while rendering the real Cadence components.
const cadence = vi.hoisted(() => ({ up: false }));
vi.mock('../../src/components/cockpit/useCadenceUiAvailable.js', () => ({
  default: () => cadence.up,
  useCadenceUiAvailability: () => (cadence.up ? 'yes' : 'no'),
}));

// False where the sibling Cadence checkout is absent (a rented box, CI): `@cadence/ui` is then the stub, which draws nothing.
const cadenceLinked = typeof __CADENCE_UI__ !== 'undefined' && __CADENCE_UI__;

const FIXTURE = JSON.parse(readFileSync(resolve(process.cwd(), 'test/fixtures/ribbon/day.json'), 'utf8'));
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
const PAST = '#ribbon.from=2026-10-30T18:00-07:00&to=2026-11-01T06:00-07:00';

function stubFetch(ribbon) {
  wsFetch.mockImplementation(async (url) => (String(url).startsWith('/api/ribbon') ? ok(ribbon) : ok({})));
  global.fetch = vi.fn(async () => ok({}));
}
const texts = (ids) => ids.map((id) => screen.getByTestId(id).querySelector('h3').textContent);
const key = (k) => act(async () => { fireEvent.keyDown(document.body, { key: k }); });

describe('lane drawer and lane page (COMP-COCKPIT-RIBBON-LANE-1)', () => {
  beforeEach(() => {
    localStorage.clear(); localStorage.setItem('compose:dayUpper', 'lanes'); sessionStorage.clear(); window.history.pushState({}, '', '/');
    wsFetch.mockReset();
    cadence.up = false;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.pushState({}, '', '/'); });

  it('one row table: open, close three ways with focus return, page and back, Cadence unavailable', async () => {
    stubFetch(FIXTURE);
    const onNavigate = vi.fn();
    render(<DayView onNavigate={onNavigate} />);
    const row = await screen.findByTestId('lane-2.0');
    const steps = [
      { name: 'a lane click opens the drawer and the fallback does not run', run: () => fireEvent.click(row), got: () => [!!screen.queryByTestId('lane-drawer'), onNavigate.mock.calls.length], want: [true, 0] },
      { name: 'six sections in the mock order', got: () => texts(['drawer-now', 'drawer-next', 'drawer-landing', 'drawer-landed', 'drawer-lost', 'drawer-who']), want: ['NOW', 'NEXT', 'EXPECTED LANDING', 'LAST LANDED', 'TIME LOST', 'WHO AND WHERE'] },
      { name: 'NOW names the current unit', got: () => screen.getByTestId('drawer-now').textContent.includes('Search filters by workspace'), want: true },
      { name: 'EXPECTED LANDING shows the estimate with its as-of', got: () => screen.getByTestId('drawer-landing').textContent, want: 'EXPECTED LANDINGp50 Mon · p80 Monas of today 16:40' },
      { name: 'LAST LANDED lists newest first with live words', got: () => [...screen.getAllByTestId('drawer-landed-row')].map((r) => r.textContent.includes('deployed') && !r.textContent.includes('not deployed')), want: [true, false] },
      { name: 'TIME LOST adds up the review wait', got: () => screen.getAllByTestId('drawer-lost-row').map((r) => r.textContent), want: ['waiting on review: 3h 30m'] },
      { name: 'the X closes it and focus returns to the row', run: () => fireEvent.click(screen.getByTestId('lane-drawer-close')), got: () => [!!screen.queryByTestId('lane-drawer'), document.activeElement === row], want: [false, true] },
      { name: 'Esc closes it and focus returns to the row', run: async () => { fireEvent.click(row); await screen.findByTestId('lane-drawer'); await key('Escape'); }, got: () => [!!screen.queryByTestId('lane-drawer'), document.activeElement === row], want: [false, true] },
      { name: 'the scrim closes it and focus returns to the row', run: async () => { fireEvent.click(row); await screen.findByTestId('lane-drawer'); fireEvent.click(screen.getByTestId('lane-drawer-scrim')); }, got: () => [!!screen.queryByTestId('lane-drawer'), document.activeElement === row], want: [false, true] },
      { name: 'Open lane page shows the page with the title in question form', run: async () => { fireEvent.click(row); fireEvent.click(await screen.findByTestId('lane-open-page')); }, got: () => [!!screen.queryByTestId('lane-drawer'), screen.getByTestId('lane-page').querySelector('h2').textContent], want: [false, 'Who is on what in 2.0?'] },
      { name: 'the page has one row per unit, newest first', got: () => screen.getAllByTestId('lane-unit-row').map((r) => r.dataset.unit), want: ['COMP-SEARCH-1', 'S-3', 'S-2', 'S-1'] },
      { name: 'the page carries a legend for the segment colours', got: () => screen.getByTestId('lane-legend').textContent, want: 'authorreviewfixgatewaiting on reviewwaiting on younot recordedlanded' },
      { name: 'the landed vs live strip has words for every landed unit', got: () => screen.getAllByTestId('lane-live-row').map((r) => r.textContent.replace(/^.*· /, '')), want: ['deployed', 'landed, not deployed yet'] },
      { name: 'with Cadence unreachable the chain block says so and the rest rendered', got: async () => { await waitFor(() => screen.getByTestId('lane-chain-unavailable')); return [screen.getByTestId('lane-chain-unavailable').textContent, !!screen.queryByTestId('lane-units')]; }, want: ['Cadence not available', true] },
      { name: 'Esc on the page returns to the ribbon, same window', run: () => key('Escape'), got: () => [!!screen.queryByTestId('lane-page'), !!screen.queryByTestId('day-ribbon'), document.activeElement === row, screen.getByTestId('range-bar') != null], want: [false, true, true, true] },
      { name: 'the Day breadcrumb on the page returns too', run: async () => { fireEvent.click(row); fireEvent.click(await screen.findByTestId('lane-open-page')); fireEvent.click(await screen.findByTestId('lane-page-back')); }, got: () => !!screen.queryByTestId('lane-page'), want: false },
    ];
    for (const s of steps) {
      if (s.run) await act(async () => { await s.run(); });
      expect(await s.got(), s.name).toEqual(s.want);
    }
  }, 60000);

  it('a lane waiting for review names the item and its wait instead of presenting it as running', () => {
    render(<LaneDrawer lane={FIXTURE.lanes.find(l => l.lane === 'main')} live now={FIXTURE.now} />);
    const status = screen.getByTestId('drawer-now');
    expect(status.querySelector('h3').textContent).toBe('WAITING');
    expect(status.textContent).toContain('Session token refresh');
    expect(status.textContent).toContain('waiting on review 5h');
  });

  it('in a past window NOW and NEXT read "past window" and the rest still shows', async () => {
    stubFetch({ ...FIXTURE, live: false });
    window.history.pushState({}, '', `/${PAST}`);
    render(<DayView onNavigate={() => {}} />);
    fireEvent.click(await screen.findByTestId('lane-2.0'));
    const rows = [
      { name: 'NOW', got: screen.getByTestId('drawer-now').textContent, want: 'NOWpast window' },
      { name: 'NEXT', got: screen.getByTestId('drawer-next').textContent, want: 'NEXTpast window' },
      { name: 'LAST LANDED still lists landings', got: screen.getAllByTestId('drawer-landed-row').length, want: 2 },
      { name: 'TIME LOST still adds up', got: screen.getAllByTestId('drawer-lost-row').length, want: 1 },
    ];
    for (const r of rows) expect(r.got, r.name).toEqual(r.want);
  }, 30000);

  describe('chain graph provider, sessions source state, Cadence link', () => {
    const lane = FIXTURE.lanes.find((l) => l.lane === '2.0');
    const WIN = { from: FIXTURE.window?.from ?? '2026-11-01T00:00:00-07:00', to: FIXTURE.window?.to ?? '2026-11-02T00:00:00-07:00', now: FIXTURE.now };
    const chainFor = (names) => ({ id: 'units/X/wave-plan.md', unit: 'X', title: 'X plan', problems: [], updatedAt: '2026-11-03T00:00:00Z',
      steps: names.map((n, i) => ({ name: n, dependsOn: i ? [names[i - 1]] : [], state: i ? 'READY' : 'DONE', stateKind: i ? 'ready' : 'done', artifact: null, repo: null, level: i })) });

    it('the preview renders through the client and opens Cadence Chains on the previewed chain', async () => {
      cadence.up = true;
      const chain = chainFor([lane.current.id, 'AFTER-IT']);
      const other = { ...chainFor(['OTHER-UNIT']), id: 'units/OTHER/wave-plan.md', unit: 'OTHER', title: 'Other plan' };
      const client = {
        getChains: vi.fn(async () => ({ chains: [other, chain], errors: [] })),
        getBelt: vi.fn(async () => ({ units: [{ id: lane.current.id, lane: lane.lane }] })),
        getSeats: async () => ({ generatedAt: WIN.now, source: 'cadence', seats: [], unassignedJobs: [], recommendation: null, errors: [] }),
      };
      const openRoom = vi.fn(requestRoomFocus);
      const { rerender } = render(
        <NavigationContext.Provider value={{ openRoom }}>
          <LanePage lane={lane} {...WIN} onBack={() => {}} client={client} />
        </NavigationContext.Provider>,
      );
      const graph = await screen.findByTestId('lane-chain-graph');
      expect(graph.textContent, 'the previewed chain is the lane\'s own').toContain(chain.title);
      expect([!!graph.querySelector('.cb-graph'), screen.queryByTestId('lane-chain-error') == null], 'graph drawn (by the real package only), no error').toEqual([cadenceLinked, true]);
      if (cadenceLinked) await waitFor(() => expect(client.getBelt).toHaveBeenCalled()); // read by the real graph
      try {
        fireEvent.click(screen.getByRole('button', { name: 'Open in Cadence Chains' }));
        expect(openRoom).toHaveBeenCalledWith('cadence', { kind: 'chain', id: chain.id });
        rerender(<CadenceView client={client} />);
        expect((await screen.findByRole('tab', { name: 'Chains' })).getAttribute('aria-selected')).toBe('true');
        if (cadenceLinked) expect(await screen.findByRole('heading', { name: chain.title })).toBeTruthy(); // drawn by the real Chains screen
      } finally {
        resetRoomFocus();
      }
    });

    it('the page and the drawer list the units that wait, and say how many more there are (A06-N6)', () => {
      const waiting = { ...lane, next: [{ id: 'W-1', title: 'First waiting' }, { id: 'W-2', title: 'Second waiting' }], nextTotal: 3 };
      render(<LanePage lane={waiting} {...WIN} onBack={() => {}} />);
      expect(screen.getAllByTestId('lane-next-row').map((r) => r.textContent)).toEqual(['First waiting', 'Second waiting']);
      expect(screen.getByTestId('lane-next').textContent).toContain('and 1 more');
      cleanup();
      render(<LaneDrawer lane={waiting} live now={WIN.now} sessions={sessionsSource({ data: null, error: null, loading: true }, '2.0')} onClose={() => {}} onOpenPage={() => {}} />);
      expect(screen.getByTestId('drawer-next').textContent).toBe('NEXTFirst waitingSecond waitingand 1 more');
      cleanup();
      render(<LanePage lane={{ ...lane, next: [], nextTotal: 0 }} {...WIN} onBack={() => {}} />);
      expect(screen.queryByTestId('lane-next')).toBeNull();
    });

    it('M1: a failed or loading sessions source says so, never "no session found"', () => {
      const text = (sessions) => { cleanup(); render(<LaneDrawer lane={lane} live now={WIN.now} sessions={sessions} onClose={() => {}} onOpenPage={() => {}} />); return screen.getByTestId('drawer-who').textContent; };
      const failed = sessionsSource({ data: { sources: { sm_status: { value: null, error: 'reader failed' } } }, error: null, loading: false }, '2.0');
      const loading = sessionsSource({ data: null, error: null, loading: true }, '2.0');
      const empty = sessionsSource({ data: { sources: { sm_status: { value: { sessions: { value: [], error: null } } } } }, error: null, loading: false }, '2.0');
      expect([failed.status, loading.status, empty.status]).toEqual(['unavailable', 'loading', 'ok']);
      expect(text(failed)).toContain('The list of sessions could not be read.');
      expect(text(failed)).not.toContain('no session found');
      expect(text(loading)).toContain('reading…');
      expect(text(empty)).toContain('no session found for this lane');
    });

    it('the ribbon lane fallback opens Cadence Chains without a preselected chain', async () => {
      cadence.up = true;
      stubFetch(FIXTURE);
      wsFetch.mockImplementation(async (url) => {
        if (String(url).startsWith('/api/ribbon')) return ok(FIXTURE);
        if (url === '/api/cadence-ui/chains') return ok({ chains: [], errors: [] });
        return ok({});
      });
      const openRoom = vi.fn();
      render(<NavigationContext.Provider value={{ openRoom }}><DayView onNavigate={() => {}} /></NavigationContext.Provider>);
      fireEvent.click(await screen.findByTestId('lane-2.0'));
      fireEvent.click(await screen.findByTestId('lane-open-page'));
      expect(await screen.findByTestId('lane-chain-none')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Browse Cadence Chains' }));
      expect(openRoom).toHaveBeenCalledWith('cadence', { kind: 'chain', id: null });
    });

    it('a lane whose units could not be read is not known, never "nothing running" (C9-G05-4)', async () => {
      const lanes = FIXTURE.lanes.map((l) => (l.lane === '2.0' ? { ...l, current: null, lastEnd: null, next: [], nextTotal: 0, spans: [], marks: [] } : l));
      stubFetch({ ...FIXTURE, lanes, sourceErrors: { 'stamps.2.0': 'timed out' } });
      render(<DayView onNavigate={() => {}} />);
      fireEvent.click(await screen.findByTestId('lane-2.0'));
      const drawer = (await screen.findByTestId('lane-drawer')).textContent;
      expect(drawer).toMatch(/NOWnot known, the units of this lane could not be read/);
      expect(drawer).not.toMatch(/nothing (running|queued|landed)/);
      fireEvent.click(screen.getByTestId('lane-open-page'));
      expect((await screen.findByTestId('lane-units-empty')).textContent).toMatch(/not known/);
    });
  });
});
