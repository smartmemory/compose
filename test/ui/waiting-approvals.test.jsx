/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (A08-F4): Day, Decisions and the Overview never say "nothing" while an approval or a review
 * waits. fetch is faked at the boundary only; the gates come through the real attention sink the header's alerts read.
 */
import React from 'react';
import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import { WorkspaceProvider } from '../../src/contexts/WorkspaceContext.jsx';
import { render as mount, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';

vi.mock('../../src/components/vision/useVisionStore.js', () => {
  const s = { activeBuild: null, otherBuilds: [], gates: new Map(), items: new Map(), recentErrors: [], resolveGate: null, iterationStates: new Map() };
  return { useVisionStore: (sel) => (typeof sel === 'function' ? sel(s) : s), builds: s };
});

const { resetFleetPoller } = await import('../../src/lib/fleetPoller.js');
const { resetUnitIndex } = await import('../../src/lib/useUnitIndex.js');
const { resetNotifyPoller } = await import('../../src/components/cockpit/notify/useNotifySources.js');
const { resetNotifyState } = await import('../../src/components/cockpit/notify/useNotifyState.js');
const { attentionSink } = await import('../../src/components/cockpit/subappHost.js');
const { STRATUM_LABEL } = await import('../../src/components/cockpit/notify/gatePublishers.js');
const { default: WhatLine } = await import('../../src/components/cockpit/what/WhatLine.jsx');
const { OPEN_ALERTS_EVENT, default: NotifyChip } = await import('../../src/components/cockpit/notify/NotifyChip.jsx');
const { publishComposeGates, scopedLastBuild, COMPOSE_SOURCE } = await import('../../src/components/cockpit/notify/gatePublishers.js');
const { default: NowDrawer } = await import('../../src/components/ribbon/now/NowDrawer.jsx');
const { default: InboxDrawer } = await import('../../src/components/cockpit/notify/InboxDrawer.jsx');
const { RoomFrame } = await import('../../src/overview/RoomFrame.jsx');
const { default: FirstScreen } = await import('../../src/components/first/FirstScreen.jsx');

const render = node => mount(<WorkspaceProvider>{node}</WorkspaceProvider>);
const up = (value) => ({ value, error: null });
const NOW = '2026-12-24T04:44:00Z';
const GATE = { approvalProject: { placement: 'here', kind: 'folder' }, project: { root: '/work/desk', name: 'desk' }, key: 'stratum-gate:run-1:review:1', kind: 'stratum-gate', severity: 'warn', title: 'Approve the export plan', sinceAt: NOW, sourceLabel: STRATUM_LABEL, runId: 'run-1', stepId: 'review' };
const REVIEW = { id: 'g1', lane: 'desk', overdue: true, ageMs: 90_000_000, rows: [1] };

function server({ workspaceAnswer, asksDown = false, inReview = [], reviewDown = false, queue = [], entries = {} } = {}) {
  const reply = (status, json) => ({ ok: status < 400, status, json: async () => json, text: async () => '' });
  vi.stubGlobal('fetch', async (url) => {
    const u = String(url);
    if (u === '/api/workspace') return workspaceAnswer ? workspaceAnswer(reply) : reply(200, { root: '/work/desk', id: 'desk' });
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

/**
 * One Compose approval as server/vision-routes.js `openGate` records it, opened before a newer unrelated build that
 * lib/build.js announced in the same project: the publisher keeps it out of the alerts, as an earlier approval.
 */
function publishEarlierApproval() {
  const item = { id: 'item-export', type: 'feature', title: 'Export plan', lifecycle: { featureCode: 'EXPORT-1' } };
  const gate = { id: 'flow-export:design_gate:1', flowId: 'flow-export', stepId: 'design_gate', round: 1, itemId: item.id,
    artifact: 'docs/features/EXPORT-1/design.md', options: null, fromPhase: 'explore_design', policyMode: 'gate', toPhase: 'blueprint',
    summary: null, comment: null, artifactSnapshot: null, status: 'pending', createdAt: '2026-12-20T09:00:00.000Z' };
  const build = { featureCode: 'OTHER-1', flowId: 'flow-other', mode: 'feature', status: 'complete', startedAt: '2026-12-23T09:00:00.000Z' };
  const lastBuild = scopedLastBuild({ activeBuild: build, activeBuildWorkspace: 'desk', buildHistory: [], buildHistoryWorkspace: 'desk' }, 'desk');
  publishComposeGates(attentionSink, { gates: [gate], items: [item], connected: true, scope: 'desk', lastBuild });
  unpublish.push(() => attentionSink.retire(COMPOSE_SOURCE));
}

// Day draws the line with its own landings, Dashboard with `separateLandings`.
for (const [page, props] of [['Day', {}], ['Dashboard', { separateLandings: true }]]) {
  it(`${page}: the count that names an earlier approval opens a list that holds it`, async () => {
    server();
    publishEarlierApproval();
    render(<><WhatLine {...props} onOpenFleet={() => {}} onNavigate={() => {}} /><NotifyChip chipless /></>);
    await waitFor(() => expect(you()).toMatch(/^1 needs you: .*Export plan/));
    fireEvent.click(screen.getByTestId('what-count-you'));
    const tray = screen.getByTestId('notify-tray');
    expect(tray.textContent).toContain('Export plan');
    expect(tray.textContent).not.toContain('Nothing open');
  });
}

const day = () => render(<WhatLine onOpenFleet={() => {}} onNavigate={() => {}} />);
const overview = (tab) => render(<FirstScreen search={`?view=first&tab=${tab}`} pollMs={0} />);
const you = () => screen.getByTestId('what-count-you').textContent;

it('Day counts an open gate and groups review follow-ups separately, both reachable in alerts', async () => {
  server({ inReview: [REVIEW] });
  publish([GATE]);
  const opened = vi.fn((e) => e.preventDefault());
  window.addEventListener(OPEN_ALERTS_EVENT, opened);
  day();
  await waitFor(() => expect(you()).toBe('1 needs you: Approve the export plan'));
  expect(screen.getByTestId('what-follow-ups').textContent).toBe('1 Cadence follow-up');
  fireEvent.click(screen.getByTestId('what-follow-ups'));
  expect(opened).toHaveBeenCalledTimes(1);
  opened.mockClear();
  expect(screen.getByTestId('what-line').textContent).not.toContain('Nothing needs you');
  expect(screen.getByTestId('what-state').textContent).toBe('Stalled');
  fireEvent.click(screen.getByTestId('what-count-you'));
  expect(opened).toHaveBeenCalledTimes(1);
  window.removeEventListener(OPEN_ALERTS_EVENT, opened);
});

it('beside a build that was cut off the line does not say nothing needs you, and opens where it goes on', async () => {
  const { builds } = await import('../../src/components/vision/useVisionStore.js');
  const go = vi.fn();
  builds.activeBuild = { featureCode: 'BUG-1', flowId: 'f1', mode: 'bug', status: 'interrupted' };
  try {
    server();
    render(<WhatLine onNavigate={go} />);
    const line = await screen.findByTestId('what-cut-off');
    expect(line.textContent).toBe('1 interrupted build waits for you');
    expect(screen.getByTestId('what-line').textContent).not.toMatch(/Nothing needs you|No personal decisions/);
    fireEvent.click(line);
    expect(go).toHaveBeenCalledWith('dashboard');
  } finally { builds.activeBuild = null; }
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
  expect(screen.getByTestId('what-reviews-unread').textContent).toBe('reviews of landed work could not be read');
});

it('the Overview counts them beside the decisions', async () => {
  server({ inReview: [REVIEW] });
  publish([GATE]);
  overview('home');
  await screen.findByText(/1 approval waiting, 1 Cadence follow-up/);
  expect(screen.getByTestId('overview-nav-review').textContent).toBe('Decisions waiting 1');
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

it('the waiting list counts the personal approval separately and accounts for both waiting items', async () => {
  server({ inReview: [REVIEW] });
  publish([GATE]);
  const opened = vi.fn((e) => e.preventDefault());
  window.addEventListener(OPEN_ALERTS_EVENT, opened);
  const closed = vi.fn();
  waitingList(closed);
  await waitFor(() => expect(screen.getByTestId('now-group-you').textContent).toContain('Waiting on you (1)'));
  expect(screen.getByTestId('now-group-you').textContent).toContain('Approve the export plan');
  expect(screen.getByTestId('now-group-you').textContent).not.toContain('Post-land review');
  const group = screen.getByTestId('now-group-follow-ups');
  expect(group.textContent).toContain('Cadence follow-ups (1)');
  expect(group.textContent).toContain('Post-land review over 24 h: desk');
  expect(screen.getByTestId('now-title').textContent).toBe('2 waiting');
  expect(screen.getByTestId('now-subline').textContent).toBe('review 0, you 1, Cadence 1');
  fireEvent.click(screen.getByTestId('now-approvals-open'));
  expect(closed).toHaveBeenCalledTimes(1);
  expect(opened).toHaveBeenCalledTimes(1);
  window.removeEventListener(OPEN_ALERTS_EVENT, opened);
});

it('the waiting list names a source it could not read and never says "None" then', async () => {
  server({ reviewDown: true });
  waitingList();
  await waitFor(() => expect(screen.getByTestId('now-reviews-unread').textContent).toBe('reviews of landed work could not be read'));
  expect(screen.getByTestId('now-group-follow-ups').textContent).toContain('Cadence follow-ups (?)');
  expect(screen.getByTestId('now-group-follow-ups').textContent).not.toContain('None');
  expect(screen.getByTestId('now-group-you').textContent).toContain('Waiting on you (0)');
  expect(screen.getByTestId('now-title').textContent).toContain('unknown');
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
  await waitFor(() => expect(screen.getByTestId('inbox-approvals').textContent).toBe('1 approval also waits on you. Open alerts'));
  expect(screen.getByTestId('inbox-follow-ups').textContent).toBe('1 Cadence follow-up. Open alerts');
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


it('keeps 24 Cadence follow-ups off the main decision badge and exposes every individual record', async () => {
  const rows = Array.from({ length: 24 }, (_, i) => ({ ...REVIEW, id: 'group-' + (i + 1) }));
  server({ inReview: rows });
  publish([GATE]);
  overview('review');
  const list = await screen.findByTestId('overview-approvals');
  await waitFor(() => expect(list.querySelectorAll('article')).toHaveLength(25));
  expect(screen.getByTestId('overview-nav-review').textContent).toBe('Decisions waiting 1');
  const group = list.querySelector('details');
  expect(group.open).toBe(false);
  expect(group.querySelector('summary').textContent).toContain('24 Cadence follow-ups');
  expect(group.textContent).not.toContain(GATE.title);
  expect(group.querySelectorAll('article')).toHaveLength(24);
  fireEvent.click(group.querySelector('summary'));
  expect(group.open).toBe(true);
  expect(new Set([...group.querySelectorAll('article')].map(a => a.textContent)).size).toBe(24);
  expect(group.textContent).toContain('group-24');
});

it('follows the same personal count in the room sidebar and compact menu', async () => {
  server({ inReview: [REVIEW] });
  publish([GATE]);
  render(<RoomFrame activeView="day" shell={{ readingKey: 'desk', workspaceId: 'desk' }} onPage={() => {}} onNavigate={() => {}}>
    <WhatLine />
  </RoomFrame>);
  await screen.findByTestId('what-follow-ups');
  fireEvent.click(screen.getByRole('button', { name: 'Navigation' }));
  await waitFor(() => expect(screen.getAllByTestId('overview-nav-review')).toHaveLength(2));
  for (const el of screen.getAllByTestId('overview-nav-review')) expect(el.querySelector('b').textContent).toBe('1');
});

it('a review by itself leaves the badge clear and the follow-up visible', async () => {
  server({ inReview: [REVIEW] });
  overview('review');
  const list = await screen.findByTestId('overview-approvals');
  expect(list.querySelector('summary').textContent).toContain('1 Cadence follow-up');
  expect(screen.getByTestId('overview-nav-review').textContent).toBe('Decisions');
  expect(screen.queryByText('Nothing waits on you.')).toBeNull();
});

it('keeps approvals from other and unverified projects reachable without claiming them as personal', async () => {
  server({ inReview: [REVIEW] });
  const other = { ...GATE, approvalProject: { placement: 'elsewhere', kind: 'folder' }, title: 'Other desk', project: { root: '/elsewhere/desk', name: 'desk' }, runId: 'other', key: 'stratum-gate:other:a:1' };
  const unplaced = { ...GATE, approvalProject: undefined, title: 'Which desk?', project: null, runId: 'unknown', key: 'stratum-gate:unknown:a:1' };
  publish([other, GATE, unplaced]);
  render(<FirstScreen search="?view=first&tab=review" onNavigate={() => {}} pollMs={0} />);
  const list = await screen.findByTestId('overview-approvals');
  await waitFor(() => expect(screen.getByTestId('overview-nav-review').textContent).toBe('Decisions waiting 1'));
  expect(list.querySelectorAll(':scope > article')).toHaveLength(1);
  expect(list.querySelector(':scope > article').textContent).toContain(GATE.title);
  expect(list.querySelector('.cadence-follow-ups').textContent).toContain('1 Cadence follow-up');
  const grouped = list.querySelector('.other-approvals');
  expect(grouped.querySelector('summary').textContent).toMatch(/2 other approvals.*1 elsewhere.*1 unverified/);
  fireEvent.click(grouped.querySelector('summary'));
  expect(grouped.open).toBe(true);
  expect(grouped.textContent).toContain(other.title);
  expect(grouped.textContent).toContain(unplaced.title);
  expect([...grouped.querySelectorAll('button')].filter(b => b.textContent.includes('Review in Stratum'))).toHaveLength(2);
});

it('shows unplaced approvals separately on Day and in Now without declaring the project stalled', async () => {
  server();
  publish([{...GATE, project: undefined, approvalProject: undefined}]);
  day();
  waitingList();
  await waitFor(() => expect(you()).toBe('No personal decisions'));
  expect(screen.getByTestId('what-other-approvals').textContent).toBe('1 other approval');
  expect(screen.getByTestId('what-state').textContent).not.toBe('Stalled');
  expect(screen.getByTestId('now-group-other').textContent).toContain('Other approvals (1)');
  expect(screen.getByTestId('now-group-you').textContent).toContain('Waiting on you (0)');
});

it('opens a named unit in the review’s exact lane and keeps an ambiguous record readable', async () => {
  const { NavigationContext } = await import('../../src/lib/navigation.jsx');
  const openRoom = vi.fn();
  server({ inReview: [{ ...REVIEW, rows: ['UNIT-1@2026-10-31', 'UNIT-2 (old)@2026-10-01'] }] });
  render(<NavigationContext.Provider value={{ openRoom }}>
    <FirstScreen search="?view=first&tab=review" pollMs={0} />
  </NavigationContext.Provider>);
  const list = await screen.findByTestId('overview-approvals');
  fireEvent.click(list.querySelector('summary'));
  fireEvent.click(screen.getByRole('button', { name: /UNIT-1.*2026-10-31/ }));
  expect(openRoom).toHaveBeenCalledWith('cadence', { kind: 'unit', id: 'UNIT-1', lane: 'desk' });
  expect(list.textContent).toContain('UNIT-2 (old)@2026-10-01');
  expect(screen.queryByRole('button', { name: /UNIT-2/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Review in Cadence' }));
  expect(openRoom).toHaveBeenLastCalledWith('cadence', { kind: 'lane', lane: 'desk' });
});

it('keeps the badge partial until the open project is known and recovers without switching pages', async () => {
  let count = 0;
  server({ workspaceAnswer: reply => ++count === 1 ? reply(503, {}) : reply(200, { id: 'desk', root: '/work/desk' }) });
  publish([{ ...GATE, project: { root: '/private/copy' }, approvalProject: { placement: 'here', kind: 'build' } }]);
  overview('review');
  const notice = await screen.findByTestId('overview-approvals-unread');
  expect(notice.textContent).toContain('The open project could not be read');
  expect(screen.getByTestId('overview-nav-review').textContent).toMatch(/unavailable/i);
  expect(document.querySelector('.other-approvals')).toBeNull();
  expect(screen.getByTestId('overview-approvals').textContent).toContain(GATE.title);
  expect(screen.queryByText('Private build for this project')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check project again' }));
  expect(await screen.findByText('Private build for this project')).toBeTruthy();
  await waitFor(() => expect(screen.getByTestId('overview-nav-review').textContent).toBe('Decisions waiting 1'));
  expect(screen.queryByTestId('overview-approvals-unread')).toBeNull();
});

it('explains other approvals across Day, the inbox and Decisions without an all-clear', async () => {
  server();
  publish([{ ...GATE, approvalProject: { placement: 'elsewhere', kind: 'folder' }, project: { name: 'desk', root: '/else/desk' } }]);
  day();
  render(<InboxDrawer />);
  await waitFor(() => expect(screen.getByTestId('what-state').textContent).toBe('Other approvals waiting'));
  fireEvent.click(screen.getByTestId('what-count-you'));
  expect((await screen.findByTestId('inbox-other')).textContent).toContain('1 other approval');
  expect(screen.queryByText('Nothing open.')).toBeNull();
  cleanup();
  overview('review');
  const list = await screen.findByTestId('overview-approvals');
  const group = list.querySelector('.other-approvals');
  fireEvent.click(group.querySelector('summary'));
  expect(group.textContent).toContain('These runs still need an answer');
  expect(group.textContent).toContain('Different folder');
  expect(group.textContent).not.toContain('Another project');
  expect(screen.queryByText('Nothing waits on you.')).toBeNull();
});

it('a missing review feed shows its warning without an empty approval list', async () => {
  server({ reviewDown: true });
  overview('review');
  expect(await screen.findByText('Reviews of landed work could not be read.')).toBeTruthy();
  expect(screen.queryByTestId('overview-approvals')).toBeNull();
  expect(screen.queryByText('Nothing waits on you.')).toBeNull();
});
