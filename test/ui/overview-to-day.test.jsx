/**
 * COMP-ROOM-ROADMAP G9 (acceptance A02-F4, row 019): a unit chosen in the Overview is still chosen in Day, on the day of its
 * recorded attempt. The step's link files the unit and its time; Day opens its Live work look there, drops filters that would
 * hide the unit, and names a unit that has no block on the days shown.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const { captured } = vi.hoisted(() => ({ captured: { props: null } }));
vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' })) }));
import { wsFetch } from '../../src/lib/wsFetch.js';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import { EffortsContext } from '../../src/components/first/shared/EffortsContext.js';
import { EffortHistory, StepDayLink } from '../../src/overview/History.jsx';
import { requestRoomFocus, resetRoomFocus } from '../../src/components/cockpit/roomFocus.js';
import { LiveWork } from '../../src/components/cockpit/ops/LiveWorkView.jsx';
import DayView, { UPPER_KEY } from '../../src/components/ribbon/DayView.jsx';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const INDEX = {
  asOf: '2026-12-24T11:59:00Z',
  units: [
    { id: 'SVC-1', lane: 'main', title: 'Build the service', state: 'review', dispatchedAt: '2026-12-20T12:57:00Z' },
    { id: 'OTHER-1', lane: 'side', title: 'Other work', state: 'landed', landedAt: '2026-12-24T09:00:00Z' },
  ],
};
const source = { data: INDEX, error: null, loading: false, stale: false };
const q = () => new URLSearchParams(window.location.search);
const live = (props) => <LiveWork source={source} now={NOW} reducedMotion settings={null} onUnitAddress={() => {}} {...props} />;

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); resetRoomFocus(); captured.props = null;
  window.history.replaceState(null, '', '/?view=day');
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the Overview hands the unit and its recorded time to Day', () => {
  const link = (p, openRoom) => render(<EffortsContext.Provider value={{ changed: new Set(), version: 0, openRoom }}><StepDayLink p={p} /></EffortsContext.Provider>);

  it('a step with a recorded attempt carries its time; one without carries none', () => {
    const openRoom = vi.fn();
    link({ unit: 'SVC-1', recorded: { at: '2026-12-20T12:57:00Z' } }, openRoom);
    fireEvent.click(screen.getByTestId('overview-step-day'));
    expect(openRoom).toHaveBeenLastCalledWith('day', { kind: 'unit', id: 'SVC-1', at: '2026-12-20T12:57:00Z' });
    cleanup();
    link({ unit: 'SVC-1' }, openRoom);
    fireEvent.click(screen.getByTestId('overview-step-day'));
    expect(openRoom).toHaveBeenLastCalledWith('day', { kind: 'unit', id: 'SVC-1', at: null });
  });

  it('the day history of an effort that is one unit keeps that unit; any other effort opens Day as before', () => {
    const openRoom = vi.fn();
    const onNavigate = vi.fn();
    const show = (e) => render(<EffortsContext.Provider value={{ changed: new Set(), version: 0, openRoom }}><EffortHistory e={e} onNavigate={onNavigate} /></EffortsContext.Provider>);
    show({ id: 'unit:SVC-1', name: 'Build', beats: [] });
    fireEvent.click(screen.getByTestId('overview-day-history'));
    expect(openRoom).toHaveBeenCalledWith('day', { kind: 'unit', id: 'SVC-1', at: null });
    cleanup();
    show({ id: 'wave:W-1', name: 'Wave', beats: [] });
    fireEvent.click(screen.getByTestId('overview-day-history'));
    expect(onNavigate).toHaveBeenCalledWith('day');
    expect(openRoom).toHaveBeenCalledTimes(1);
  });
});

describe('F-07: a unit that is filed in two lanes', () => {
  const twin = (lane) => ({ id: 'TWIN-1', lane, title: `Twin in ${lane}`, state: 'review', dispatchedAt: '2026-12-24T08:00:00Z' });
  const twins = { ...source, data: { ...INDEX, units: [...INDEX.units, twin('desk'), twin('side')] } };

  it('its address and a jump from the Overview open neither block by guess', () => {
    const { unmount } = render(live({ source: twins, unitAddress: 'TWIN-1' }));
    expect(screen.queryByTestId('look-panel')).toBeNull();
    unmount();
    render(live({ source: twins, unitAddress: null, asked: { id: 'TWIN-1', at: '2026-12-24T08:00:00Z' }, onAsked: () => {} }));
    expect(screen.queryByTestId('look-panel')).toBeNull();
  });
  it('the block a person clicks opens, and in a view of one lane the address opens the block of that lane', () => {
    const { unmount } = render(live({ source: twins }));
    fireEvent.click(screen.getByLabelText(/TWIN-1, lane side/));
    expect(screen.getByTestId('look-panel').textContent).toContain('Twin in side');
    unmount();
    render(live({ source: twins, unitAddress: 'TWIN-1', initialView: { lane: 'side' } }));
    expect(screen.getByTestId('look-panel').textContent).toContain('Twin in side');
  });
});

describe('Live work shows the unit it was asked for', () => {
  it('opens the unit on the day of its recorded attempt, not on today, and writes that day to the address', () => {
    const onAsked = vi.fn();
    const { rerender } = render(live({ unitAddress: 'SVC-1', asked: { id: 'SVC-1', at: '2026-12-20T12:57:00Z' }, onAsked }));
    expect(onAsked).toHaveBeenCalled();
    rerender(live({ unitAddress: 'SVC-1', asked: null, onAsked }));
    expect(screen.getByTestId('live-work').dataset.day).toBe('2026-12-20');
    expect(screen.getByTestId('look-panel').getAttribute('aria-label')).toBe('Unit SVC-1');
    expect(q().get('liveDay')).toBe('2026-12-20');
  });

  it('with no recorded time it shows the last day the unit is on; filters that hide it are cleared', () => {
    window.history.replaceState(null, '', '/?view=day&liveLane=side&proj=Forge');
    const { rerender } = render(live({ unitAddress: 'OTHER-1', asked: { id: 'OTHER-1', at: null }, onAsked: () => {}, initialView: { lane: 'main', proj: 'Forge' } }));
    rerender(live({ unitAddress: 'OTHER-1', asked: null }));
    expect(screen.getByTestId('live-work').dataset.day).toBe('2026-12-24');
    expect(screen.getByTestId('look-panel').getAttribute('aria-label')).toBe('Unit OTHER-1');
    expect([q().get('liveLane'), q().get('proj')]).toEqual([null, null]);
  });

  it('waits for the data, and names a unit that has no block on the days shown', () => {
    const onAsked = vi.fn();
    const ask = { id: 'OLD-9', at: '2026-11-02T10:00:00Z' };
    const { rerender } = render(live({ source: { data: null, loading: true }, unitAddress: 'OLD-9', asked: ask, onAsked }));
    expect(onAsked).not.toHaveBeenCalled();
    rerender(live({ unitAddress: 'OLD-9', asked: ask, onAsked }));
    rerender(live({ unitAddress: 'OLD-9', asked: null, onAsked }));
    expect(screen.getByTestId('look-asked-absent').textContent).toBe('OLD-9 has no activity recorded on the days shown here.');
    expect(screen.queryByTestId('look-panel')).toBeNull();
  });
});

describe('A02-N5: the open unit is in the address and stays open', () => {
  it('over a change of look, the List and back; a reload on that day opens it again', () => {
    const onUnitAddress = vi.fn();
    const props = { unitAddress: 'SVC-1', onUnitAddress, initialView: { day: '2026-12-20' } };
    const open = () => screen.queryByTestId('look-panel')?.getAttribute('aria-label');
    render(live(props)); // = a load of ?view=day&liveDay=2026-12-20&unit=SVC-1
    expect(open()).toBe('Unit SVC-1');
    for (const b of ['look-btn-sky', 'look-btn-board', 'look-names', 'look-names', 'look-btn-flow']) {
      fireEvent.click(screen.getByTestId(b));
      expect(open()).toBe('Unit SVC-1');
    }
    expect(onUnitAddress).not.toHaveBeenCalledWith(null);
    fireEvent.click(screen.getByLabelText('Close'));
    expect(onUnitAddress).toHaveBeenLastCalledWith(null);
  });
});

describe('Day takes the request', () => {
  const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
  it('opens the Live work look and the unit even when the lanes timeline was last used, without changing that choice', async () => {
    resetFleetPoller();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    wsFetch.mockImplementation(async (url) => ok(String(url).startsWith('/api/units/index') ? INDEX : {}));
    global.fetch = vi.fn(async () => ok({}));
    localStorage.setItem(UPPER_KEY, 'lanes');
    requestRoomFocus('day', { kind: 'unit', id: 'SVC-1', at: '2026-12-20T12:57:00Z' });
    const openUnit = vi.fn();
    render(<NavigationContext.Provider value={{ openUnit, closeUnit: vi.fn(), unit: null }}><DayView onNavigate={() => {}} /></NavigationContext.Provider>);
    expect(await screen.findByTestId('day-look')).toBeTruthy();
    await waitFor(() => expect(openUnit).toHaveBeenCalledWith('SVC-1', { replace: true })); // once the unit index has loaded; one Back leaves Day
    expect(localStorage.getItem(UPPER_KEY)).toBe('lanes');
  });

  it.each([['/?view=day&unit=SVC-1&liveDay=2026-12-20', 'Live work'], ['/?view=day', 'Summary']])('on a phone %s opens %s, so a reload keeps the unit on screen', async (address, side) => {
    resetFleetPoller();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    wsFetch.mockImplementation(async (url) => ok(String(url).startsWith('/api/units/index') ? INDEX : {}));
    global.fetch = vi.fn(async () => ok({}));
    window.history.replaceState(null, '', address);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    render(<NavigationContext.Provider value={{ openUnit: vi.fn(), closeUnit: vi.fn(), unit: null }}><DayView onNavigate={() => {}} /></NavigationContext.Provider>);
    expect((await screen.findByRole('button', { name: side })).getAttribute('aria-pressed')).toBe('true');
  });
});
