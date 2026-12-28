/**
 * COMP-COCKPIT-3: PastBuildsView renders archived build runs (prop-driven,
 * like SessionsView), with honest empty state, status filtering, and
 * feature-code → item resolution.
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import PastBuildsView from '../../src/components/vision/PastBuildsView.jsx';
import { failureWords } from '../../src/lib/buildFailure.js';
import { setSensitiveToken } from '../../src/lib/compose-api.js';
import { NavigationContext } from '../../src/lib/navigation.jsx';

const builds = [
  { featureCode: 'FEAT-B', status: 'failed', completedAt: '2026-06-08T01:00:00.000Z', durationMs: 90000, cost_usd: 0.5, stepCount: 3, failureReason: 'test step failed: timeout' },
  { featureCode: 'FEAT-A', status: 'complete', completedAt: '2026-06-08T00:00:00.000Z', durationMs: 45000, cost_usd: 0.12, stepCount: 4, failureReason: null },
];
const items = [{ id: 'i-a', featureCode: 'FEAT-A', title: 'Feature A' }];

describe('PastBuildsView (COCKPIT-3)', () => {
  it('keeps a finished workflow awaiting review out of the complete filter', () => {
    const held = { ...builds[1], completionHeld: true, roadmapNote: 'The roadmap still says PLANNED.' };
    render(<PastBuildsView builds={[held, builds[0]]} items={items} />);
    const filter = screen.getByLabelText('Build status');
    fireEvent.change(filter, { target: { value: 'complete' } });
    expect(screen.queryByText('FEAT-A')).toBeNull();
    fireEvent.change(filter, { target: { value: 'review' } });
    expect(screen.getByText('FEAT-A')).toBeTruthy();
    expect(screen.getByText(held.roadmapNote)).toBeTruthy();
    expect(screen.queryByText('FEAT-B')).toBeNull();
  });

  it('opens the recorded earlier run when a replacement failed before getting its own run', () => {
    const openRoom = vi.fn();
    const row = { ...builds[0], flowId: null, previousFlowId: 'earlier-flow' };
    render(<NavigationContext.Provider value={{ openRoom }}><PastBuildsView builds={[row]} /></NavigationContext.Provider>);
    fireEvent.click(screen.getByText('Attempt details'));
    fireEvent.click(screen.getByRole('button', { name: /previous run.*earlier-flow/i }));
    expect(openRoom).toHaveBeenCalledWith('stratum', { kind: 'run', id: 'earlier-flow' });
  });

  it('shows unpriced calls even before opening a zero-total run', () => {
    const build = { ...builds[0], cost_usd: 0, usd_unknown_count: 2, usd_source: null };
    const { container, rerender } = render(<PastBuildsView builds={[build]} items={items} />);
    expect(container.textContent).toContain('Cost unknown');
    expect(container.textContent).not.toContain('$0.00');
    rerender(<PastBuildsView builds={[{ ...build, usd_source: 'reported' }]} items={items} />);
    expect(container.textContent).toContain('at least $0.00');
  });

  it('says once that Devin worked in a build without the protection of the project', () => {
    const { container } = render(<PastBuildsView builds={[builds[0], { ...builds[1], writeProtection: { status: 'off', reason: 'devin-allowed-in-user-config' } }]} items={items} />);
    expect(container.textContent.match(/Devin worked in this build without the protection/g)).toHaveLength(1);
  });

  it('shows an honest empty state when there are no builds', () => {
    render(<PastBuildsView builds={[]} items={[]} />);
    expect(screen.getByText('No past builds yet')).toBeTruthy();
  });

  it('a search or status that matches nothing does not say there are no builds', () => {
    render(<PastBuildsView builds={builds} items={[]} />);
    fireEvent.change(screen.getByLabelText('Search build history'), { target: { value: 'nothing-like-it' } });
    expect(screen.getByText('No build matches')).toBeTruthy();
    expect(screen.queryByText('No past builds yet')).toBeNull();
    fireEvent.change(screen.getByLabelText('Search build history'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Build status'), { target: { value: 'killed' } });
    expect(screen.getByText('No build matches')).toBeTruthy();
  });

  it('A02-N11: says that a stored build is damaged, with the builds that are left', () => {
    render(<PastBuildsView builds={builds} damaged={1} items={items} />);
    expect(screen.getByRole('alert').textContent).toContain('One stored build is damaged and could not be read.');
    expect(screen.getByText('FEAT-A')).toBeTruthy();
  });

  it('distinguishes a pending or failed history read from empty history', () => {
    const { rerender } = render(<PastBuildsView loading />);
    expect(screen.getByRole('status').textContent).toContain('Loading build history');
    expect(screen.queryByText('No past builds yet')).toBeNull();
    rerender(<PastBuildsView error="HTTP 503" />);
    expect(screen.getByRole('alert').textContent).toContain('Could not load build history.');
    expect(screen.getByRole('alert').textContent).not.toContain('HTTP 503');
    expect(screen.queryByText('No past builds yet')).toBeNull();
  });

  it('C9-G06-2: never says "0 steps" of a run whose steps were not recorded', () => {
    const row = (more) => ({ ...builds[1], flowId: 'f-1', steps: [], ...more });
    const { rerender, container } = render(<PastBuildsView builds={[row({ stepCount: 0 })]} items={[]} />);
    expect(container.textContent).toContain('steps not recorded');
    expect(container.textContent).not.toContain('0 steps');
    rerender(<PastBuildsView builds={[row({ stepCount: null, status: 'aborted' })]} items={[]} />);
    expect(container.textContent).toContain('steps not recorded');
    // This one never started a run: nothing ran, and that is known.
    rerender(<PastBuildsView builds={[row({ stepCount: 0, flowId: null, status: 'failed' })]} items={[]} />);
    expect(container.textContent).toContain('0 steps');
  });

  it('renders each build with status, duration, and failure reason', () => {
    render(<PastBuildsView builds={builds} items={items} />);
    expect(screen.getByText('FEAT-A')).toBeTruthy();
    expect(screen.getByText('FEAT-B')).toBeTruthy();
    // failure reason only on the failed build
    expect(screen.getByText('test step failed: timeout')).toBeTruthy();
    // duration formatted
    expect(screen.getByText(/1m 30s/)).toBeTruthy();
  });

  it('a complete build says what it did not do', () => {
    const notes = ['No test ran in this build.', 'This build made no commit.'];
    render(<PastBuildsView builds={[{ ...builds[1], endNotes: notes, uncommittedFiles: ['sum.js', 'plan.md'],
      uncommittedRecords: ['docs/features/FEAT-B/audit.json'], uncommittedOf: { 'FEAT-A': ['plan.md'] } }]} items={items} />);
    for (const note of notes) expect(screen.getByText(note)).toBeTruthy();
    expect(screen.getByText(/Not in a commit · sum\.js/)).toBeTruthy();
    expect(screen.getByText('Belongs to FEAT-A · plan.md')).toBeTruthy();
    expect(screen.getByText('Project records outside the commit · docs/features/FEAT-B/audit.json')).toBeTruthy();
  });

  it('filters by status', () => {
    render(<PastBuildsView builds={builds} items={items} />);
    const select = screen.getByRole('combobox');
    fireEvent.change(select, { target: { value: 'complete' } });
    expect(screen.getByText('FEAT-A')).toBeTruthy();
    expect(screen.queryByText('FEAT-B')).toBeNull();
  });

  it('resolves a known feature code to an item on click', () => {
    const onSelectItem = vi.fn();
    render(<PastBuildsView builds={builds} items={items} onSelectItem={onSelectItem} />);
    fireEvent.click(screen.getByText('FEAT-A'));
    expect(onSelectItem).toHaveBeenCalledWith('i-a');
  });
});

describe('what a past build cost and where it failed', () => {
  const row = { featureCode: 'RT-1', mode: 'feature', status: 'failed', completedAt: '2026-12-24T07:41:23.967Z', durationMs: 1000 };
  const show = (extra) => render(<PastBuildsView builds={[{ ...row, ...extra }]} />).container.textContent;

  it('calls a cost nobody measured unknown', () => {
    const text = show({ cost_usd: 0, usd_source: null, usd_unknown_count: 0 });
    expect(text).toContain('Run cost · Unknown');
    expect(text).not.toContain('$0.00');
  });

  it('keeps a stated zero, and calls a partly priced sum a lower bound', () => {
    expect(show({ cost_usd: 0, usd_source: 'reported' })).toContain('Run cost · $0.00');
    expect(show({ cost_usd: 0, usd_source: 'reported', usd_unknown_count: 2 })).toContain('at least $0.00, some calls had no price');
    expect(show({ cost_usd: 1.5, usd_source: 'reported', usd_unknown_count: 2 })).toContain('at least $1.50, some calls had no price');
  });

  it('says "at least" in the row when a call had no price', () => {
    expect(show({ cost_usd: 4.3, usd_source: 'reported', usd_unknown_count: 1 })).toContain('at least $4.30');
    cleanup();
    expect(show({ cost_usd: 4.3, usd_source: 'reported', usd_unknown_count: 0 })).not.toContain('at least');
  });

  it('shows the failing step with its output', () => {
    const text = show({ stepCount: 1, steps: [{ id: 'work', status: 'failed', agent: 'claude', durationMs: 5, summary: 'spawn EPERM' }] });
    expect(text).toContain('work');
    expect(text).toContain('spawn EPERM');
    expect(text).toContain('1 step');
    expect(text).not.toContain('1 steps');
  });
});

describe('why a build failed', () => {
  const RAW = 'MCP error -32603: Error: Agent failed to start: spawn EPERM';
  const row = { featureCode: 'RT-1', mode: 'feature', status: 'failed', flowId: 'run-77', completedAt: '2026-12-24T07:41:23.967Z', failureReason: RAW,
    retryOf: { flowId: 'run-76', completedAt: '2026-12-24T07:00:00.000Z' } };

  it('says it in a sentence, keeps the technical text behind the details and shows no run number', () => {
    const { container } = render(<PastBuildsView builds={[row]} />);
    expect(screen.getByText('The agent could not be started: this computer did not allow it.').closest('details')).toBeNull();
    expect(screen.getByText(new RegExp('spawn EPERM')).closest('details')).toBeTruthy();
    expect(container.textContent).not.toMatch(/run-7/);
  });

  it('leaves a plain reason as it is and never invents a cause', () => {
    expect(failureWords('checks incomplete')).toEqual({ text: 'checks incomplete', raw: null });
    expect(failureWords('MCP error -32603: odd')).toEqual({ text: 'The build stopped on a technical error.', raw: 'MCP error -32603: odd' });
    for (const reason of ['flow_cancelled', 'abort', 'signal:SIGTERM']) expect(failureWords(reason).text).toBe('The build was stopped.');
    expect(failureWords('setup:config').text).toMatch(/not set up/);
    expect(failureWords('Health score 40 below threshold 60').text).toBe('The result scored 40. This project asks for at least 60.');
    expect(failureWords(null)).toBeNull();
  });
});

/**
 * COMP-COCKPIT-7: failed-build retry from Past Builds. A Retry button on
 * failed/aborted rows re-dispatches POST /api/build/start with the record's
 * featureCode + mode; feedback goes through notify() (compose:notify events).
 */
