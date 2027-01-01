/**
 * reviewed-launch.test.jsx: the page's half of a checked start (COMP-V21-1). A stub server that records every request.
 * Two lines must never break: the check of the original executor carries the workspace and the original request only,
 * and nothing on the page sends a start again by itself.
 */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import LaunchReview from '../../src/components/LaunchReview.jsx';
import LaunchUnitsPanel from '../../src/components/cockpit/LaunchUnitsPanel.jsx';
import { LaunchControl } from '../../src/components/roadmap/reader/LaunchControl.jsx';
import { getWorkspaceId, setWorkspaceId } from '../../src/lib/wsFetch.js';

const WS = 'desk', REQUEST = '11111111-2222-4333-8444-555555555555', FEATURE = 'app:GUIDE-1', DIGEST = 'd'.repeat(64);
const previous = getWorkspaceId();
const real = globalThis.fetch;
const pending = { request: REQUEST, unit: 'UNIT-1', feature: FEATURE, state: 'pending', reviewedStart: true,
  executionVerified: false, at: '2027-01-01T01:00:00Z' };
const accepted = { ...pending, workspace: WS, state: 'accepted', executionVerified: true, job: 'unit-1-opus', mark: 'unit-1-opus:abc' };
const capacity = { evaluatedAt: '2027-01-01T01:00:00Z', slots: 3, used: 1, requested: 1, nextCharge: 6, afterNext: 34,
  manualReserve: 25, overshootPossible: true };

let sent, server;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const posts = (end) => sent.filter((s) => s.method === 'POST' && s.path.endsWith(end));
const starts = () => [...posts('/execution/start'), ...posts('/api/launch')];

beforeEach(() => {
  sent = [];
  server = { receipt: pending, recover: () => json({ error: 'Cannot confirm' }, 409), outcomes: {}, listed: [] };
  setWorkspaceId(WS);
  globalThis.fetch = vi.fn(async (url, options = {}) => {
    const { pathname: path } = new URL(url, 'http://page');
    const method = options.method ?? 'GET';
    sent.push({ path, method, body: options.body && JSON.parse(options.body), headers: options.headers });
    if (path.endsWith('/execution/recover')) return server.recover();
    if (path.endsWith('/execution/status')) return json({ workspace: WS, request: REQUEST, state: server.receipt?.state ?? 'unknown', receipt: server.receipt });
    if (path.endsWith('/execution/preview')) return json({ summary: { workspace: WS, revision: 'r1', feature: FEATURE, unit: 'UNIT-1',
      request: REQUEST, digest: DIGEST, expires: Date.now() + 100000 }, words: { unit: 'UNIT-1', machine: 'test-host', capacity,
      review: { overlaps: [], prerequisites: [], people: [], files: [] }, revision: 'r1' } });
    if (path.endsWith('/execution/start')) throw TypeError('lost reply');
    if (path === '/api/roadmap/execution') return json({ workspace: WS, at: new Date().toISOString(), complete: true,
      entries: [{ id: 'UNIT-1', lane: 'print', model: 'sonnet', roadmapId: FEATURE, features: [], launchable: true, prerequisites: [] }],
      receipts: server.listed, settled: [], outcomes: server.outcomes, disputes: [] });
    return json({}, 404);
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); sessionStorage.clear(); setWorkspaceId(previous); globalThis.fetch = real; });

const row = { id: FEATURE, code: 'GUIDE-1', project: 'app', status: 'PLANNED', commitment: 'active', depends_on: [] };
const roadmap = () => render(<LaunchControl row={row} index={{ byId: new Map([[row.id, row]]) }} go={() => {}}
  data={{ workspace: WS, revision: 'r1', features: [row], tasks: [], writableProjects: ['app'] }}
  observations={{ rows: [], refresh: () => {} }} handoffs={{ records: [], stale: false, refresh: () => {} }} />);

const remember = () => sessionStorage.setItem('compose.launch.check.v1.' + JSON.stringify([WS, REQUEST]),
  JSON.stringify({ workspace: WS, request: REQUEST, unit: 'UNIT-1', feature: FEATURE }));
const pickerApi = () => ({ fetchLaunchables: vi.fn(async () => ({ sources: {}, entries: [], settled: [], outcomes: server.outcomes })),
  fetchPlan: vi.fn(), launchPlanned: vi.fn() });
const checkButton = () => screen.findByRole('button', { name: 'Check original executor' });
const press = async () => { const button = await checkButton(); await act(async () => { fireEvent.click(button); }); };
/** Let every timer a look or a reading could have set run out, well past a preview's life. */
const later = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); }); };

