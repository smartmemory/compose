/**
 * overview-capacity.test.jsx — COMP-OVERVIEW-1 fix r1 (plan, Release evidence: Capacity recovery). Quota, occupied slots,
 * queue eligibility and open jobs are separate figures, each with its own source time; a partial reading, a true zero and
 * a failed refresh read differently; a kept reading shows only in the workspace that read it. wsFetch and the workspace
 * context are mocked: no network, no live store.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const routes = { fleet: null, calls: [] };
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => {
    routes.calls.push({ url, opts });
    let r = null;
    if (url.startsWith('/api/efforts')) r = routes.efforts;
    else if (url.startsWith('/api/fleet')) r = routes.fleet;
    if (r == null) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));
const ws = { current: { workspace: { id: 'a', root: '/work/alpha' } } };
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ws.current, WorkspaceProvider: ({ children }) => children }));

import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';
import { resetWorkspaceFleet } from '../../src/overview/fleetReading.js';

const T = Date.parse('2026-12-15T05:00:00Z');
const ok = (value, ts = T) => ({ value, error: null, ts });
const down = (error, ts = T) => ({ value: null, error, ts });
const efforts = {
  asOf: '2026-12-15T05:00:00Z', since: null, sources: { ledger: { ok: true }, seats: { ok: true } }, opening: { text: '', cites: [] },
  waiting: [], edges: [], done: [], doneNote: '', parked: [], seats: { line: '', bars: [] }, efforts: [],
};
const status = (sessions, jobs) => ok({ sessions, jobs });
const zero = {
  generated: '2026-12-15T05:00:00Z',
  sources: {
    stratum: ok({ count: 0, max: 4, jobs: [] }),
    cadence: ok({ readiness: { launchable: 0 }, ready: [] }),
    sm_status: status(ok([]), ok([])),
  },
};
const page = () => screen.getByTestId('first-screen');
const time = (k) => screen.getByTestId('capacity-time-' + k).textContent.trim();

beforeEach(() => {
  cleanup(); resetSourceReads(); resetFleetPoller(); resetWorkspaceFleet(); localStorage.clear();
  routes.efforts = efforts; routes.fleet = zero; routes.calls = [];
  ws.current = { workspace: { id: 'a', root: '/work/alpha' } };
  window.history.replaceState(null, '', '/?view=first&tab=capacity');
});

describe('COMP-OVERVIEW-1 Capacity recovery', () => {
  it('a true zero reads as zero, each figure with its own read time, none of them unavailable', async () => {
    render(<FirstScreen search="?view=first&tab=capacity" since={null} pollMs={600000} />);
    expect(await screen.findByText('0 / 4')).toBeTruthy();
    expect(page().textContent).toMatch(/0 launchable · 0 blocked/);
    expect(page().textContent).not.toMatch(/Unavailable|Unknown/);
    for (const k of ['seats', 'slots', 'busy', 'queue', 'jobs']) expect(time(k)).toMatch(/^read 15 Dec/);
    expect(screen.queryByTestId('overview-fleet-retry')).toBeNull(); // nothing to recover from
  });

  it('a partial reading names what is missing and why, keeps the figures that were read, and marks a stale one', async () => {
    routes.fleet = {
      generated: '2026-12-15T05:00:00Z',
      sources: {
        stratum: down('stratum refused (exit 4)'),
        cadence: { ...ok({ readiness: { launchable: 3 }, ready: [] }, T - 120_000), stale: true },
        sm_status: status(ok([{ busy: true }, { busy: false }]), down('jobs feed down')),
      },
    };
    render(<FirstScreen search="?view=first&tab=capacity" since={null} pollMs={600000} />);
    expect(await screen.findByText(/3 launchable/)).toBeTruthy();
    expect(time('slots')).toBe('not read') // the reader's own text is in the console;
    expect(time('jobs')).toBe('not read: see diagnostics');
    // fix r2 (correction 5): one plain line, the raw reason only on demand.
    expect(screen.getByTestId('overview-jobs-unavailable').textContent).toBe('Jobs unavailable');
    const diag = screen.getByTestId('overview-jobs-diagnostics');
    expect(diag.open).toBe(false);
    expect(diag.querySelector('summary').textContent).toBe('Show diagnostics');
    expect(diag.querySelector('pre').textContent).toBe('jobs feed down');
    expect(page().textContent).not.toMatch(/Jobs feed unavailable|did not provide a count/);
    expect(time('queue')).toMatch(/^last known 1[45] Dec/); // the day of the reader's own time zone
    expect(time('busy')).toMatch(/^read 15 Dec/);
    expect(page().textContent).toMatch(/Stratum slots used.*Unknown/);
    expect(page().textContent).toMatch(/Busy sessions.*1/);
    expect(screen.getByTestId('overview-fleet-retry').textContent).toBe('Refresh');
  });

  it('a failed refresh keeps the last reading in its own workspace only, and Retry recovers', async () => {
    routes.fleet = { ...zero, sources: { ...zero.sources, stratum: ok({ count: 2, max: 4, jobs: [] }) } };
    const view = render(<FirstScreen search="?view=first&tab=capacity" since={null} pollMs={600000} />);
    expect(await screen.findByText('2 / 4')).toBeTruthy();
    routes.fleet = null; // the fleet route now answers 503
    fireEvent.click(screen.getByLabelText('Refresh data')); // the header's refresh: the reading is whole, so no Retry shows yet
    expect((await screen.findByTestId('overview-fleet-failed')).textContent).toMatch(/Showing the last reading, from/);
    expect(screen.getByText('2 / 4')).toBeTruthy();

    // B never read the fleet: A's kept reading is not shown there.
    ws.current = { workspace: { id: 'b', root: '/work/beta' } };
    view.rerender(<FirstScreen search="?view=first&tab=capacity" since={null} pollMs={600000} />);
    expect(await screen.findByText('beta')).toBeTruthy();
    expect((await screen.findByTestId('overview-fleet-failed')).textContent).toMatch(/No fleet reading yet/);
    expect(screen.queryByText('2 / 4')).toBeNull();
    expect(time('slots')).toBe('not read');

    // Back in A, its own last reading shows again, still marked as kept.
    ws.current = { workspace: { id: 'a', root: '/work/alpha' } };
    view.rerender(<FirstScreen search="?view=first&tab=capacity" since={null} pollMs={600000} />);
    expect(await screen.findByText('2 / 4')).toBeTruthy();
    expect(screen.getByTestId('overview-fleet-failed').textContent).toMatch(/Showing the last reading, from/);

    routes.fleet = zero;
    fireEvent.click(screen.getByTestId('overview-fleet-retry'));
    await waitFor(() => expect(screen.queryByTestId('overview-fleet-failed')).toBeNull());
    expect(screen.getByText('0 / 4')).toBeTruthy();
  });
});

it('keeps queue eligibility separate from seat availability and finds secondary blockers', async () => {
  routes.fleet = { ...zero, sources: { ...zero.sources, cadence: ok({ generatedAt: zero.generated,
    readiness: { launchable: 1 }, ready: [
      { id: 'TEST-1', lane: 'test', decision: 'blocked', blocker: 'budget', blockers: ['budget', 'slot'] },
      { id: 'TEST-2', lane: 'test', decision: 'launchable' },
    ] }) } };
  render(<FirstScreen search="?view=first&tab=capacity" since={null} pollMs={600000} />);
  expect(await screen.findByText(/1 launchable/)).toBeTruthy();
  expect(screen.getByTestId('overview-fit').textContent).toContain('Unconfirmed');
  fireEvent.click(screen.getByTestId('overview-nav-queue'));
  fireEvent.change(await screen.findByLabelText('Search queue'), { target: { value: 'slot' } });
  expect(screen.getAllByTestId('queue-entry')).toHaveLength(1);
  expect(screen.getByTestId('queue-entry').textContent).toContain('budget');
  expect(screen.getByTestId('queue-entry').textContent).toContain('slot');
  expect(screen.getByTestId('queue-next').textContent).toContain('unavailable');
});

// COMP-V2-ACCEPTANCE-FIXES-1, A06 F1 and F2.
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const seatBar = (id, left, resetIn, over = {}) => ({ id, name: id, status: 'active',
  fiveH: { left, observedAt: ago(1), resetsAt: ago(-resetIn), ...over }, sevenD: { left: 45, observedAt: ago(1), resetsAt: ago(-3000) } });
function open({ stratum, cadence, tab = 'capacity', bars }) {
  routes.efforts = { ...efforts, asOf: ago(1), seats: { line: '', bars: bars ?? [seatBar('seat1', 60, 90), seatBar('seat2', 0, 30)] } };
  routes.fleet = { generated: ago(0), sources: { stratum, cadence: cadence ?? zero.sources.cadence, sm_status: zero.sources.sm_status } };
  render(<FirstScreen search={'?view=first&tab=' + tab} since={null} pollMs={600000} />);
}
const slots = (n) => ({ count: n, max: 4, jobs: Array.from({ length: n }, (_, i) => ({ session: 's' + i, label: 'l' + i })) });

it('one more job: a value the server kept for 15 s is not out of date, and the answer names the free slots, the seat with room and the next reset', async () => {
  open({ stratum: { ...ok(slots(3), Date.now() - 15_000), stale: true } });
  const room = (await screen.findByTestId('overview-room')).textContent;
  expect(screen.getByTestId('overview-fit').textContent).not.toMatch(/out of date/);
  expect(room).toContain('At most 1 more job can start now, maybe fewer. 1 of 4 slots free. seat1 has room.');
  expect(room).toMatch(/Next reset .+ \(seat2\)/);
  expect(room).toContain('Reserved seats and the day budget are checked when the job starts');
  expect(time('slots')).toMatch(/^read /);
});

it('one more job: a value kept for longer than a minute is out of date, and says nothing about room', async () => {
  open({ stratum: { ...ok(slots(3), Date.now() - 11 * 60_000), stale: true } });
  expect((await screen.findByTestId('overview-fit')).textContent).toContain('Slot reading is out of date');
  expect(screen.queryByTestId('overview-room')).toBeNull();
});

it('the queue shows when Cadence decided, marks a decision older than 10 minutes, and says so when the time is unknown', async () => {
  const at = (decidedAt) => ok({ generatedAt: ago(0), decidedAt, readiness: { launchable: 1 }, ready: [{ id: 'T-1', lane: 'x', decision: 'launchable' }] }, Date.now());
  open({ stratum: ok(slots(1), Date.now()), cadence: at(ago(13)) });
  await screen.findByText(/1 launchable/);
  expect(time('queue')).toMatch(/^last decided /);
  cleanup(); resetSourceReads(); resetFleetPoller(); resetWorkspaceFleet();
  open({ stratum: ok(slots(1), Date.now()), cadence: at(ago(13)), tab: 'queue' });
  expect((await screen.findByTestId('queue-old')).textContent).toMatch(/Last known: Cadence decided at .+ may be out of date/);
  cleanup(); resetSourceReads(); resetFleetPoller(); resetWorkspaceFleet();
  open({ stratum: ok(slots(1), Date.now()), cadence: at(ago(2)), tab: 'queue' });
  await screen.findByText(/Cadence decided at/);
  expect(screen.queryByTestId('queue-old')).toBeNull();
  cleanup(); resetSourceReads(); resetFleetPoller(); resetWorkspaceFleet();
  open({ stratum: ok(slots(1), Date.now()), cadence: at(null), tab: 'queue' });
  await screen.findByText(/Cadence does not say when it decided/);
});

it('COMP-ROOM-FLEET: a person picks the seat that frees up and what the job needs, and reads yes, no or unknown; nothing is sent', async () => {
  open({ stratum: ok(slots(4), Date.now()) });
  fireEvent.change(await screen.findByLabelText('Seat released'), { target: { value: 'seat1' } });
  const answer = () => screen.getByTestId('another-job-answer');
  const before = routes.calls.length;
  expect(answer().textContent).toContain('Yes, the allowance would be enough. After the job seat1 would have 30% of its 5 hours and 35% of its 7 days left.');
  expect(answer().textContent).toContain('0 of 4 slots free now. A reset gives allowance back, it adds no slot.');
  fireEvent.change(screen.getByLabelText(/5 hour share needed/), { target: { value: '70' } });
  expect(answer().textContent).toContain('No. 5 hour allowance is short by 10 points (60% left).');
  fireEvent.change(screen.getByLabelText('Seat released'), { target: { value: 'seat2' } });
  expect(answer().dataset.answer).toBe('no');
  expect(routes.calls.length).toBe(before);
  cleanup(); resetSourceReads(); resetFleetPoller(); resetWorkspaceFleet();
  routes.efforts = { ...efforts, asOf: ago(1), seats: { line: '', bars: [seatBar('seat1', 60, 90, { observedAt: ago(40) })] } };
  render(<FirstScreen search="?view=first&tab=capacity" since={null} pollMs={600000} />);
  fireEvent.change(await screen.findByLabelText('Seat released'), { target: { value: 'seat1' } });
  expect(answer().textContent).toContain('Unknown. 5 hour allowance: stale.');
});

it('states which slots are full and keeps quota, including other providers, separate', async () => {
  const bars = [{ ...seatBar('seat1', 60, 90), vendor: 'claude' }, { ...seatBar('seat2', 85, 30), vendor: 'codex' }];
  open({ stratum: ok({ ...slots(4), scope: 'detached-claude' }, Date.now()), bars });
  const text = (await screen.findByTestId('overview-fit')).textContent;
  expect(text).toContain('Detached Claude jobs · All 4 slots are in use');
  const room = screen.getByTestId('overview-room').textContent;
  expect(room).toContain('seat1 has quota left');
  expect(room).not.toMatch(/seat2|All 4|more jobs can start/);
  expect(page().textContent).toContain('Codex');
  fireEvent.change(screen.getByLabelText('Seat released'), { target: { value: 'seat2' } });
  const estimate = screen.getByTestId('another-job-answer').textContent;
  expect(estimate).toMatch(/^Enough quota for this estimate. Free slots unknown now: the slot reading covers detached Claude jobs only/);
  expect(screen.getByRole('option', { name: 'seat2 · Codex' })).toBeDefined();
  expect(screen.getAllByTestId('seat-5h')[0].dataset.period).toBe('5h');
  expect(screen.getAllByTestId('seat-7d')[0].dataset.period).toBe('7d');
});

it('names the pool once and presents one free slot as a limit, not permission to launch', async () => {
  open({ stratum: ok({ ...slots(3), scope: 'detached-claude' }, Date.now()), bars: [
    { ...seatBar('seat1', 60, 90), vendor: 'claude' },
  ] });
  const fit = (await screen.findByTestId('overview-fit')).textContent;
  expect(fit).toMatch(/^Detached Claude jobs · Unconfirmed/);
  const room = screen.getByTestId('overview-room').textContent;
  expect(room).toMatch(/^At most 1 more job can start now, maybe fewer\. 1 of 4 slots free\. seat1 has quota left\./);
});
