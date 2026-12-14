/**
 * first-rooms.test.jsx — COMP-TABS-ROOMS-1: the first screen opens on Briefing, remembers the chosen tab, and every room,
 * Settings and the seat room sit one click away in the "All rooms" sheet. wsFetch is mocked: no network, no live store.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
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

import FirstScreen, { initialTab } from '../../src/components/first/FirstScreen.jsx';
import AllRooms from '../../src/components/first/AllRooms.jsx';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';
import { ROOMS, GEAR_VIEW, FIRST_TAB_STORAGE, FIRST_TAB_EVENT, escapeTarget, roomEntryView } from '../../lib/view-keys.js';

const payload = {
  asOf: '2026-12-14T05:00:00Z', since: null, sources: { ledger: { ok: true } },
  opening: { text: 'Nothing is moving.', cites: [] }, waiting: [], efforts: [], edges: [], done: [], doneNote: 'first visit', parked: [],
  seats: { line: 'Room left: seat1 40%, seat2 70%', bars: [{ name: 'seat1', room: '40%' }, { name: 'seat2', room: '70%' }, { name: 'seat3', room: '10%' }, { name: 'seat4', room: null }] },
};
const tabBtn = (name) => screen.findByRole('tab', { name });
const open = (search = '') => render(<FirstScreen search={search} since={null} pollMs={600000} />);

beforeEach(() => { cleanup(); resetSourceReads(); localStorage.clear(); routes.handler = (u) => (u.startsWith('/api/efforts') ? payload : null); });

describe('the remembered tab', () => {
  it('fresh storage opens Briefing', async () => {
    open();
    expect((await tabBtn('Briefing')).getAttribute('aria-selected')).toBe('true');
  });

  it('a chosen tab is reopened after a reload', async () => {
    open();
    fireEvent.click(await tabBtn('Map'));
    expect(localStorage.getItem(FIRST_TAB_STORAGE)).toBe('map');
    cleanup();
    open();
    expect((await tabBtn('Map')).getAttribute('aria-selected')).toBe('true');
  });

  it('a ?tab= link wins once and is not stored; garbage in storage falls back to Briefing', () => {
    localStorage.setItem(FIRST_TAB_STORAGE, 'map');
    expect(initialTab('?tab=storylines')).toBe('storylines');
    expect(localStorage.getItem(FIRST_TAB_STORAGE)).toBe('map');
    localStorage.setItem(FIRST_TAB_STORAGE, 'nope');
    expect(initialTab('')).toBe('briefing');
  });

  it('the Cmd-K event switches the mounted tab and remembers it', async () => {
    open();
    await tabBtn('Briefing');
    window.dispatchEvent(new CustomEvent(FIRST_TAB_EVENT, { detail: { tab: 'storylines' } }));
    expect((await tabBtn('Storylines')).getAttribute('aria-selected')).toBe('true');
    expect(localStorage.getItem(FIRST_TAB_STORAGE)).toBe('storylines');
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