it('asks the original executor with the workspace and the original request only, once per press', async () => {
  server.recover = () => json(accepted);
  remember();
  render(<LaunchUnitsPanel api={pickerApi()} />);
  await checkButton();
  expect(posts('/recover')).toEqual([]); // nothing asks by itself
  await press();
  expect(posts('/recover')).toHaveLength(1);
  expect(posts('/recover')[0].body).toStrictEqual({ workspace: WS, request: REQUEST });
  expect(posts('/recover')[0].headers['X-Compose-Workspace-Id']).toBe(WS);
  expect(posts('/recover')[0].path).toBe('/api/roadmap/execution/recover');
});

it('never sends a start again after a lost reply, failed and unanswered checks, time and a reload', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const view = roadmap();
  const preview = await screen.findByRole('button', { name: 'Preview launch' });
  await act(async () => { fireEvent.click(preview); });
  expect((await screen.findByTestId('launch-capacity')).textContent).toContain('34 quota points');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Approve and launch' })); });
  expect(starts()).toHaveLength(1);
  expect(starts()[0].body.digest).toBe(DIGEST); // the approval digest is the one that was previewed
  await press();
  expect(await screen.findByText(/did not confirm this request. It stays unresolved/)).toBeTruthy();
  server.recover = () => json({ ...accepted, state: 'pending', executionVerified: false, job: undefined, mark: undefined });
  await press();
  expect(await screen.findByText(/has no verified answer yet/)).toBeTruthy();
  await later();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check receipts' })); });
  view.unmount();
  roadmap();
  await checkButton();
  await later();
  expect(starts()).toHaveLength(1);
  expect(posts('/recover')).toHaveLength(2); // one for each press
});