describe('PastBuildsView retry (COCKPIT-7)', () => {
  const retryBuilds = [
    { featureCode: 'FEAT-FAIL', mode: 'feature', status: 'failed', completedAt: '2026-06-08T01:00:00.000Z', durationMs: 1000, failureReason: 'boom' },
    { featureCode: 'FEAT-ABORT', mode: 'bug', status: 'aborted', completedAt: '2026-06-08T02:00:00.000Z', durationMs: 1000 },
    { featureCode: 'FEAT-OK', mode: 'feature', status: 'complete', completedAt: '2026-06-08T03:00:00.000Z', durationMs: 1000 },
    { featureCode: 'FEAT-KILL', mode: 'feature', status: 'killed', completedAt: '2026-06-08T04:00:00.000Z', durationMs: 1000 },
  ];

  const startsOver = { state: 'ready', digest: 'd'.repeat(64), goesOn: false, why: 'The earlier run has ended.',
    runAgain: [{ label: 'Work' }], conditional: [], notRun: [], kept: [], invalidated: [], joins: [], reopens: [], notes: [] };
  let fetchCalls = [];
  let startResponse;
  let notifications = [];
  const onNotify = (e) => notifications.push(e.detail);

  beforeEach(() => {
    setSensitiveToken('test-token');
    startResponse = { status: 200, body: { started: true } };
    fetchCalls = [];
    notifications = [];
    window.addEventListener('compose:notify', onNotify);
    globalThis.fetch = vi.fn(async (url, opts = {}) => {
      // what the retry runs again is asked first, read-only; test/ui/retry-preview.test.jsx covers it
      if (String(url).includes('/api/build/retry-preview')) return new Response(JSON.stringify(startsOver));
      fetchCalls.push({ url: String(url), opts });
      return new Response(JSON.stringify(startResponse.body), { status: startResponse.status });
    });
  });

  afterEach(() => {
    window.removeEventListener('compose:notify', onNotify);
    vi.restoreAllMocks();
  });

  it('renders Retry only for failed and aborted builds', () => {
    render(<PastBuildsView builds={retryBuilds} items={[]} />);
    const rows = retryBuilds.map(b => screen.getByText(b.featureCode).closest('div[class*="flex-col"]'));
    const retryButtons = screen.getAllByRole('button', { name: /retry/i });
    expect(retryButtons).toHaveLength(2);
    // failed + aborted rows contain a Retry button; complete + killed do not
    expect(rows[0].textContent).toMatch(/retry/i);
    expect(rows[1].textContent).toMatch(/retry/i);
    expect(rows[2].textContent).not.toMatch(/retry/i);
    expect(rows[3].textContent).not.toMatch(/retry/i);
  });

  it('does not restart batches, unbound records, or superseded attempts', () => {
    const old = retryBuilds[0];
    render(<PastBuildsView builds={[
      { ...old, status: 'complete', completedAt: '2026-06-09T01:00:00Z' }, old,
      { ...old, mode: 'all', featureCode: 'BATCH' }, { ...old, featureCode: null },
    ]} />);
    expect(screen.queryByTestId('past-build-retry')).toBeNull();
  });

  it('shows evidence before requesting a restart and cancels without dispatch', () => {
    render(<PastBuildsView builds={[{ ...retryBuilds[0], flowId: 'run-origin',
      steps: [{ id: 'check', status: 'failed', durationMs: 1800, summary: 'Missed output' }] }]} />);
    fireEvent.click(screen.getByText(/Attempt details/));
    expect(screen.getByText('Missed output')).toBeTruthy();
    fireEvent.click(screen.getByTestId('past-build-retry'));
    expect(screen.getByRole('dialog').textContent).toContain('Previous attempt · ended');
    expect(document.body.textContent).not.toContain('run-origin');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // Reading what the build would use is allowed. Nothing is asked to change.
    expect(fetchCalls.filter(c => (c.opts.method ?? 'GET') !== 'GET')).toHaveLength(0);
  });

  it('reports terminal failure even with HTTP 200', async () => {
    startResponse = { status: 200, body: { ok: false, status: 'failed', flowId: 'run-2', failureReason: 'checks incomplete' } };
    render(<PastBuildsView builds={[retryBuilds[0]]} />);
    fireEvent.click(screen.getByTestId('past-build-retry'));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm restart' }));
    await waitFor(() => expect(notifications[0]?.level).toBe('error'));
    expect(notifications[0].message).not.toContain('run-2');
    expect(notifications[0].message).toContain('checks incomplete');
  });

  it('POSTs /api/build/start with the record featureCode and mode on click', async () => {
    render(<PastBuildsView builds={[retryBuilds[1]]} items={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm restart' }));

    await waitFor(() => expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(true));
    const call = fetchCalls.find(c => c.url.includes('/api/build/start'));
    expect(call.opts.method).toBe('POST');
    expect(JSON.parse(call.opts.body)).toMatchObject({ featureCode: 'FEAT-ABORT', mode: 'bug', retryOf: { flowId: null, completedAt: retryBuilds[1].completedAt } });
  });

  it('surfaces a warn notify mentioning the feature code on 409', async () => {
    startResponse = { status: 409, body: { error: 'A build is already active for FEAT-FAIL' } };
    render(<PastBuildsView builds={[retryBuilds[0]]} items={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm restart' }));

    await waitFor(() => expect(notifications.length).toBeGreaterThan(0));
    const n = notifications[0];
    expect(n.level).toBe('warn');
    expect(n.message).toContain('FEAT-FAIL');
    expect(n.message).toMatch(/already active/i);
  });

  it('surfaces an info notify on success', async () => {
    render(<PastBuildsView builds={[retryBuilds[0]]} items={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(fetchCalls.some(c => c.url.includes('/api/build/start'))).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm restart' }));

    await waitFor(() => expect(notifications.length).toBeGreaterThan(0));
    const n = notifications[0];
    expect(n.level).toBe('info');
    expect(n.message).toContain('FEAT-FAIL');
    expect(n.message).toMatch(/restarted/i);
  });
});
