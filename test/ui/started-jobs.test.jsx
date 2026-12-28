/** A08-G1: a job started through "Start a filed unit" is stopped from Fleet, the filed-work list and its own receipt. wsFetch is mocked. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

let jobs; let answer; const posts = [];
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => {
    if (url === '/api/launch/stop') { posts.push(JSON.parse(opts.body)); const a = answer(); return { ok: a.status === 200, status: a.status, json: async () => a.body }; }
    const body = url === '/api/launch/jobs' ? { jobs } : {};
    return { ok: true, status: 200, json: async () => body };
  },
  setWorkspaceId() {}, getWorkspaceId: () => 'w', setAuthMode() {}, getAuthMode: () => 'local',
}));
import FleetView from '../../src/components/cockpit/FleetView.jsx';
import LaunchUnitsPanel from '../../src/components/cockpit/LaunchUnitsPanel.jsx';
import { Receipt } from '../../src/components/roadmap/reader/LaunchControl.jsx';

const job = (unit, over = {}) => ({ request: `r-${unit}`, unit, at: new Date().toISOString(), job: `${unit}-sonnet`, session: 'lane', state: 'running', ...over });
const fleet = { data: { sources: {} }, error: null, loading: false };
const api = { fetchLaunchables: async () => ({ entries: [], sources: {}, readOnly: false }), fetchPlan: async () => ({}), launchPlanned: async () => ({}) };

beforeEach(() => {
  posts.length = 0; jobs = [job('UNIT-1'), job('UNIT-2')];
  answer = () => { jobs = [job('UNIT-1', { state: 'gone', end: 'stopped' }), job('UNIT-2')]; return { status: 200, body: { unit: 'UNIT-1', state: 'stopped', message: 'UNIT-1 was stopped.' } }; };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it('a stopped step of a wave keeps on its row what is left to do', async () => {
  jobs = [job('UNIT-9', { state: 'gone', end: 'stopped', left: 'Its step stays taken. Run this.' })];
  render(<FleetView fleet={fleet} />);
  const li = (await screen.findByText('UNIT-9')).closest('li');
  await act(async () => {});
  expect(li.textContent).toContain('stopped by a person');
  expect(li.textContent).toContain('Its step stays taken. Run this.');
});
const row = async (unit) => { const el = (await screen.findByText(unit)).closest('li'); await act(async () => {}); return el; };

for (const [name, view] of [['Fleet', <FleetView fleet={fleet} />], ['the filed-work list', <LaunchUnitsPanel api={api} />]]) {
  it(`${name}: Stop asks first and names the unit, stops that start only, then shows it as stopped by a person`, async () => {
    render(view);
    fireEvent.click(within(await row('UNIT-1')).getByRole('button', { name: 'Stop UNIT-1…' }));
    expect(posts).toEqual([]);
    const ask = screen.getByRole('group', { name: 'Stop UNIT-1' });
    expect(ask.textContent).toContain('Stop the job of UNIT-1?');
    await act(async () => { fireEvent.click(within(ask).getByRole('button', { name: 'Stop UNIT-1' })); });
    expect(posts).toEqual([{ request: 'r-UNIT-1' }]);
    await waitFor(() => expect(document.querySelector('[data-unit="UNIT-1"]').textContent).toContain('stopped by a person'));
    expect(document.querySelector('[data-unit="UNIT-2"]').textContent).toContain('running');
  });
}

it('Let it run stops nothing; a refusal is said in its words and Stop can be pressed again', async () => {
  answer = () => ({ status: 409, body: { error: 'UNIT-1 still runs. Try again in a moment.' } });
  render(<FleetView fleet={fleet} />);
  const r = within(await row('UNIT-1'));
  fireEvent.click(r.getByRole('button', { name: 'Stop UNIT-1…' }));
  fireEvent.click(r.getByRole('button', { name: 'Let it run' }));
  expect(posts).toEqual([]);
  fireEvent.click(r.getByRole('button', { name: 'Stop UNIT-1…' }));
  await act(async () => { fireEvent.click(r.getByRole('button', { name: 'Stop UNIT-1' })); });
  expect(r.getByRole('alert').textContent).toBe('UNIT-1 still runs. Try again in a moment.');
  expect(r.getByRole('button', { name: 'Stop UNIT-1…' })).toBeTruthy();
});

it('a job that ended, or that nobody can see, has no Stop button and says so', async () => {
  jobs = [job('UNIT-1', { state: 'gone', end: 'ended' }), job('UNIT-2', { state: 'unproven' })];
  render(<FleetView fleet={fleet} />);
  expect((await row('UNIT-1')).textContent).toContain('ended');
  expect((await row('UNIT-2')).textContent).toContain('not known whether it runs');
  expect(screen.queryByRole('button', { name: /^Stop/ })).toBeNull();
});

it('Fleet no longer says that nothing can be done there', async () => {
  render(<FleetView fleet={fleet} />);
  await row('UNIT-1');
  expect(document.body.textContent).not.toContain('Read-only');
  expect(document.body.textContent).toContain('A job started from Compose can be stopped here.');
});

it("a start's own receipt has the Stop button while its job runs, and only then", async () => {
  const receipt = { request: 'r-UNIT-1', unit: 'UNIT-1', state: 'accepted', job: 'j', at: new Date().toISOString() };
  const onStopped = vi.fn();
  const { rerender } = render(<Receipt receipt={receipt} running="The job runs now." onStopped={onStopped} />);
  fireEvent.click(screen.getByRole('button', { name: 'Stop UNIT-1…' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop UNIT-1' })); });
  expect(onStopped).toHaveBeenCalledTimes(1);
  expect(screen.getByText('UNIT-1 was stopped.')).toBeTruthy();
  rerender(<Receipt receipt={receipt} over="The job was stopped." />);
  expect(screen.queryByRole('button', { name: /^Stop/ })).toBeNull();
});
