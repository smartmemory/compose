/** launch-escape.test.jsx (A07-X7): Escape on an open launch or stop question goes back one step, starts nothing and does not leave the page. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const posts = [];
let answer;
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => {
    if (opts?.method === 'POST') { posts.push(url); await answer?.(url); }
    const body = String(url).endsWith('/preview')
      ? { summary: { workspace: 'w', unit: 'U-1', feature: 'app:RD-1', revision: 'r', digest: 'd', request: 'q', expires: Date.now() + 60_000 },
        words: { command: 'detach_job.py run', unit: 'U-1', workKind: 'fix-round', model: 'sonnet', effort: 'low', session: 'print', cwd: '/r', report: '/r/x' } }
      : {};
    return { ok: true, status: 200, json: async () => body };
  },
  setWorkspaceId() {}, getWorkspaceId: () => 'w', setAuthMode() {}, getAuthMode: () => 'local',
}));
const ENTRY = { id: 'U-1', lane: 'print', model: 'sonnet', workKind: 'fix-round', launchable: true, roadmapId: 'RD-1', features: [] };
vi.mock('../../src/components/roadmap/reader/useExecution.js', () => ({
  useExecution: () => ({ reading: { entries: [ENTRY], complete: true, receipts: [], settled: [] }, busy: [], free: 1, slots: { free: 1, max: 4 }, refresh() {} }),
}));
import { LaunchControl } from '../../src/components/roadmap/reader/LaunchControl.jsx';
import { StopStart } from '../../src/components/StartedJobs.jsx';
import LaunchUnitsPanel from '../../src/components/cockpit/LaunchUnitsPanel.jsx';

// The page's own Escape, as in App.jsx: on the window, and only for a key nobody took.
const left = vi.fn();
const page = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) left(); };
beforeEach(() => { posts.length = 0; answer = null; left.mockReset(); window.addEventListener('keydown', page); });
afterEach(() => { window.removeEventListener('keydown', page); cleanup(); });
const escape = () => act(async () => { fireEvent.keyDown(document.body, { key: 'Escape' }); });

const row = { id: 'app:RD-1', code: 'RD-1', project: 'app', product: 'app', status: 'PLANNED', commitment: 'active', depends_on: [] };
const control = () => render(<LaunchControl row={row} go={() => {}} index={{ byId: new Map([[row.id, row]]) }} observations={{ rows: [], refresh() {} }}
  data={{ workspace: 'w', revision: 'r', features: [row], references: [], writableProjects: ['app'] }} handoffs={{ records: [], refresh() {} }} />);

it('the preview in Control closes, the page stays, and the next Escape is the page\'s again', async () => {
  control();
  fireEvent.click(await screen.findByRole('button', { name: 'Preview launch' }));
  await screen.findByRole('button', { name: 'Approve and launch' });
  await act(async () => {});
  await escape();
  expect(screen.queryByRole('button', { name: 'Approve and launch' })).toBeNull();
  expect(left).not.toHaveBeenCalled();
  expect(posts.filter((u) => u.endsWith('/start'))).toEqual([]);
  await escape();
  expect(left).toHaveBeenCalledTimes(1);
});

it('a start that is on its way keeps its place', async () => {
  control();
  fireEvent.click(await screen.findByRole('button', { name: 'Preview launch' }));
  const go = await screen.findByRole('button', { name: 'Approve and launch' });
  await act(async () => {});
  let free;
  answer = () => new Promise((done) => { free = done; });
  await act(async () => { fireEvent.click(go); });
  await escape();
  expect(left).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Approve and launch' })).toBeTruthy();
  await act(async () => { free(); });
});

it('the stop question and the filed-work plan go back one step too', async () => {
  render(<StopStart request="r" unit="U-1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Stop U-1…' }));
  await escape();
  expect(screen.queryByRole('group', { name: 'Stop U-1' })).toBeNull();
  cleanup();
  const api = { fetchLaunchables: async () => ({ entries: [{ ...ENTRY, id: 'U-2', kind: 'unit', roadmapId: null }], sources: {} }), fetchPlan: async () => ({ planHash: 'f', words: { unit: 'U-2' } }), launchPlanned: async () => { posts.push('launch'); return {}; } };
  render(<LaunchUnitsPanel api={api} />);
  fireEvent.click(await screen.findByTestId('launch-choose-U-2'));
  await screen.findByTestId('launch-confirm');
  await act(async () => {});
  await escape();
  expect(screen.queryByTestId('launch-confirm')).toBeNull();
  expect(left).not.toHaveBeenCalled();
  expect(posts).toEqual([]);
});
