/**
 * When the answer to a start is lost, the page shows the first attempt and offers no second one until its outcome is known.
 * The real pages over a server stand-in that keeps receipts (contracts/build-start-receipt.schema.json).
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
import StartBuildPopover from '../../src/components/vision/StartBuildPopover.jsx';
import PastBuildsView from '../../src/components/vision/PastBuildsView.jsx';
import BuildAllGsdControl from '../../src/components/cockpit/BuildAllGsdControl.jsx';
import BuildsTab from '../../src/mobile/tabs/BuildsTab.jsx';
import StartBuildSheet from '../../src/mobile/components/StartBuildSheet.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';
import { startBuild } from '../../src/lib/startBuild.js';
import { setSensitiveToken } from '../../src/lib/compose-api.js';
import { getWorkspaceId, setWorkspaceId } from '../../src/lib/wsFetch.js';

const conforms = new Ajv({ strict: false }).compile(JSON.parse(readFileSync('contracts/build-start-receipt.schema.json', 'utf8')));
const PREFIX = 'compose.launch.check.v1.';
const failedBuild = { featureCode: 'FOO-1', mode: 'feature', status: 'failed', completedAt: '2026-12-20T01:00:00.000Z', durationMs: 1000, failureReason: 'boom' };
const preview = { state: 'ready', digest: 'd'.repeat(64), goesOn: false, why: 'The earlier run has ended.',
  runAgain: [{ label: 'Work' }], conditional: [], notRun: [], kept: [], invalidated: [], joins: [], reopens: [], notes: [] };

let sent; let looked; let known; let answerStart;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const receiptOf = (request, more = {}) => {
  const asked = sent.find((body) => body.request === request) ?? {};
  return { kind: 'build', request, code: asked.featureCode ?? null, mode: asked.mode ?? 'feature', at: '2026-12-25T01:00:00.000Z', state: 'running', ...more };
};
const lost = async () => { throw new TypeError('Failed to fetch'); };

beforeEach(() => {
  setWorkspaceId('desk');
  sessionStorage.clear();
  setSensitiveToken('test-token');
  sent = []; looked = []; known = { state: 'running' }; answerStart = lost;
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    const at = new URL(String(url), 'http://desk.test');
    if (at.pathname === '/api/build/start-status') {
      const request = at.searchParams.get('request');
      looked.push(request);
      if (!known) throw new TypeError('Failed to fetch');
      const { state, ...end } = known;
      const body = { workspace: getWorkspaceId(), request, state, receipt: state === 'unknown' ? null : receiptOf(request, { state, ...end }) };
      expect(conforms(body)).toBe(true);
      return json(body);
    }
    if (at.pathname === '/api/build/start') { const body = JSON.parse(opts.body); sent.push(body); return answerStart(body); }
    if (at.pathname === '/api/build/feature-check') return json({ state: 'ready', title: null, plan: null });
    if (at.pathname === '/api/build/retry-preview') return json(preview);
    if (at.pathname === '/api/build/all-check') return json({ order: [{ code: 'BD-1', title: 'The desk', status: 'PLANNED' }], leftOut: [] });
    return json({ items: [] });
  });
});
afterEach(async () => {
  // Every start of a test is over and read before the next test.
  known = { state: 'ended', outcome: 'complete' };
  for (const button of screen.queryAllByRole('button', { name: 'Check again' })) await act(async () => { fireEvent.click(button); });
  for (const button of screen.queryAllByRole('button', { name: 'Dismiss' })) fireEvent.click(button);
  expect(screen.queryAllByRole('button', { name: 'Dismiss' })).toHaveLength(0);
  cleanup();
  vi.restoreAllMocks();
});

const popover = () => render(<StartBuildPopover item={{ id: 'i-1', featureCode: 'FOO-1' }} onClose={() => {}} />);
async function startFromPopover() {
  await act(async () => { fireEvent.click(screen.getByTestId('start-build-submit')); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm start' })); });
}
const again = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check again' })); });

describe('a start whose answer is lost', () => {
  it('is shown as running, is not offered a second time, and is free again when it has ended', async () => {
    popover();
    await startFromPopover();
    expect(await screen.findByText(/The answer to this start was lost\. It is running\. A second start is not possible/)).toBeTruthy();
    expect(screen.getByText('The build of FOO-1')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/Nothing was sent again/);
    expect(screen.getByTestId('start-build-submit').disabled).toBe(true);
    expect(looked).toEqual([sent[0].request]);
    expect(document.body.textContent).not.toContain(sent[0].request);
    known = { state: 'ended', outcome: 'complete' };
    await again();
    expect(screen.getByText(/It has ended and is complete/)).toBeTruthy();
    expect(screen.getByTestId('start-build-submit').disabled).toBe(false);
    expect(sent).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('The build of FOO-1')).toBeNull();
    expect(Object.keys(sessionStorage)).toEqual([]);
  });

  it('only holds the same feature: another one can be started', async () => {
    popover();
    await startFromPopover();
    fireEvent.change(screen.getByTestId('start-build-feature-input'), { target: { value: 'BAR-2' } });
    expect(screen.getByTestId('start-build-submit').disabled).toBe(false);
  });

  it('keeps an early miss pending after an outage and polls the same request until a refusal', async () => {
    known = null;
    popover();
    await startFromPopover();
    expect(await screen.findByText(/Compose does not answer right now\. A second start is not possible/)).toBeTruthy();
    expect(screen.getByTestId('start-build-submit').disabled).toBe(true);
    expect(screen.getByText('Check request details')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/failed|not sent/i);
    known = { state: 'unknown' };
    await again();
    expect(screen.getByRole('status').textContent).toMatch(/No receipt yet.*may still arrive.*check again without starting a second build/);
    expect(screen.getByText(/^Requested /)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/nothing was started|you can start again/i);
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    expect(screen.getByTestId('start-build-submit').disabled).toBe(true);
    expect(looked).toEqual([sent[0].request, sent[0].request]);
    known = { state: 'refused', reason: 'The plan changed.' };
    await again();
    expect(screen.getByRole('status').textContent).toMatch(/It was not started.*The plan changed/);
    expect(screen.getByTestId('start-build-submit').disabled).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('keeps checking a missing receipt automatically and never resends the original request', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      known = { state: 'unknown' };
      popover();
      await startFromPopover();
      expect(screen.getByTestId('start-build-submit').disabled).toBe(true);
      known = { state: 'running' };
      await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
      expect(screen.getByRole('status').textContent).toMatch(/It is running/);
      expect(looked).toEqual([sent[0].request, sent[0].request]);
      known = { state: 'unknown' };
      await again();
      expect(screen.getByTestId('start-build-submit').disabled).toBe(true);
      expect(screen.queryByText('Check request details')).toBeNull();
      expect(sent).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it('only stops checking on explicit choice and warns that the original request is still live', async () => {
    known = { state: 'unknown' };
    popover();
    await startFromPopover();
    const summary = screen.getByText('Check request details');
    expect(summary.closest('details').open).toBe(false);
    fireEvent.click(summary);
    expect(screen.getByText(sent[0].request)).toBeTruthy();
    expect(screen.getByText(/does not cancel the original request.*run the work twice/)).toBeTruthy();
    expect(screen.getByTestId('start-build-submit').disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Stop checking this request' }));
    expect(screen.queryByRole('region', { name: 'Earlier starts' })).toBeNull();
    expect(screen.getByTestId('start-build-submit').disabled).toBe(false);
    expect(Object.keys(sessionStorage).filter(key => key.startsWith(PREFIX))).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it.each([
    ['an answer that breaks off', () => new Response('{"ok":tr', { status: 200 })],
    ['an error page of something in between', () => new Response('<html>Bad gateway</html>', { status: 502 })],
  ])('counts as lost: %s', async (_name, answer) => {
    answerStart = async () => answer();
    popover();
    await startFromPopover();
    expect(await screen.findByText(/The answer to this start was lost/, { selector: '[role=status]' })).toBeTruthy();
    expect(screen.getByTestId('start-build-submit').disabled).toBe(true);
  });

  it.each([
    [{ state: 'interrupted' }, /Compose was closed before this start came to its end\. Nothing was started again by itself/, false],
    [{ state: 'refused', reason: 'No roadmap here.' }, /It was not started\. No roadmap here\./, false],
    [{ state: 'ended', outcome: 'failed', reason: 'The checks failed.' }, /It has ended and failed\. The checks failed\./, false],
    [{ state: 'ended', outcome: null }, /How it ended is not recorded/, false],
    [{ state: 'unproven' }, /cannot be told yet whether it is still running/, true],
  ])('says what became of it: %j', async (state, words, disabled) => {
    known = state;
    popover();
    await startFromPopover();
    expect(await screen.findByText(words, { selector: '[role=status]' })).toBeTruthy();
    expect(screen.getByTestId('start-build-submit').disabled).toBe(disabled);
  });

  it('C9-G09-4: an interrupted start is looked up again, so the card tells the end after a Resume', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      known = { state: 'interrupted' };
      popover();
      await startFromPopover();
      expect(await screen.findByText(/Compose was closed before this start/, { selector: '[role=status]' })).toBeTruthy();
      known = { state: 'ended', outcome: 'complete' };
      await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
      expect(screen.getByText(/It has ended and is complete\./, { selector: '[role=status]' })).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it('is kept in the tab before it is sent, with identifiers only, and a clear answer clears it', async () => {
    let kept;
    answerStart = async () => { kept = Object.entries(sessionStorage); return json({ ok: true }); };
    await startBuild({ featureCode: 'FOO-1', description: 'secret words' });
    expect(kept).toHaveLength(1);
    expect(kept[0][0]).toBe(PREFIX + JSON.stringify(['desk', sent[0].request]));
    expect(kept[0][1]).not.toContain('secret words');
    expect(Object.keys(sessionStorage)).toEqual([]);
  });

  it('is found again after a reload, and only in its own project', async () => {
    const row = (workspace, request, code) => sessionStorage.setItem(PREFIX + JSON.stringify([workspace, request]),
      JSON.stringify({ kind: 'build', workspace, request, code, mode: 'feature', at: '2026-12-25T01:00:00.000Z' }));
    row('desk', 'before-reload', 'FOO-1');
    row('other', 'elsewhere', 'FOO-9');
    known = { state: 'running', code: 'FOO-1' };
    popover();
    expect(await screen.findByText(/It is running/)).toBeTruthy();
    expect(screen.queryByText(/FOO-9/)).toBeNull();
    expect(looked).toEqual(['before-reload']);
    expect(screen.getByTestId('start-build-submit').disabled).toBe(true);
    expect(sent).toEqual([]);
    known = { state: 'ended', code: 'FOO-1', outcome: 'complete' };
    await again();
    expect(screen.getByTestId('start-build-submit').disabled).toBe(false);
  });
});

describe('a second start of something that runs', () => {
  it('is refused and shows the first attempt until it has ended', async () => {
    answerStart = async (body) => json({ error: 'A build is already running for FOO-1.', request: body.request,
      first: { kind: 'build', request: 'the-first', code: 'FOO-1', mode: 'bug', state: 'running', at: '2026-12-25T01:00:00.000Z' } }, 409);
    popover();
    await startFromPopover();
    expect((await screen.findByRole('alert')).textContent).toMatch(/already running for FOO-1/);
    expect(screen.getByText('The bug fix of FOO-1')).toBeTruthy();
    expect(screen.getByTestId('start-build-submit').disabled).toBe(true);
    known = { state: 'ended', mode: 'bug', code: 'FOO-1', outcome: 'complete' };
    await again();
    expect(looked).toEqual(['the-first']);
    expect(screen.getByTestId('start-build-submit').disabled).toBe(false);
  });
});

describe('every place that starts', () => {
  it.each([
    [{ state: 'refused', reason: 'Save the draft first.' }, /Save the draft first/, 409],
    [{ state: 'ended', outcome: 'failed', reason: 'Check the failed tests.' }, /Check the failed tests/, 200],
    [{ state: 'ended', outcome: 'budget' }, /paused.*budget/i, 200],
    [{ state: 'ended', outcome: 'stuck' }, /paused.*progress/i, 200],
    [{ state: 'ended', outcome: 'complete' }, /is complete/, 200],
  ])('keeps a guided run in Past builds until dismissed (%j)', async (startResult, expected, status) => {
    answerStart = async ({ request }) => json({ request, startResult, error: status === 409 ? startResult.reason : undefined }, status);
    render(<PastBuildsView builds={[]} items={[]} />);
    await act(async () => {
      const call = startBuild({ featureCode: 'GUIDED-1', mode: 'gsd' });
      if (status === 409) await expect(call).rejects.toThrow(/Save the draft/);
      else await call;
    });
    expect(screen.getByText('The GSD run of GUIDED-1')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(expected);
    expect(looked).toHaveLength(0);
    expect(Object.keys(sessionStorage).filter(k => k.startsWith(PREFIX))).toHaveLength(1);
    expect(JSON.stringify(sessionStorage)).not.toContain('Save the draft first');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('The GSD run of GUIDED-1')).toBeNull();
  });

  it('Retry in Past builds', async () => {
    render(<PastBuildsView builds={[failedBuild]} items={[]} />);
    fireEvent.click(screen.getByTestId('past-build-retry'));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm restart' }));
    expect(await screen.findByText(/The answer to this start was lost\. It is running/)).toBeTruthy();
    expect(screen.getByTestId('past-build-retry').disabled).toBe(true);
    fireEvent.click(screen.getByTestId('past-build-retry'));
    expect(sent).toHaveLength(1);
  });

  it('Past builds is read again when a lost start has ended, so the old attempt does not offer a retry of finished work', async () => {
    const onRefresh = vi.fn();
    render(<PastBuildsView builds={[failedBuild]} items={[]} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByTestId('past-build-retry'));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm restart' }));
    await screen.findByText(/The answer to this start was lost\. It is running/);
    onRefresh.mockClear();
    await again();
    expect(onRefresh).not.toHaveBeenCalled();
    known = { state: 'ended', outcome: 'complete' };
    await again();
    await screen.findByText(/It has ended and is complete/);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('shows an item awaiting review and identifies a parked item after a lost response', async () => {
    const { startWords } = await import('../../src/lib/startReceipts.js');
    const words = receipt => startWords({ state: 'ended', receipt });
    expect(words({ outcome: 'review' })).toMatch(/needs review/i);
    const batch = words({ outcome: 'partial', built: ['A-1'], skipped: ['A-2'], reason: 'A-2 (parked)' });
    expect(batch).toMatch(/1 built, 1 skipped/);
    expect(batch).toMatch(/A-2.*parked/);
    expect(batch).not.toMatch(/is complete/);
  });

  it('Build all, with what it built', async () => {
    render(<DialogProvider><BuildAllGsdControl inline /></DialogProvider>);
    fireEvent.click(screen.getByTestId('build-all-gsd-trigger'));
    fireEvent.click(screen.getByTestId('build-all-submit'));
    fireEvent.click(await screen.findByTestId('dialog-confirm'));
    expect(await screen.findByText('“Build all”')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('build-all-submit').disabled).toBe(true));
    expect(screen.getByRole('alert').textContent).toMatch(/Nothing was sent again/);
    known = { state: 'ended', outcome: 'failed', built: ['A', 'B'], failed: ['C'], skipped: [], busy: [] };
    await again();
    expect(screen.getByText(/It has ended and failed\. 2 built, 1 failed\./)).toBeTruthy();
    expect(screen.getByTestId('build-all-submit').disabled).toBe(false);
  });

  it('the phone says it once, not a second time over its buttons', async () => {
    render(<BuildsTab active={null} startBuild={startBuild} abortBuild={async () => {}} />);
    fireEvent.click(await screen.findByTestId('mobile-build-start'));
    fireEvent.change(screen.getByTestId('mobile-build-feature-input'), { target: { value: 'FOO-1' } });
    await act(async () => { fireEvent.click(screen.getByTestId('mobile-build-submit')); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm start' })); });
    await screen.findByText(/The answer to this start was lost\. It is running/);
    expect(screen.getAllByText(/Nothing was sent again/)).toHaveLength(1);
  });

  it('the phone', async () => {
    render(<StartBuildSheet open onClose={() => {}} onSubmit={startBuild} />);
    fireEvent.change(screen.getByTestId('mobile-build-feature-input'), { target: { value: 'FOO-1' } });
    await act(async () => { fireEvent.click(screen.getByTestId('mobile-build-submit')); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm start' })); });
    expect(await screen.findByText(/The answer to this start was lost\. It is running/)).toBeTruthy();
    expect(screen.getByTestId('mobile-build-submit').disabled).toBe(true);
    expect(sent).toHaveLength(1);
  });
});

it('keeps held EVENT codes readable on both old and detailed batch receipts', async () => {
  const { StartReceipts } = await import('../../src/components/LaunchRecovery.jsx');
  const { noteStart, showGuidedResult, useStartReceipts, startWords } = await import('../../src/lib/startReceipts.js');
  const row = { state: 'ended', mode: 'all', request: 'held-events', receipt: {
    outcome: 'partial', skipped: ['EVENT-1'], reason: 'Skipped EVENT-1 (parked)',
  } };
  expect(startWords(row)).toMatch(/EVENT-1.*parked/);
  const skipped = Array.from({ length: 36 }, (_, i) => 'EVENT-' + (i + 1));
  const skippedReasons = Object.fromEntries(skipped.map(code => [code, 'parked']));
  const request = noteStart({ mode: 'all' });
  const receipt = receiptOf(request, { ...row.receipt, mode: 'all', state: 'ended', skipped, skippedReasons });
  expect(conforms({ workspace: getWorkspaceId(), request, state: 'ended', receipt })).toBe(true);
  showGuidedResult(request, receipt);
  function Latest() { return <StartReceipts rows={useStartReceipts().rows} />; }
  render(<Latest />);
  const list = screen.getByRole('list', { name: 'Batch results' });
  expect(list.children).toHaveLength(skipped.length);
  expect(list.lastChild.textContent).toMatch(/EVENT-36.*parked/);
  expect(screen.getByRole('status').textContent).toMatch(/36 skipped/);
  expect(screen.queryByText(/technical error/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('list', { name: 'Batch results' })).toBeNull();
});

it('distinguishes file-only holds from the confirmed work even when all selected work succeeded', async () => {
  const { StartReceipts } = await import('../../src/components/LaunchRecovery.jsx');
  const { noteStart, showGuidedResult, useStartReceipts } = await import('../../src/lib/startReceipts.js');
  const request = noteStart({ mode: 'all' });
  const receipt = receiptOf(request, { mode: 'all', state: 'ended', outcome: 'complete', built: ['A-1'], skipped: [],
    fileHolds: { 'A-2': 'PARKED in the table. Save this hold with compose roadmap set-status A-2 PARKED' } });
  expect(conforms({ workspace: getWorkspaceId(), request, state: 'ended', receipt })).toBe(true);
  showGuidedResult(request, receipt);
  function Latest() { return <StartReceipts rows={useStartReceipts().rows} />; }
  render(<Latest />);
  expect(screen.getByRole('list', { name: 'File-only holds' }).textContent).toMatch(/A-2.*set-status A-2 PARKED/);
  expect(screen.getByText(/Regenerating the file/)).toBeTruthy();
  expect(screen.getByRole('list', { name: 'Batch results' }).textContent).not.toMatch(/A-2/);
  expect(screen.getByRole('status').textContent).toMatch(/1 built/);
  expect(screen.getByRole('status').textContent).not.toMatch(/skipped/i);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('list', { name: 'File-only holds' })).toBeNull();
});
