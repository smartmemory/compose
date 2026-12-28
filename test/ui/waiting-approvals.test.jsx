/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (A08-F4): Day, Decisions and the Overview never say "nothing" while an approval or a review
 * waits. fetch is faked at the boundary only; the gates come through the real attention sink the header's alerts read.
 */
import React from 'react';
import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';

vi.mock('../../src/components/vision/useVisionStore.js', () => {
  const s = { activeBuild: null, gates: new Map(), items: new Map(), recentErrors: [], resolveGate: null, iterationStates: new Map() };
  return { useVisionStore: (sel) => (typeof sel === 'function' ? sel(s) : s) };
});

const { resetFleetPoller } = await import('../../src/lib/fleetPoller.js');
const { resetUnitIndex } = await import('../../src/lib/useUnitIndex.js');
const { resetNotifyPoller } = await import('../../src/components/cockpit/notify/useNotifySources.js');
const { resetNotifyState } = await import('../../src/components/cockpit/notify/useNotifyState.js');
const { attentionSink } = await import('../../src/components/cockpit/subappHost.js');
const { STRATUM_LABEL } = await import('../../src/components/cockpit/notify/gatePublishers.js');
const { default: WhatLine } = await import('../../src/components/cockpit/what/WhatLine.jsx');
const { OPEN_ALERTS_EVENT } = await import('../../src/components/cockpit/notify/NotifyChip.jsx');
const { default: NowDrawer } = await import('../../src/components/ribbon/now/NowDrawer.jsx');
const { default: InboxDrawer } = await import('../../src/components/cockpit/notify/InboxDrawer.jsx');
const { RoomFrame } = await import('../../src/overview/RoomFrame.jsx');
const { default: FirstScreen } = await import('../../src/components/first/FirstScreen.jsx');

const up = (value) => ({ value, error: null });
const NOW = '2026-12-24T04:44:00Z';
const GATE = { key: 'stratum-gate:run-1:review:1', kind: 'stratum-gate', severity: 'warn', title: 'Approve the export plan', sinceAt: NOW, sourceLabel: STRATUM_LABEL, runId: 'run-1', stepId: 'review' };
const REVIEW = { id: 'g1', lane: 'desk', overdue: true, ageMs: 90_000_000, rows: [1] };

