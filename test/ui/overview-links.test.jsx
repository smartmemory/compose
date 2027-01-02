/**
 * overview-links.test.jsx — COMP-OVERVIEW-1 fix r1 (plan 1, "Work and dependencies"): the area rail scopes Work in focus,
 * All work groups by area, a cross-area prerequisite is followed both ways with its citation, a held step drills to its
 * evidence and Back keeps the selection, filter and focus, the phone list carries the same path, and unlinked work and
 * cycles are labelled. wsFetch is mocked: no network, no live store.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

const routes = { efforts: null, fleet: null, calls: [] };
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => {
    routes.calls.push({ url, opts });
    let r = null;
    if (url.startsWith('/api/efforts')) r = routes.efforts;
    else if (url.startsWith('/api/fleet')) r = typeof routes.fleet === 'function' ? routes.fleet() : routes.fleet;
    if (r == null) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));

import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';


const piece = (id, name, state, extra = {}) => ({ id, name, state, line: { text: name + ' line', cites: [] }, story: null, today: { unit: id }, ...extra });
const base = () => ({
  asOf: '2026-12-15T05:00:00Z', since: null, sources: { ledger: { ok: true } }, opening: { text: '', cites: [] },
  waiting: [], done: [], doneNote: '', parked: [], seats: { line: '', bars: [] },
  areas: [
    { id: '2', name: 'Bug fixes', efforts: 2, cite: 'map:2' },
    { id: '5', name: 'Compose', efforts: 1, cite: 'map:5' },
    { id: '9', name: 'Pricing', efforts: 0, cite: 'map:9' },
  ],
  links: [],
  efforts: [
    { id: 'W-1', kind: 'wave', area: '5', name: 'Wave one', state: 'held', line: { text: '', cites: [] }, beats: [], updatedAt: '2026-12-15T04:00:00Z',
      pieces: [piece('W-1#s1', 'Schema step', 'done'), piece('W-1#s2', 'Held landing', 'held', { waits: [{ text: 'owner quota', source: 'stamp blocked_on', cite: 'stamp:W-1#s2' }] })] },
    { id: 'feature:F-A', kind: 'feature', feature: 'F-A', area: '2', name: 'Feature A', state: 'moving', line: { text: '', cites: [] }, beats: [], updatedAt: '2026-12-15T03:00:00Z',
      pieces: [piece('F-A-1', 'Feature A build', 'moving')] },
    { id: 'unit:U-9', kind: 'unit', area: '2', name: 'Lone unit', state: 'next', line: { text: '', cites: [] }, beats: [], updatedAt: '2026-12-15T02:00:00Z',
      pieces: [piece('U-9', 'Lone step', 'next')] },
  ],
  edges: [
    { from: 'feature:F-A', to: 'W-1', kind: 'depends_on', label: 'needed before', cite: 'feature:W-1',
      evidence: [{ label: 'roadmap depends_on', cite: 'feature:W-1' }], fromArea: '2', toArea: '5' },
    { from: 'W-1#s1', to: 'W-1#s2', kind: 'after', label: 'comes before', cite: 'wave:W-1#s2', evidence: [{ label: 'wave step after', cite: 'wave:W-1#s2' }] },
  ],
});
const fleet = { generated: '2026-12-15T05:00:00Z', sources: {} };
const open = (search) => render(<FirstScreen search={search} since={null} pollMs={600000} />);
const visible = (drawer) => [...drawer.querySelectorAll('.drawer>div:not([hidden])')].at(-1);

beforeEach(() => {
  cleanup(); resetSourceReads(); resetFleetPoller(); localStorage.clear();
  routes.efforts = base(); routes.fleet = fleet; routes.calls = [];
  window.history.replaceState(null, '', '/?view=first');
});

describe('COMP-OVERVIEW-1 work areas and links', () => {
  it('the Work in focus selector lists the work-map areas and picking one scopes Work in focus, with the order explained', async () => {
    open('?view=first');
    const picker = await screen.findByLabelText('Work area');
    expect(picker.closest('aside')).toBeNull();
    expect(within(picker).getByRole('option', { name: 'Pricing (0)' }).value).toBe('9');
    expect(screen.getByTestId('overview-focus-order').textContent).toMatch(/needs you, held, in progress, ready, waiting, done/);
    fireEvent.change(picker, { target: { value: '5' } });
    await waitFor(() => expect(screen.getByTestId('overview-focus-order').textContent).toMatch(/in Compose/));
    const focus = screen.getByTestId('overview-focus-order').closest('section');
    expect(within(focus).getByText('Wave one')).toBeTruthy();
    expect(within(focus).queryByText('Feature A')).toBeNull();
    expect(picker.value).toBe('5');
  });

  it('an unreadable work map is said, never shown as an empty area list', async () => {
    routes.efforts = { ...base(), areas: null };
    open('?view=first&tab=work');
    expect(await screen.findByTestId('overview-areas-unavailable')).toBeTruthy();
    expect(screen.getByTestId('overview-group-none').textContent).toMatch(/Work map unavailable/);
  });

  it('All work groups by area, keeps an empty area, and shows held and waiting step counts apart', async () => {
    open('?view=first&tab=work');
    const g2 = await screen.findByTestId('overview-group-2');
    expect(within(g2).getByText('Feature A')).toBeTruthy();
    expect(within(g2).getByText('Lone unit')).toBeTruthy();
    expect(within(screen.getByTestId('overview-group-9')).getByText('No active work in this area.')).toBeTruthy();
    const wave = within(screen.getByTestId('overview-group-5')).getByTestId('overview-step-counts');
    expect(wave.textContent).toBe('2 steps · 1 held');
  });

  it('with a state picked, areas without such work are left out, and come back with all states', async () => {
    open('?view=first&tab=work');
    const status = await screen.findByLabelText('Effort status');
    fireEvent.change(status, { target: { value: 'held' } });
    await waitFor(() => expect(screen.queryByTestId('overview-group-9')).toBeNull());
    expect(screen.queryByTestId('overview-group-2')).toBeNull();
    expect(within(screen.getByTestId('overview-group-5')).getByText('Wave one')).toBeTruthy();
    expect(screen.queryByText('No active work in this area.')).toBeNull();
    fireEvent.change(screen.getByLabelText('Effort status'), { target: { value: 'all' } });
    await waitFor(() => expect(screen.getByTestId('overview-group-9')).toBeTruthy());
  });

  it('follows a cross-area prerequisite and its downstream work with the citation, then Back', async () => {
    open('?view=first&tab=work');
    fireEvent.click((await screen.findAllByTitle(/^Wave one/))[0]);
    const drawer = await screen.findByTestId('overview-drawer');
    const pre = within(drawer).getByTestId('overview-link-feature:F-A');
    expect(pre.textContent).toMatch(/Feature A/);
    expect(pre.textContent).toMatch(/in Bug fixes/);
    expect(pre.closest('.linkRow').textContent).toMatch(/roadmap depends_on · feature:W-1/);
    expect(pre.querySelector('[data-testid="source-cite"]')).toBeNull(); // fix r2: no control nested in the follow button
    fireEvent.click(pre);
    await waitFor(() => expect(within(visible(drawer)).getByRole('heading', { level: 2, name: 'Feature A' })).toBeTruthy());
    expect(within(visible(drawer)).getByText('Unlocks')).toBeTruthy();
    expect(within(visible(drawer)).getByTestId('overview-link-W-1').textContent).toMatch(/in Compose/);
    fireEvent.click(within(drawer).getByText('Back'));
    await waitFor(() => expect(within(visible(drawer)).getByText('Needed first')).toBeTruthy());
  });

  it('drills from a held step to its evidence and Back keeps the area, the filter and focus', async () => {
    open('?view=first&tab=work');
    fireEvent.change(await screen.findByLabelText('Work area'), { target: { value: '5' } });
    fireEvent.click((await screen.findAllByTitle(/^Wave one/))[0]);
    const drawer = await screen.findByTestId('overview-drawer');
    fireEvent.change(within(drawer).getByLabelText('Step status'), { target: { value: 'held' } });
    const step = within(drawer).getByText('Held landing').closest('button');
    step.focus();
    fireEvent.click(step);
    await within(drawer).findByText('Wave order');
    expect(visible(drawer).textContent).toMatch(/wave step after · wave:W-1#s2/);
    expect(within(drawer).getByTestId('overview-step-waits').textContent).toMatch(/owner quota.*not a recorded link/);
    fireEvent.click(within(drawer).getByText('Back'));
    await waitFor(() => expect(document.activeElement).toBe(step));
    expect(within(drawer).getByLabelText('Step status').value).toBe('held');
    expect(screen.getByLabelText('Work area').value).toBe('5');
  });

  it('the planner gives the same path as a list (phone), with the links to other efforts', async () => {
    open('?view=first&tab=plan');
    const section = (await screen.findByText('Recorded dependencies')).closest('section');
    fireEvent.change(within(section).getByLabelText('Select effort for dependency path'), { target: { value: 'W-1' } });
    fireEvent.click(within(section).getByText('List'));
    await waitFor(() => expect(within(section).getByText('After Schema step')).toBeTruthy());
    expect(within(section).getByTestId('overview-link-feature:F-A')).toBeTruthy();
  });

  it('labels unlinked work and a cycle without ordering it', async () => {
    const cyc = base();
    cyc.edges.push({ from: 'W-1', to: 'feature:F-A', kind: 'depends_on', label: 'needed before', cite: 'feature:F-A', evidence: [{ label: 'roadmap depends_on', cite: 'feature:F-A' }] });
    routes.efforts = cyc;
    open('?view=first&tab=work');
    fireEvent.click((await screen.findAllByTitle(/^Lone unit/))[0]);
    const drawer = await screen.findByTestId('overview-drawer');
    expect(within(drawer).getByTestId('overview-unlinked')).toBeTruthy();
    fireEvent.click(within(drawer).getByLabelText('Close'));
    fireEvent.click((await screen.findAllByTitle(/^Wave one/))[0]);
    expect(await within(await screen.findByTestId('overview-drawer')).findByTestId('overview-cycle')).toBeTruthy();
  });
});
