/**
 * fleet-session-jobs.test.jsx — a selected session's jobs card counts that session's jobs. Fake data client: no network, no files.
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
const job = (session, id, state) => ({ id, session, label: id, workKind: null, pid: 1, startedAt: empty.generatedAt, logPath: null, state, ageMs: 60_000, logAgeMs: null, outcome: null });
const JOBS = [job('lane-a', 'build', 'alive'), job('lane-a', 'old', 'done'), job('lane-b', 'build', 'stalled'), job('lane-b', 'gone', 'dead-open'), job('twin', 'one', 'alive')];
const tab = (key, name) => ({ key, name, seat: null, model: null, busy: false, ctxTokens: null, idleS: null, armed: null, openJobs: null, error: null });
const TABS = [tab('s-a', 'lane-a'), tab('s-b', 'lane-b'), tab('s-c', 'quiet'), tab('s-1', 'twin'), tab('s-2', 'twin')];
const sessions = async () => ({ ...empty, counts: { busy: 0, idle: TABS.length, unknown: 0 }, sessions: TABS });
const client = (getSessions) => ({
  getBelt: async () => ({ ...empty, units: [], lanes: [], readiness: null }), getAttention: async () => ({ ...empty, alerts: [], overdue: [], asks: [] }),
  getSessions,
  getGates: async () => ({ ...empty, gates: [], engines: [], queue: { mode: null, waiting: [] }, lastLaunch: { label: null, ageS: null } }),
  getVitals: async () => ({ ...empty, disk: null, spend: null, today: null, ledger: [] }),
  getSeats: async () => ({ ...empty, source: 'usage_watch', recommendation: null, unassignedJobs: [], occupancy: { registry: 'read' }, seats: [] }),
  getJobs: async () => ({ ...empty, capped: false, counts: { alive: 2, stalled: 1, 'dead-open': 1, unknown: 0, done: 1 }, jobs: JOBS }),
});
const show = async (session, getSessions = sessions) => {
  const nav = { openRoom: vi.fn(), openUnit: vi.fn(), canNavigate: () => true };
  render(<NavigationContext.Provider value={nav}><CadenceFleet client={client(getSessions)} fleet={{ data: null }} focus={session ? { kind: 'session', name: session } : null} /></NavigationContext.Provider>);
  return screen.findByTestId('fleet-jobs');
};
const listed = () => [...document.querySelectorAll('[data-job]')].map((row) => row.dataset.job);
const counts = (card) => card.querySelector('[data-job-counts]')?.textContent ?? null;
const total = (card) => card.querySelector('header .cb-num').textContent;
const tally = (card, n) => expect([total(card), counts(card)]).toEqual(n);
const ALL = ['4', '1 dead-open · 1 stalled · 2 alive · 0 unknown · 1 done'];
const showAll = (card) => { const more = within(card).queryByText(/^show all/); if (more) fireEvent.click(more); };
beforeEach(() => cleanup());

describe.skipIf(!cadenceLinked)('Fleet jobs under a session', () => {
  it('counts and lists only that session, not the same job id of another; clear brings every number back', async () => {
    const card = await show('lane-a');
    await within(card).findByText(/showing 2 jobs of session lane-a/);
    await waitFor(() => tally(card, ['1', '0 dead-open · 0 stalled · 1 alive · 0 unknown · 1 done']));
    showAll(card);
    expect(listed().sort()).toEqual(['build', 'old']);
    fireEvent.click(within(card).getByText('clear'));
    await waitFor(() => tally(card, ALL));
  });

  it('a session without jobs counts zero and lists none; clear brings every job back', async () => {
    const card = await show('quiet');
    await within(card).findByText(/showing 0 jobs of session quiet/);
    await waitFor(() => tally(card, ['0', '0 dead-open · 0 stalled · 0 alive · 0 unknown · 0 done']));
    expect(listed()).toEqual([]);
    fireEvent.click(within(card).getByText('clear'));
    await waitFor(() => tally(card, ALL));
    showAll(card);
    expect(listed()).toHaveLength(5);
  });

  it('two sessions of one name: combined totals identify the group, jobs stay, and clear restores the fleet', async () => {
    const card = await show('twin');
    await within(card).findByText('2 sessions are named twin. Jobs record only the name, so these totals combine both sessions.');
    expect(card.querySelector('header').textContent).toContain('Combined for twin');
    tally(card, ['1', '0 dead-open · 0 stalled · 1 alive · 0 unknown · 0 done']);
    expect(card.textContent).toContain('showing 1 job recorded under the name twin');
    showAll(card);
    expect(listed()).toEqual(['one']);
    fireEvent.click(within(card).getByText('clear'));
    await waitFor(() => tally(card, ALL));
  });

  it('no number while the session list is still being read', async () => {
    const card = await show('lane-a', () => new Promise(() => {}));
    await within(card).findByText(/showing 2 jobs/);
    expect(total(card)).toBe('…');
    expect(counts(card)).toBeNull();
  });

  it('a session list that cannot be read: the name\'s numbers, and it says a shared name cannot be ruled out', async () => {
    const card = await show('lane-a', async () => { throw new Error('no sessions'); });
    await within(card).findByText('The session list could not be read, so another session with this name cannot be ruled out.');
    tally(card, ['1', '0 dead-open · 0 stalled · 1 alive · 0 unknown · 1 done']);
  });

  it('a state chosen before does not hide the rows of a shared name', async () => {
    const card = await show(null);
    await waitFor(() => tally(card, ALL));
    fireEvent.click(within(card).getByRole('button', { name: '1 done' }));
    expect(listed()).toEqual(['old']);
    fireEvent.click(document.querySelector('li[data-session="twin"] button'));
    await within(card).findByText(/2 sessions are named twin/);
    showAll(card);
    expect(listed()).toEqual(['one']);
    fireEvent.click(within(card).getByRole('button', { name: '0 done' }));
    expect(listed()).toEqual([]);
    fireEvent.click(within(card).getByRole('button', { name: '1 alive' }));
    expect(listed()).toEqual(['one']);
  });
});
