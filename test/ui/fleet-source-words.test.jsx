/** The Fleet pane says which source is missing in a sentence, never the reader's raw text (COMP-ROOM-ROADMAP, report-x open point 4). */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const { wsFetch } = vi.hoisted(() => ({ wsFetch: vi.fn() }));
vi.mock('../../src/lib/wsFetch.js', async (real) => ({ ...(await real()), wsFetch, getWorkspaceId: () => 'w' }));

import { CadenceFleet } from '../../src/components/cockpit/FleetView.jsx';
import FleetPanels from '../../src/components/cockpit/FleetPanels.jsx';
import { createCadenceDataClient } from '../../src/lib/clients/cadence.js';
import { attentionAdapter } from '../../src/components/cockpit/notify/notifyLogic.js';

const at = '2026-12-25T03:00:00.000Z';
const QUEUE = "owner_queue: python3: can't open file '/Users/someone/.claude/scripts/owner_queue.py': [Errno 2] No such file or directory";
const LANE = "WARNING forge lane file unreadable, the board shows the other lanes without it: ENOENT: no such file or directory, open '~/ops/forge-units.json'";
const RAW = /ENOENT|Errno|\/|\.py|\.json|owner_queue|sm_status|WARNING|HTTP|\b\d{3}\b/;
const BODIES = {
  '/belt': { generatedAt: at, units: [], lanes: [], landedWindowH: 24, offBelt: 0, readiness: null, errors: [QUEUE, LANE] },
  '/attention': { generatedAt: at, alerts: [], overdue: [], cadenceStatus: null, cadenceTs: null, asks: [], errors: [QUEUE, `belt: ${LANE}`] },
  '/sessions': { generatedAt: at, scannedAt: at, counts: { busy: 0, idle: 0, unknown: 0 }, sessions: [], errors: ['sm_status sessions: RuntimeError: /x/sm_status.py exit 2'] },
  '/jobs': { generatedAt: at, capped: false, skipped: 0, counts: { alive: 0, stalled: 0, 'dead-open': 0, unknown: 0, done: 0 }, jobs: [], errors: ["jobs dir: ENOENT: no such file or directory, scandir '/x/jobs'"] },
  '/gates': { generatedAt: at, gates: [], engines: [], queue: { mode: null, waiting: [] }, lastLaunch: { label: null, ageS: null }, errors: ['launch_gate: spawn /x ENOENT'] },
  '/vitals': { generatedAt: at, scannedAt: at, disk: null, spend: null, today: null, ledger: [], errors: ['sm_status ledger: source missing'] },
  '/seats': { generatedAt: at, source: 'cadence', seats: [], recommendation: null, unassignedJobs: [], errors: [] },
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const serve = (over = {}) => wsFetch.mockImplementation(async (url) => {
  const path = String(url).replace('/api/cadence-ui', '').split('?')[0];
  const got = { ...BODIES, ...over }[path];
  return got instanceof Function ? got() : json(got ?? { errors: [] });
});

let warned;
beforeEach(() => { warned = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); wsFetch.mockReset(); });

// The panels come from the Cadence checkout. Without it Compose shows a stand-in that has no words.
const linked = typeof __CADENCE_UI__ !== 'undefined' && __CADENCE_UI__;

