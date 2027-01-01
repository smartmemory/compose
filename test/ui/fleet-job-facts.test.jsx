/**
 * COMP-ROOM-FLEET (A08-G4): an open job says when it started, its unit, folder and branch, once per job, in the Fleet built from
 * Cadence's parts and in Compose's own cards. wsFetch is mocked: no network.
 */
import React from 'react';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';

const calls = [];
let reply = { status: 'accepted', path: '/x' };
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => { calls.push({ url, body: opts?.body && JSON.parse(opts.body) }); return { ok: true, status: 200, json: async () => (url === '/api/fleet/open-path' ? reply : {}) }; },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));
import { NavigationContext } from '../../src/lib/navigation.jsx';
import { CadenceFleet } from '../../src/components/cockpit/FleetView.jsx';
import FleetPanels from '../../src/components/cockpit/FleetPanels.jsx';
import { withJobFacts } from '../../server/fleet-job-facts.js';
import { resolveCadenceUiDir } from '../../lib/cadence-ui-link.js';

const cadenceLinked = typeof __CADENCE_UI__ !== 'undefined' && __CADENCE_UI__;
const at = new Date(new Date().setHours(12, 5, 0, 0)).toISOString();
const known = { session: 'lane-a', id: 'job-a', kind: 'detached', vendor: 'claude', age: 60, pid: 1, alive: true, startedAt: at, unit: 'UNIT-1', places: [{ folder: 'fix-a/compose', branch: 'agent/fix-a' }] };
const bare = { session: 'lane-b', id: 'job-b', kind: 'bash', age: 60, pid: 2, alive: true };
const fleet = (jobs) => ({ data: { sources: { sm_status: { ts: Date.now(), value: { jobs: { value: jobs, error: null } } } } } });
const row = (id, over = {}) => ({ id, session: 'lane-' + id.slice(-1), label: id, workKind: null, pid: 1, startedAt: at, logPath: null, state: 'alive', ageMs: 60_000, logAgeMs: null, outcome: null, ...over });
const empty = { generatedAt: at, errors: [] };
const client = (jobs) => ({
  getBelt: async () => ({ ...empty, units: [], lanes: [], readiness: null }), getAttention: async () => ({ ...empty, alerts: [], overdue: [], asks: [] }),
  getSessions: async () => ({ ...empty, counts: { busy: 0, idle: 0, unknown: 0 }, sessions: [] }),
  getGates: async () => ({ ...empty, gates: [], engines: [], queue: { mode: null, waiting: [] }, lastLaunch: { label: null, ageS: null } }),
  getVitals: async () => ({ ...empty, disk: null, spend: null, today: null, ledger: [] }), getSeats: async () => ({ ...empty, seats: [], unassignedJobs: [] }),
  getJobs: async () => ({ ...empty, capped: false, counts: { alive: jobs.length, stalled: 0, 'dead-open': 0, unknown: 0, done: 0 }, jobs }),
});
const nav = () => ({ openRoom: vi.fn(), openUnit: vi.fn(), canNavigate: () => true });
const ui = (n, el) => <NavigationContext.Provider value={n}>{el}</NavigationContext.Provider>;
beforeEach(() => { cleanup(); calls.length = 0; reply = { status: 'accepted', path: '/x' }; });