function server({ asksDown = false, inReview = [], reviewDown = false, queue = [], entries = {} } = {}) {
  const reply = (status, json) => ({ ok: status < 400, status, json: async () => json, text: async () => '' });
  vi.stubGlobal('fetch', async (url) => {
    const u = String(url);
    if (u === '/api/fleet') return reply(200, { sources: { sm_status: up({ queue: up(queue), sessions: up([]), jobs: up([]), df: up({ free_gb: 500 }) }) }, generated: new Date().toISOString(), notify: { v: 1, entries } });
    if (u.startsWith('/api/units/index')) return reply(200, { units: [], asOf: NOW });
    if (u.startsWith('/api/efforts')) return reply(200, { asOf: NOW, waiting: [], efforts: [], areas: [], sources: { asks: { ok: !asksDown } } });
    if (u.endsWith('/outage')) return reply(200, { state: 'ok' });
    if (u.endsWith('/attention')) return reply(200, { alerts: [] });
    if (u.endsWith('/review')) return reviewDown ? reply(500, { error: 'down' }) : reply(200, { reviewMaxH: 24, inReview, errors: [] });
    return reply(404, {});
  });
}
let unpublish = [];
const publish = (rows) => { attentionSink.publish('stratum', rows); unpublish.push(() => attentionSink.clear?.('stratum') ?? attentionSink.publish('stratum', [])); };
beforeEach(() => { resetFleetPoller(); resetUnitIndex(); resetNotifyPoller(); resetNotifyState(); localStorage.clear(); });
afterEach(() => { cleanup(); for (const fn of unpublish) fn(); unpublish = []; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const day = () => render(<WhatLine onOpenFleet={() => {}} onNavigate={() => {}} />);
const overview = (tab) => render(<FirstScreen search={`?view=first&tab=${tab}`} pollMs={0} />);
const you = () => screen.getByTestId('what-count-you').textContent;

it('Day counts an open gate and an overdue review, and opens the alerts that hold them', async () => {
  server({ inReview: [REVIEW] });
  publish([GATE]);
  const opened = vi.fn((e) => e.preventDefault());
  window.addEventListener(OPEN_ALERTS_EVENT, opened);
  day();
  await waitFor(() => expect(you()).toMatch(/^2 needs you: /));
  expect(screen.getByTestId('what-line').textContent).not.toContain('Nothing needs you');
  expect(screen.getByTestId('what-state').textContent).toBe('Stalled');
  fireEvent.click(screen.getByTestId('what-count-you'));
  expect(opened).toHaveBeenCalledTimes(1);
  window.removeEventListener(OPEN_ALERTS_EVENT, opened);
});

it('Day: a dismissed gate is quiet in the alerts but still waits', async () => {
  server({ entries: { [GATE.key]: { action: 'dismiss', at: new Date().toISOString() } } });
  publish([GATE]);
  day();
  await waitFor(() => expect(you()).toBe('1 needs you: Approve the export plan'));
});

it('Day says nothing waits only when every source was read, else names the one that was not', async () => {
  server();
  day();
  await waitFor(() => expect(you()).toBe('Nothing needs you'));
  cleanup();
  resetFleetPoller(); resetUnitIndex(); resetNotifyPoller();
  server({ reviewDown: true, inReview: [] });
  publish([GATE]);
  day();
  await waitFor(() => expect(you()).toBe('1 needs you: Approve the export plan'));
  expect(screen.getByTestId('what-you-unread').textContent).toBe('reviews of landed work could not be read');
});

it('the Overview counts them beside the decisions', async () => {
  server({ inReview: [REVIEW] });
  publish([GATE]);
  overview('home');
  await screen.findByText(/2 approvals and reviews waiting/);
  expect(screen.queryByText(/No decisions waiting/)).toBeNull();
});

it('the Overview names a source that could not be read', async () => {
  server({ reviewDown: true });
  overview('home');
  await screen.findByText(/No questions waiting, reviews of landed work could not be read/);
});

it('the Decisions page lists them and never says nothing waits', async () => {
  server({ inReview: [REVIEW] });
  publish([GATE]);
  overview('review');
  const list = await screen.findByTestId('overview-approvals');
  expect(list.textContent).toContain('Approve the export plan');
  expect(list.textContent).toContain('Post-land review over 24 h: desk');
  expect(screen.queryByText('Nothing waits on you.')).toBeNull();
  expect(screen.getByText('No questions wait on you.')).toBeTruthy();
});

// Fault 3 (the phone's "Waiting on you", the desktop's too): the list a count opens holds what the count holds.
const FLEET = { sources: { sm_status: up({ queue: up([]), sessions: up([]), jobs: up([]) }) } };
const waitingList = (onClose = () => {}) => render(<NowDrawer kind="waiting" onClose={onClose} fleet={FLEET} index={{ units: [] }} feed={null} agent={null} />);

it('the waiting list counts an open approval and an overdue review under you, and opens the alerts that hold them', async () => {
  server({ inReview: [REVIEW] });
  publish([GATE]);
  const opened = vi.fn((e) => e.preventDefault());
  window.addEventListener(OPEN_ALERTS_EVENT, opened);
  const closed = vi.fn();
  waitingList(closed);
  await waitFor(() => expect(screen.getByTestId('now-group-you').textContent).toContain('Waiting on you (2)'));
  expect(screen.getByTestId('now-group-you').textContent).toContain('Approve the export plan');
  expect(screen.getByTestId('now-group-you').textContent).toContain('Post-land review over 24 h: desk');
  expect(screen.getByTestId('now-title').textContent).toBe('2 waiting');
  expect(screen.getByTestId('now-subline').textContent).toBe('review 0, you 2');
  fireEvent.click(screen.getByTestId('now-approvals-open'));
  expect(closed).toHaveBeenCalledTimes(1);
  expect(opened).toHaveBeenCalledTimes(1);
  window.removeEventListener(OPEN_ALERTS_EVENT, opened);
});

it('the waiting list names a source it could not read and never says "None" then', async () => {
  server({ reviewDown: true });
  waitingList();
  await waitFor(() => expect(screen.getByTestId('now-approvals-unread').textContent).toBe('reviews of landed work could not be read'));
  expect(screen.getByTestId('now-group-you').textContent).toContain('Waiting on you (?)');
  expect(screen.getByTestId('now-group-you').textContent).not.toContain('None');
});

it('an approval whose alert a person cleared still counts in "needs you" and in the waiting list: clearing the alert does not answer the approval', async () => {
  server({ entries: { [GATE.key]: { action: 'dismiss', at: new Date().toISOString() } } });
  publish([GATE]);
  day();
  await waitFor(() => expect(you()).toBe('1 needs you: Approve the export plan'));
  cleanup();
  waitingList();
  await waitFor(() => expect(screen.getByTestId('now-group-you').textContent).toContain('Waiting on you (1)'));
  expect(screen.getByTestId('now-group-you').textContent).toContain('Approve the export plan');
  // The approval is answered: now nothing waits.
  cleanup();
  attentionSink.publish('stratum', []);
  waitingList();
  await waitFor(() => expect(screen.getByTestId('now-group-you').textContent).toContain('None.'));
});

it('the inbox a "needs you" count opens names the approvals and reviews of that count, and leads to them', async () => {
  server({ inReview: [REVIEW], queue: [{ id: 'q1', text: 'ASK: which name?', at: NOW }] });
  publish([GATE]);
  const opened = vi.fn((e) => e.preventDefault());
  window.addEventListener(OPEN_ALERTS_EVENT, opened);
  render(<InboxDrawer />);
  act(() => { window.dispatchEvent(new CustomEvent('compose:open-inbox', { cancelable: true })); });
  await waitFor(() => expect(screen.getByTestId('inbox-approvals').textContent).toBe('2 approvals and reviews also wait on you. Open alerts'));
  expect(screen.queryByText('Nothing open.')).toBeNull();
  fireEvent.click(screen.getByTestId('inbox-approvals'));
  expect(opened).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('inbox-drawer')).toBeNull();
  window.removeEventListener(OPEN_ALERTS_EVENT, opened);
});

it('the inbox says "Nothing open." only when the approvals were read too', async () => {
  server({ reviewDown: true });
  render(<InboxDrawer />);
  act(() => { window.dispatchEvent(new CustomEvent('compose:open-inbox', { cancelable: true })); });
  await waitFor(() => expect(screen.getByTestId('inbox-approvals-unread').textContent).toBe('reviews of landed work could not be read'));
  expect(screen.queryByText('Nothing open.')).toBeNull();
  cleanup();
  resetFleetPoller(); resetNotifyPoller();
  server();
  render(<InboxDrawer />);
  act(() => { window.dispatchEvent(new CustomEvent('compose:open-inbox', { cancelable: true })); });
  await screen.findByText('Nothing open.');
});

it('Day and both menus share one decision reading and never announce all clear on a failed source', async () => {
  server({ asksDown: true });
  const open = vi.fn();
  render(
    <RoomFrame activeView="day" shell={{ readingKey: 'desk', workspaceId: 'desk' }} onPage={open} onNavigate={() => {}}>
      <WhatLine />
    </RoomFrame>
  );
  await waitFor(() => expect(you()).toMatch(/decisions unavailable/i));
  expect(screen.getByTestId('what-count-you').getAttribute('data-known')).toBe('false');
  expect(screen.getByTestId('overview-nav-review').textContent).toMatch(/unavailable/i);
  fireEvent.click(screen.getByTestId('what-count-you'));
  expect(open).toHaveBeenCalledWith('review');
  fireEvent.click(screen.getByRole('button', { name: 'Navigation' }));
  await waitFor(() => expect(screen.getAllByTestId('overview-nav-review')).toHaveLength(2));
  for (const el of screen.getAllByTestId('overview-nav-review')) expect(el.textContent).toMatch(/unavailable/i);
});