describe('with Cadence', () => {
  it.skipIf(!linked)('names each missing source in a sentence, and never says there are no questions', async () => {
    serve();
    const { container } = render(<CadenceFleet fleet={{ data: null }} />);
    await vi.waitFor(() => expect(container.querySelectorAll('.cb-errors').length).toBeGreaterThan(4));
    const said = [...container.querySelectorAll('.cb-errors li')].map((e) => e.textContent);
    expect(said).toContain("The owner's queue was not found.");
    expect(said).toContain('The work of forge could not be read. The other lanes are shown.');
    expect(said).toContain('The list of sessions could not be read.');
    expect(said).toContain('The list of jobs was not found.');
    expect(said).toContain('The launch check was not found.');
    expect(said.filter((s) => RAW.test(s))).toEqual([]);
    expect(container.textContent).not.toContain('No open questions.');
    expect(container.textContent).not.toContain('No open jobs');
    expect(container.textContent).toContain('The jobs are unknown until the list can be read.');
    expect(warned.mock.calls.flat().join('\n')).toContain('owner_queue.py');
  });

  it.skipIf(!linked)('a queue that was read and is empty still says there are no questions', async () => {
    serve({ '/attention': { ...BODIES['/attention'], errors: [`belt: ${LANE}`] } });
    render(<CadenceFleet fleet={{ data: null }} />);
    expect(await screen.findByText('No open questions.')).toBeTruthy();
  });

  it('a failing server is a sentence, a refused question keeps the words of the server', async () => {
    serve({ '/jobs': () => json({ error: { message: 'ENOENT /x/y' } }, 500), '/diary': () => json({ error: { message: 'family must be one of all' } }, 400) });
    await expect(createCadenceDataClient().getJobs()).rejects.toThrow(/^Cadence could not be read\.$/);
    await expect(createCadenceDataClient().getDiary()).rejects.toThrow('family must be one of all');
  });

  it('the alerts still know that a source is lost', async () => {
    serve();
    expect(attentionAdapter({ value: await createCadenceDataClient().getAttention() }).unavailable).toBe('cadence attention');
  });
});

describe('without Cadence', () => {
  it('a panel that is missing, partly read or has notices is a sentence', () => {
    const panel = (value, error, warnings) => ({ value, error, ts: 1, warnings });
    const data = { generated: at, sources: { sm_status: { value: {
      queue: panel([], null, ["owner_queue.py: line 7 unreadable", 'x']),
      sessions: panel(null, 'RuntimeError: osascript timed out'),
      jobs: panel(null, "ENOENT: no such file or directory, open '/x/jobs'"),
      ledger: panel(['a line'], 'UncertainSource: /x/ledger.md line 3 unreadable'),
    }, ts: 1 } } };
    const { container } = render(<FleetPanels data={data} variant="mobile" />);
    expect(screen.getByTestId('fleet-warnings-owner').textContent).toBe("The owner's queue could only be read in part. Rows may be missing. (2 notices)");
    expect(screen.getByTestId('fleet-unavailable-sessions').textContent).toBe('The list of sessions took too long to answer.');
    expect(screen.getByTestId('fleet-unavailable-jobs').textContent).toBe('The list of jobs was not found.');
    expect(screen.getByTestId('fleet-partial-ledger').textContent).toBe('The ledger could only be read in part. The rows shown are a lower bound.');
    expect(container.textContent).not.toMatch(/ENOENT|RuntimeError|\/x\//);
  });

  it.each([
    'owner queue /x/owner-queue.jsonl: 1 unreadable line(s) skipped, open owner questions may be missing',
    'owner queue /x/owner-queue.jsonl: unfinished last record (12 bytes, no newline) not read yet, open owner questions may be missing or already closed',
  ])('A08-Nd: a queue read in part is not "not found", and an empty rest is not "no open questions" (%s)', (notice) => {
    const queue = (value) => ({ generated: at, sources: { sm_status: { value: { queue: { value, error: null, ts: 1, warnings: [notice] } }, ts: 1 } } });
    const { container, rerender } = render(<FleetPanels data={queue([])} variant="mobile" />);
    expect(screen.getByTestId('fleet-warnings-owner').textContent).toBe("The owner's queue could only be read in part. Rows may be missing.");
    expect(container.textContent).not.toContain('No open questions');
    expect(container.textContent).toContain('No open question in the part that could be read.');
    rerender(<FleetPanels data={queue([{ id: 'q1', by: 'lead', text: 'Ship it?', age: 5 }])} variant="mobile" />);
    expect(container.textContent).toContain('Ship it?');
  });
});