describe.skipIf(!cadenceLinked)('Fleet with Cadence', () => {
  it('each job is one row with start, unit, folder and branch; links open the unit and the folder; unrecorded reads unknown', async () => {
    const n = nav();
    render(ui(n, <CadenceFleet client={client([row('job-a'), row('job-b')])} fleet={fleet([known, bare])} />));
    fireEvent.click(await screen.findByText('show all (2 more)'));
    expect(document.querySelectorAll('[data-job]')).toHaveLength(2);
    const a = document.querySelector('[data-job="job-a"]');
    expect(within(a).getByTestId('job-facts').textContent).toBe('Started 12:05Unit UNIT-1Folder fix-a/compose · Branch agent/fix-a');
    fireEvent.click(within(a).getByText('UNIT-1'));
    expect(n.openUnit).toHaveBeenCalledWith('UNIT-1');
    fireEvent.click(within(a).getByText('fix-a/compose'));
    await waitFor(() => expect(calls.at(-1)).toEqual({ url: '/api/fleet/open-path', body: { job: 'job-a', session: 'lane-a', folder: 'fix-a/compose' } }));
    reply = { status: 'rejected', reason: 'no such file or folder' };
    fireEvent.click(within(a).getByText('fix-a/compose'));
    await within(a).findByText(/not opened: no such file or folder/);
    expect(within(document.querySelector('[data-job="job-b"]')).getByTestId('job-facts').textContent).toBe('Started 12:05Unit unknownFolder unknown · Branch unknown');
  });

  it.each([
    ['conflicting attempt', { scope: { attempt: 'first' } }, { mark: 'second' }],
    ['no launch identity', { startedAt: null }, {}],
    ['conflicting process', { pid: 42 }, { pid: 901 }],
  ])('does not borrow facts after restart with %s', async (_label, fact, job) => {
    render(ui(nav(), <CadenceFleet client={client([row('job-a', job)])} fleet={fleet([{ ...known, ...fact }])} />));
    fireEvent.click(await screen.findByText('show all (1 more)'));
    expect(screen.getByTestId('job-facts').textContent).toContain('Unit unknown');
    expect(screen.getByTestId('job-facts').textContent).not.toContain('fix-a/compose');
  });

  // The two readers behind the row, over records shaped as the writers leave them. detach_job.py writes the launch record
  // (`started_ts`) and then adds the registry row with jobs.py (`ts`, a later clock reading), both with the launch's `mark`.
  // Compose takes the start from the record, Cadence from the row.
  const STARTED = 1798794172.955544;
  async function realReading({ recordMark = 'job-a:1f2e', rowMark = 'job-a:1f2e', rowPid = 4242 } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-launch-'));
    try {
      writeFileSync(join(dir, 'job-a.json'), JSON.stringify({ schema: 4, state: 'running', pid: 4242, session: 'lane-a', label: 'job-a',
        mark: recordMark, started_ts: STARTED, unit: 'UNIT-1', cwd: join(dir, 'Shop'), worktree: join(dir, 'fix-a', 'compose'), branch: 'agent/fix-a' }));
      const [facts] = await withJobFacts([{ session: 'lane-a', id: 'job-a', kind: 'detached', vendor: 'claude', age: 60, pid: 4242, alive: true }],
        { detachedDir: dir, jobsDir: dir, worktreesDir: dir });
      const add = { op: 'add', session: 'lane-a', id: 'job-a', label: 'job-a', kind: 'detached', ts: STARTED + 1.435, pid: rowPid, pid_start: STARTED, mark: rowMark };
      // Cadence's server module runs in Node, outside the page's module graph.
      const read = `import { foldJobs } from ${JSON.stringify(pathToFileURL(join(resolveCadenceUiDir(), 'server', 'sources.mjs')).href)};
        const { jobs } = foldJobs([{ session: 'lane-a', text: process.argv[1] }], new Map([[${rowPid}, ${STARTED}]]), {}, ${(STARTED + 60) * 1000});
        console.log(JSON.stringify(jobs[0]));`;
      const job = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', read, JSON.stringify(add)], { encoding: 'utf8' }));
      return { facts, job };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const shownFacts = async (reading) => {
    const { facts, job } = await realReading(reading);
    expect(job.startedAt).not.toBe(facts.startedAt);
    render(ui(nav(), <CadenceFleet client={client([job])} fleet={fleet([facts])} />));
    fireEvent.click(await screen.findByText('show all (1 more)'));
    return screen.getByTestId('job-facts').textContent;
  };

  it('one launch id on both sides keeps its unit, folder and branch, though the two records read the clock apart', async () => {
    const text = await shownFacts();
    expect(text).toContain('Unit UNIT-1');
    expect(text).toContain('fix-a/compose · Branch agent/fix-a');
  });

  it.each([
    ['another launch id under a reused job id', { rowMark: 'job-a:9c9c' }],
    ['another process under the same launch id', { rowPid: 5151 }],
  ])('lends no facts: %s', async (_label, reading) => {
    const text = await shownFacts(reading);
    expect(text).toContain('Unit unknown');
    expect(text).not.toContain('fix-a/compose');
  });

  it('a session shows its own jobs only and can be cleared; a job id of another session lends no facts', async () => {
    render(ui(nav(), <CadenceFleet client={client([row('job-a', { session: 'lane-z' }), row('job-b')])} fleet={fleet([known])} focus={{ kind: 'session', name: 'lane-z' }} />));
    fireEvent.click(await screen.findByText('show all (1 more)'));
    expect(screen.getByTestId('job-facts').textContent).toContain('Unit unknown');
    const card = screen.getByTestId('fleet-jobs');
    expect(card.textContent).toContain('showing 1 job of session lane-z');
    fireEvent.click(within(card).getByText('clear'));
    await waitFor(() => expect(document.querySelectorAll('[data-job]')).toHaveLength(2));
  });

  it('without a fleet reading it says so instead of unknown', async () => {
    render(ui(nav(), <CadenceFleet client={client([row('job-a', { state: 'stalled' })])} fleet={{ data: null }} />));
    expect((await screen.findByText('Unit, folder and branch not read yet')).closest('[data-job="job-a"]')).toBeTruthy();
  });
});

describe('Compose\'s own Fleet cards', () => {
  it('show the same facts; the phone shows them without links', () => {
    const { unmount } = render(ui(nav(), <FleetPanels data={fleet([known, bare]).data} />));
    const rows = screen.getAllByTestId('fleet-job-row').map((r) => r.textContent);
    expect(rows.find((t) => t.includes('job-a'))).toContain('Started 12:05Unit UNIT-1Folder fix-a/compose · Branch agent/fix-a');
    expect(rows.find((t) => t.includes('job-b'))).toContain('Started unknownUnit unknownFolder unknown · Branch unknown');
    expect(screen.getAllByTestId('job-facts').flatMap((f) => [...f.querySelectorAll('button')])).toHaveLength(3);
    unmount();
    render(ui(nav(), <FleetPanels data={fleet([known]).data} variant="mobile" />));
    expect(screen.getByTestId('job-facts').textContent).toContain('Folder fix-a/compose');
    expect(screen.getByTestId('job-facts').querySelector('button')).toBeNull();
  });
});
