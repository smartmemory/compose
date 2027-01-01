/** COMP-ROOM-DAY 022: the lane drawer names seat, allowance and session, on the desktop drawer and from the phone's Day page. */
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

vi.mock('../../src/components/cockpit/ops/LiveWorkView.jsx', () => ({ default: () => null }));
vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' })) })); // the vision store asks for the open session as it loads
import { wsFetch } from '../../src/lib/wsFetch.js';
import DayView from '../../src/components/ribbon/DayView.jsx';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';

const DAY = JSON.parse(readFileSync(resolve(process.cwd(), 'test/fixtures/ribbon/day.json'), 'utf8'));
const LANE = DAY.lanes.find((l) => l.lane === '2.0');
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
const SEATS = { v: 1, seats: { value: { generated_at: DAY.now, seats: [{ id: 'seat1', label: 'Claude Team seat 1', vendor: 'claude', status: 'ok', five_h: { used_pct: 36, resets_at: '2099-01-01T00:00:00Z' }, seven_d: { used_pct: null, resets_at: null } }] }, error: null } };
const fleet = (jobs) => ({ generated: 'x', sources: { sm_status: { value: { jobs: { value: jobs, error: null }, sessions: { value: [], error: null } }, error: null } } });
const JOB = { id: 'j', session: 'sm20-main', report: `/x/units/${LANE.current.id}/report.md`, alive: true, age: 60, seat: 'seat1' };
function stub(jobs) {
  const answer = async (url) => {
    const u = String(url);
    if (u.startsWith('/api/ribbon')) return ok(DAY);
    if (u.startsWith('/api/usage/seats')) return ok(SEATS);
    if (u.startsWith('/api/fleet')) return ok(fleet(jobs));
    return ok({});
  };
  wsFetch.mockImplementation(answer);
  global.fetch = vi.fn(answer);
}
const width = (w) => Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w });

describe('lane drawer seat lines (022)', () => {
  beforeEach(() => { localStorage.clear(); localStorage.setItem('compose:dayUpper', 'lanes'); sessionStorage.clear(); window.history.pushState({}, '', '/'); wsFetch.mockReset(); resetFleetPoller(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); width(1024); });

  it('desktop: the seat with what is left, and the session that started the work', async () => {
    width(1440); stub([JOB]);
    render(<DayView onNavigate={() => {}} />);
    fireEvent.click(await screen.findByTestId('lane-2.0'));
    expect((await screen.findByText('Seat 1')).closest('[data-testid]').dataset.testid).toBe('drawer-seat');
    expect(screen.getByTestId('drawer-five').textContent).toContain('64% left');
    expect(screen.getByTestId('drawer-seven').textContent).toContain('unknown');
    expect(screen.getByTestId('drawer-session').textContent).toContain('sm20-main');
  });

  it('phone: the lane\'s state opens the same drawer; without a record allowance and session say unknown; closing gives the focus back', async () => {
    width(390); stub([]);
    render(<DayView onNavigate={() => {}} />);
    const open = (await screen.findAllByTestId('day-phone-lane-open')).find((b) => b.dataset.lane !== '2.0');
    fireEvent.click(open);
    await screen.findByTestId('lane-drawer');
    await screen.findByText('no session found for this lane');
    expect(screen.getByTestId('drawer-seat').textContent).toContain('the last seat noted for this lane');
    expect(screen.getByTestId('drawer-five').textContent).toContain('unknown');
    expect(screen.getByTestId('drawer-session').textContent).toContain('unknown');
    fireEvent.click(screen.getByTestId('lane-drawer-close'));
    expect(document.activeElement).toBe(open);
  });
});
