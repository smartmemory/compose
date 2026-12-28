/**
 * first-rooms.test.jsx — COMP-TABS-ROOMS-1 / COMP-OVERVIEW-1: the first screen is the Overview home, its page rides the URL
 * (never storage), legacy tab links open their page, and every room,
 * Settings and the seat room sit one click away in the "All rooms" sheet. wsFetch is mocked: no network, no live store.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import React from 'react';

const routes = { handler: () => null };
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => {
    const r = routes.handler(url, opts);
    if (r == null) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));

import FirstScreen, { requestOverviewPage } from '../../src/components/first/FirstScreen.jsx';
import AllRooms, { SeatBars } from '../../src/components/first/AllRooms.jsx';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';
import { ROOMS, GEAR_VIEW, FIRST_TAB_STORAGE, FIRST_TAB_EVENT, escapeTarget, roomEntryView } from '../../lib/view-keys.js';

const payload = {
  asOf: '2026-12-14T05:00:00Z', since: null, sources: { ledger: { ok: true } },
  opening: { text: 'Nothing is moving.', cites: [] }, waiting: [], efforts: [], edges: [], done: [], doneNote: 'first visit', parked: [],
  seats: { line: 'Room left: seat1 40%, seat2 70%', bars: [{ name: 'seat1', room: '40%' }, { name: 'seat2', room: '70%' }, { name: 'seat3', room: '10%' }, { name: 'seat4', room: null }] },
};
const pageOf = async () => (await screen.findByTestId('first-screen')).getAttribute('data-page');
const open = (search = '') => render(<FirstScreen search={search} since={null} pollMs={600000} />);

beforeEach(() => { cleanup(); resetSourceReads(); localStorage.clear(); routes.handler = (u) => (u.startsWith('/api/efforts') ? payload : null); });

describe('the Overview page', () => {
  beforeEach(() => { window.history.replaceState(null, '', '/?view=first'); });

  it('opens on the Overview home, whatever an old remembered tab says', async () => {
    localStorage.setItem(FIRST_TAB_STORAGE, 'map');
    open('?view=first');
    expect(await pageOf()).toBe('home');
    expect(screen.getByTestId('overview-nav-home').getAttribute('aria-current')).toBe('page');
  });

  it('a chosen page goes into the URL, never into storage', async () => {
    open('?view=first');
    await screen.findByTestId('overview-nav-plan');
    await waitFor(() => expect(screen.queryByText(/^Reading what is being worked on/)).toBeNull()); // a page is there to read
    fireEvent.click(screen.getByTestId('overview-nav-plan'));
    expect(await pageOf()).toBe('plan');
    expect(new URLSearchParams(window.location.search).get('tab')).toBe('plan');
    expect(localStorage.getItem(FIRST_TAB_STORAGE)).toBeNull();
  });

  it('a retired ?tab= link opens its replacement; an unknown one opens the home', async () => {
    window.history.replaceState(null, '', '/?view=first&tab=storylines');
    open('?view=first&tab=storylines');
    expect(await pageOf()).toBe('work');
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('tab')).toBe('work'));
    cleanup();
    open('?view=first&tab=nope');
    expect(await pageOf()).toBe('home');
  });

  it("the retired link's rewrite keeps the other params and the hash, and adds no history step", async () => {
    window.history.replaceState(null, '', '/?view=first&tab=map&k=1#note');
    const before = window.history.length;
    open('?view=first&tab=map&k=1');
    expect(await pageOf()).toBe('plan');
    await waitFor(() => expect(window.location.search).toBe('?view=first&tab=plan&k=1'));
    expect(window.location.hash).toBe('#note');
    expect(window.history.length).toBe(before);
  });

  it('the Cmd-K request switches the mounted page', async () => {
    open('?view=first');
    expect(await pageOf()).toBe('home');
    await act(async () => { requestOverviewPage('work'); });
    expect(await pageOf()).toBe('work');
    await act(async () => { window.dispatchEvent(new CustomEvent(FIRST_TAB_EVENT, { detail: { tab: 'capacity' } })); });
    expect(await pageOf()).toBe('capacity');
  });
});

describe('the All rooms sheet', () => {
  it('every room of ROOMS and Settings is one click away and opens its entry view', () => {
    const onViewChange = vi.fn(); const onClose = vi.fn();
    render(<AllRooms open onClose={onClose} onViewChange={onViewChange} seatsDoc={payload.seats} />);
    for (const r of ROOMS) {
      onViewChange.mockClear();
      fireEvent.click(screen.getByTestId('all-rooms-' + r.key));
      expect(onViewChange).toHaveBeenCalledWith(roomEntryView(r.key, {}, undefined));
    }
    fireEvent.click(screen.getByTestId('all-rooms-settings'));
    expect(onViewChange).toHaveBeenLastCalledWith(GEAR_VIEW);
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the seat room line and a bar per seat with words beside it; an unknown reading says unknown', () => {
    render(<AllRooms open onClose={() => {}} onViewChange={() => {}} seatsDoc={payload.seats} />);
    const seats = screen.getByTestId('all-rooms-seats');
    expect(seats.textContent).toContain('Room left: seat1 40%, seat2 70%');
    expect(seats.querySelectorAll('li')).toHaveLength(4);
    expect(seats.textContent).toContain('unknown');
  });

  it('an unreadable seat source is named, never zero', () => {
    render(<AllRooms open onClose={() => {}} onViewChange={() => {}} seatsDoc={null} />);
    expect(screen.getByTestId('all-rooms-seats').textContent).toContain('Seat room unknown');
    cleanup();
    render(<SeatBars seats={null} why="reader missing: usage_watch.py" />);
    expect(screen.getByTestId('all-rooms-seats').textContent).toBe('The usage of the seats was not found.');
  });

  it('carries the alerts slot and Esc closes it', () => {
    const onClose = vi.fn();
    render(<AllRooms open onClose={onClose} onViewChange={() => {}} seatsDoc={payload.seats} alerts={<span data-testid="alerts-slot">chip</span>} />);
    expect(screen.getByTestId('alerts-slot')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('renders nothing while closed', () => {
    render(<AllRooms open={false} onClose={() => {}} onViewChange={() => {}} seatsDoc={payload.seats} />);
    expect(screen.queryByTestId('all-rooms')).toBeNull();
  });
});

describe('Esc from a room', () => {
  it('goes to the first screen from every room top level and Settings, and nowhere from the first screen', () => {
    for (const r of ROOMS) expect(escapeTarget(r.views[0])).toBe('first');
    expect(escapeTarget(GEAR_VIEW)).toBe('first');
    expect(escapeTarget('first')).toBeNull();
  });
});
