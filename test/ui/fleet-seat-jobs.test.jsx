/**
 * fleet-seat-jobs.test.jsx — a selected seat lists only its own jobs, with its own totals. Fake data client: no network, no files.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));
import { NavigationContext } from '../../src/lib/navigation.jsx';
import { CadenceFleet } from '../../src/components/cockpit/FleetView.jsx';

const cadenceLinked = typeof __CADENCE_UI__ !== 'undefined' && __CADENCE_UI__;
const empty = { generatedAt: new Date().toISOString(), errors: [] };
const row = (session, id, state = 'alive') => ({ id, session, label: id, workKind: null, pid: 1, startProven: state !== 'done', startedAt: empty.generatedAt, logPath: null, state, ageMs: 60_000, logAgeMs: null, outcome: null });
// "build" is a job id in two sessions: lane-a runs on seat3, lane-b on seat4
const JOBS = [row('lane-a', 'build'), row('lane-b', 'build', 'stalled'), row('lane-a', 'old', 'done')];
const seat = (id, jobs) => ({ id, label: id, vendor: 'claude', fiveHour: null, sevenDay: null, reserved: false, reservedWhy: null, open: true, openWhy: null, jobs: jobs.map(j => ({ presence: 'confirmed', startedAt: empty.generatedAt, ...j })) });
const seats = (over = {}) => ({
  ...empty, source: 'usage_watch', recommendation: null, unassignedJobs: [], occupancy: { registry: 'read' },
  seats: [seat('seat3', [{ session: 'lane-a', id: 'build' }]), seat('seat4', []), seat('seat5', [{ session: 'lane-b', id: 'build' }, { session: 'lane-c', id: 'unread' }])],
  ...over,
});
const client = (getSeats) => ({
  getBelt: async () => ({ ...empty, units: [], lanes: [], readiness: null }), getAttention: async () => ({ ...empty, alerts: [], overdue: [], asks: [] }),
  getSessions: async () => ({ ...empty, counts: { busy: 0, idle: 0, unknown: 0 }, sessions: [] }),
  getGates: async () => ({ ...empty, gates: [], engines: [], queue: { mode: null, waiting: [] }, lastLaunch: { label: null, ageS: null } }),
  getVitals: async () => ({ ...empty, disk: null, spend: null, today: null, ledger: [] }), getSeats,
  getJobs: async () => ({ ...empty, capped: false, counts: { alive: 1, stalled: 1, 'dead-open': 0, unknown: 0, done: 1 }, jobs: JOBS }),
});
const show = async (id, getSeats = async () => seats(), fleet = { data: null }) => {
  const nav = { openRoom: vi.fn(), openUnit: vi.fn(), canNavigate: () => true };
  render(<NavigationContext.Provider value={nav}><CadenceFleet client={client(getSeats)} fleet={fleet} focus={{ kind: 'seat', id }} /></NavigationContext.Provider>);
  return screen.findByTestId('fleet-jobs');
};
const listed = () => [...document.querySelectorAll('[data-job]')].length;
const counts = (card) => card.querySelector('[data-job-counts]').textContent;
const total = (card) => card.querySelector('header .cb-num').textContent;
beforeEach(() => cleanup());

describe.skipIf(!cadenceLinked)('Fleet jobs under a seat', () => {
  it('lists only the seat job, not the same id of another session, and counts only it; clear brings every job back', async () => {
    const card = await show('seat3');
    await within(card).findByText(/showing 1 open job of seat seat3/);
    fireEvent.click(within(card).getByText('show all (1 more)'));
    expect(listed()).toBe(1);
    expect(card.querySelector('[data-job="build"]').textContent).toContain('lane-a');
    expect(total(card)).toBe('1');
    expect(counts(card)).toContain('0 stalled');
    expect(counts(card)).toContain('1 alive');
    expect(counts(card)).not.toContain('done');
    expect(card.textContent).toContain('Finished jobs are not listed by seat.');
    expect(card.textContent).toContain('View them in All seats.');
    fireEvent.click(within(card).getByRole('button', { name: 'All seats' }));
    await waitFor(() => expect(listed()).toBe(3));
    expect(total(card)).toBe('2');
    expect(counts(card)).toContain('1 done');
  });

  it.each([
    ['inactive registration', { presence: 'inactive' }],
    ['remote job', { presence: 'remote' }],
    ['unknown presence', { presence: 'unknown' }],
    ['newer launch with a reused id', { mark: 'other-launch' }],
    ['different start time', { startedAt: '2026-01-15T00:00:00.000Z' }],
  ])('keeps a seat free of an unverified match: %s', async (_, fields) => {
    const card = await show('seat3', async () => seats({
      seats: [seat('seat3', [{ session: 'lane-a', id: 'build', ...fields }])],
    }));
    await within(card).findByText(/could not be verified/);
    expect(listed()).toBe(0);
    expect(total(card)).toBe('0');
    expect(card.textContent).not.toContain('No open jobs on this seat.');
    fireEvent.click(within(card).getByRole('button', { name: 'All seats' }));
    await waitFor(() => expect(counts(card)).toContain('1 done'));
  });

  it('keeps the live seat job but never attaches the folder or unit of an earlier launch', async () => {
    const previous = { session: 'lane-a', id: 'build', startedAt: '2025-03-01T11:00:00.000Z',
      unit: 'OLD-1', places: [{ folder: 'previous/project' }] };
    const fleet = { data: { sources: { sm_status: { value: { jobs: { value: [previous] } } } } } };
    const card = await show('seat3', undefined, fleet);
    await within(card).findByText(/showing 1 open job of seat seat3/);
    fireEvent.click(within(card).getByText('show all (1 more)'));
    const facts = within(card).getByTestId('job-facts');
    expect(facts.textContent).not.toMatch(/OLD-1|previous\/project/);
    expect(facts.textContent).toContain('Unit unknown');
    expect(total(card)).toBe('1');
  });

  it.each(['unknown', 'inactive', 'remote'])('does not claim a missing %s registration as a job', async (presence) => {
    const card = await show('seat3', async () => seats({ seats: [seat('seat3', [{ session: 'lane-c', id: 'gone', presence }])] }));
    await within(card).findByText(/showing 0 open jobs of seat seat3/);
    expect(card.textContent).not.toContain('more job of this seat');
    expect(card.textContent).toContain('could not be verified');
    expect(card.textContent).not.toContain('No open jobs on this seat.');
  });

  it('a seat with no job lists none and counts zero', async () => {
    const card = await show('seat4');
    await within(card).findByText('No open jobs on this seat.');
    expect(listed()).toBe(0);
    expect(total(card)).toBe('0');
    expect(card.textContent).not.toContain('show all');
  });

  it('says when a job of the seat is not in the job list, and when the registry was only partly read', async () => {
    const card = await show('seat5', async () => seats({ occupancy: { registry: 'partial' } }));
    await within(card).findByText('1 more job of this seat is not in this list.');
    expect(card.textContent).toContain('The job registry was only partly read.');
    expect(listed()).toBe(1);
  });

  it.each([
    ['there was no registry reading', async () => seats({ occupancy: undefined, seats: [seat('seat3', [])] })],
    ['there was an unknown registry status', async () => seats({ occupancy: { registry: 'unchecked' } })],
    ['the job registry is not read', async () => seats({ occupancy: { registry: 'unavailable' } })],
    ['missing seat jobs', async () => seats({ seats: [{ id: 'seat3' }] })],
    ['the seat reading fails', async () => { throw new Error('Cadence could not be read.'); }],
    ['the seat is not in the reading', async () => seats({ seats: [] })],
  ])('%s: unknown, no job and no zero', async (_name, getSeats) => {
    const card = await show('seat3', getSeats);
    await within(card).findByText('The jobs of this seat are unknown until the seat list can be read.');
    expect(listed()).toBe(0);
    expect(card.querySelector('[data-job-counts]')).toBeNull();
    expect(total(card)).toBe('…');
  });
});