it('resolving a lost request retires only its old warning and does not offer a second start', async () => {
  server.recover = () => json(accepted);
  roadmap();
  const preview = await screen.findByRole('button', { name: 'Preview launch' });
  await act(async () => { fireEvent.click(preview); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Approve and launch' })); });
  await checkButton();
  expect(screen.getByText(/Check receipts before preparing another start/)).toBeTruthy();
  await press();
  expect(await screen.findByText(/Original worker verified/)).toBeTruthy();
  expect(screen.queryByText(/Check receipts before preparing another start/)).toBeNull();
  expect(screen.queryByText(/Check the original request first/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Preview launch' })).toBeNull();
  expect(starts()).toHaveLength(1);
});

it('never sends a start from the filed picker either', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  remember();
  sessionStorage.clear();
  const entry = { id: 'UNIT-1', kind: 'unit', lane: 'print', model: 'sonnet', launchable: true };
  const api = { fetchLaunchables: vi.fn(async () => ({ sources: {}, entries: [entry], settled: [] })),
    fetchPlan: vi.fn(async () => ({ planHash: DIGEST, workspace: WS, feature: FEATURE, request: REQUEST, entry,
      expires: Date.now() + 100000, words: { unit: 'UNIT-1', capacity } })),
    launchPlanned: vi.fn(async () => ({ ok: false, error: 'No launch response received.' })) };
  const view = render(<LaunchUnitsPanel api={api} />);
  const choose = await screen.findByTestId('launch-choose-UNIT-1');
  await act(async () => { fireEvent.click(choose); });
  await act(async () => { fireEvent.click(screen.getByTestId('launch-confirm-go')); });
  expect(api.launchPlanned).toHaveBeenCalledTimes(1);
  await press();
  await later();
  view.unmount();
  render(<LaunchUnitsPanel api={api} />);
  await press();
  await later();
  expect(api.launchPlanned).toHaveBeenCalledTimes(1);
  expect(api.launchPlanned.mock.calls[0][1]).toBe(DIGEST);
  expect(starts()).toEqual([]);
});

const approvedReply = { ok: true, unit: 'UNIT-1', request: REQUEST, workspace: WS, feature: FEATURE, digest: DIGEST,
  reviewedStart: true, executionVerified: true, job: { label: accepted.job, mark: accepted.mark } };

async function startFromPicker(reply) {
  const entry = { id: 'UNIT-1', kind: 'unit', lane: 'print', model: 'sonnet', launchable: true };
  const api = { fetchLaunchables: vi.fn(async () => ({ sources: {}, entries: [entry], settled: [] })),
    fetchPlan: vi.fn(async () => ({ planHash: DIGEST, workspace: WS, feature: FEATURE, request: REQUEST, entry, words: { capacity } })),
    launchPlanned: vi.fn(async () => reply) };
  render(<LaunchUnitsPanel api={api} />);
  const choose = await screen.findByTestId('launch-choose-UNIT-1');
  await act(async () => { fireEvent.click(choose); });
  await act(async () => { fireEvent.click(screen.getByTestId('launch-confirm-go')); });
  expect(api.launchPlanned).toHaveBeenCalledTimes(1);
}

it('says on the filed picker that an accepted checked start proves the worker, not its progress', async () => {
  await startFromPicker(approvedReply);
  const result = screen.getByTestId('launch-result-ok').textContent;
  expect(result).toContain('Original worker verified for this checked start. That does not show its current progress.');
  expect(result).not.toContain('still unverified');
});

it.each([
  ['a label without a verified mark', { job: { label: accepted.job } }],
  ['a different workspace', { workspace: 'elsewhere' }],
  ['the wrong request', { request: 'old-start' }],
  ['a different feature', { feature: 'other:GUIDE-1' }],
  ['an incorrect approval', { digest: 'c'.repeat(64) }],
  ['a previous client', { reviewedStart: undefined }],
  ['incomplete evidence', { executionVerified: false }],
])('the filed picker keeps checking after %s', async (_, change) => {
  await startFromPicker({ ...approvedReply, ...change });
  expect(screen.queryByText(/Original worker verified/)).toBeNull();
  expect(screen.getByTestId('launch-result-refused').textContent).toContain('Check the original request');
  expect(sent.filter(r => r.path.endsWith('/execution/status'))).toHaveLength(1);
});

it('keeps a start unresolved when the answer is not about it or does not agree with itself', async () => {
  remember();
  render(<LaunchUnitsPanel api={pickerApi()} />);
  const wrong = [{ workspace: 'other' }, { request: 'another' }, { feature: 'app:B' }, { unit: 'UNIT-2' }, { reviewedStart: false },
    { executionVerified: false }, { state: 'unknown' }, { mark: undefined }, { mark: 'someone-else:abc' }, { mark: 'unit-1-opus:' }, { mark: 'unit-1-opus:a b' }, { job: undefined },
    { planLinkPending: 'yes' }];
  for (const change of wrong) {
    server.recover = () => json({ ...accepted, ...change });
    await press();
    expect(screen.getByRole('alert').textContent, JSON.stringify(change)).toMatch(/stays unresolved/);
    expect(screen.queryByText(/Original worker verified/)).toBeNull();
    expect(screen.getByText(/Launcher outcome unconfirmed. Do not start again./)).toBeTruthy();
  }
});

it('says what a verified answer proves, and keeps a pending plan link in view', async () => {
  server.recover = () => { server.receipt = { ...pending, state: 'accepted', executionVerified: true, job: accepted.job, mark: accepted.mark };
    return json({ ...accepted, planLinkPending: true }); };
  remember();
  const view = render(<LaunchUnitsPanel api={pickerApi()} />);
  await press();
  const receipts = await screen.findByRole('region', { name: 'Launch receipts' });
  expect(receipts.textContent).toContain('Original worker verified for this start. That does not show its current progress.');
  expect(receipts.textContent).toContain('Plan link pending');
  expect(within(receipts).queryByRole('button', { name: 'Check original executor' })).toBeNull();
  view.unmount();
  render(<LaunchUnitsPanel api={pickerApi()} />);
  // An older status response may omit the link field. The tab keeps what the check said.
  await waitFor(() => expect(screen.getByRole('region', { name: 'Launch receipts' }).textContent).toContain('Plan link pending'));
  const reconnect = screen.getByRole('button', {name:'Reconnect plan step'});
  server.recover = () => json({...accepted, state:'refused', job:undefined, mark:undefined, reason:'different', executionVerified:false});
  await act(async () => { fireEvent.click(reconnect); });
  expect(screen.getByRole('alert').textContent).toContain('original start is still recorded');
  server.recover = () => json(accepted);
  await act(async () => { fireEvent.click(reconnect); });
  expect(screen.queryByText(/Plan link pending/)).toBeNull();
  expect(posts('/recover')).toHaveLength(3);
  expect(posts('/recover')[2].body).toEqual({workspace:WS, request:REQUEST});
  expect(starts()).toHaveLength(0);
});

it('does not turn a missing checked receipt into permission to try again after time passes', async () => {
  sessionStorage.setItem('compose.launch.check.v1.' + JSON.stringify([WS, REQUEST]),
    JSON.stringify({workspace:WS,request:REQUEST,unit:'UNIT-1',feature:FEATURE,reviewedStart:true,expires:1}));
  server.receipt = null;
  render(<LaunchUnitsPanel api={pickerApi()} />);
  expect(await screen.findByText(/No verified receipt yet/)).toBeTruthy();
  expect(screen.queryByText(/nothing was started/)).toBeNull();
  expect(starts()).toHaveLength(0);
});

it('shows the exact end, asks only to record that result, and never promotes it to a delivery', async () => {
  const result = {at:'2027-01-01T01:03:00.000Z',outcome:'succeeded',recorded:false,retired:false};
  remember();
  server.receipt = {...accepted,planLinkPending:false,jobResult:result};
  render(<LaunchUnitsPanel api={pickerApi()} />);
  const record = await screen.findByRole('button',{name:'Record job result'});
  const receipts = screen.getByRole('region',{name:'Launch receipts'});
  expect(receipts.textContent).toContain('Waiting to record this result');
  expect(posts('/recover')).toHaveLength(0);
  server.recover = ()=>json({...accepted,jobResult:{...result,recorded:true,outcome:'failed'}});
  await act(async () => { fireEvent.click(record); });
  expect(receipts.textContent).toContain('Could not confirm the recorded result');
  server.recover = ()=>json({...accepted,jobResult:{...result,recorded:true}});
  await act(async () => { fireEvent.click(record); });
  expect(receipts.textContent).toContain('Delivery is reviewed separately');
  expect(posts('/recover')[1].body).toEqual({workspace:WS,request:REQUEST});
  expect(starts()).toHaveLength(0);
});

it('offers no giving up on a checked start, and no executor check on an ordinary one', async () => {
  server.outcomes = { [REQUEST]: { state: 'unproven', canGiveUp: true } };
  server.listed = [pending];
  const view = roadmap();
  await checkButton();
  expect(screen.queryByRole('button', { name: /does not run/ })).toBeNull();
  view.unmount();
  const { reviewedStart, executionVerified, ...legacy } = pending;
  server.listed = [legacy];
  roadmap();
  expect(await screen.findByRole('button', { name: /does not run/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Check original executor' })).toBeNull();
});

it('shows capacity, its date, the reserve and the overshoot risk only where the preview has them', () => {
  const words = { review: { overlaps: [], prerequisites: [], people: [], files: [] }, revision: 'r1' };
  const view = render(<LaunchReview words={{ ...words, capacity }} />);
  const shown = screen.getByTestId('launch-capacity');
  expect(shown.textContent).toContain('1 of 3 places taken. This start asks for 1.');
  expect(shown.querySelector('time').dateTime).toBe(capacity.evaluatedAt);
  expect(shown.textContent).toContain('Manual reserve: 25 points');
  expect(shown.textContent).toContain('can still go past the reserve');
  view.rerender(<LaunchReview words={words} />);
  expect(screen.queryByTestId('launch-capacity')).toBeNull();
});
