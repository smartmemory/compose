/**
 * COMP-COCKPIT-HEADER-COUNTERS-1: counters + agent pill in the top bar (counters and the sidebar's blocked list removed by COMP-UI-DROP-FIRST-1),
 * collapsible NEEDS ATTENTION in the left bar.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';

vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'a', root: '/w/a' }, loading: false, error: null }) }));
vi.mock('../../src/components/vision/useVisionStore.js', () => ({
  useVisionStore: (sel) => { const s = { activeBuild: null, gates: new Map(), items: new Map(), recentErrors: [], iterationStates: new Map() }; return typeof sel === 'function' ? sel(s) : s; },
}));

const { default: AttentionQueueSidebar } = await import('../../src/components/vision/AttentionQueueSidebar.jsx');
const { AgentStatusPill } = await import('../../src/components/cockpit/HeaderStatus.jsx');
const { default: WhatLine, countWords } = await import('../../src/components/cockpit/what/WhatLine.jsx');
const { WHAT_RULES, lastVisitKey, whatState, whatCounts, whatInputs, whatRule } = await import('../../src/components/cockpit/what/whatRules.js');
const { resetFleetPoller } = await import('../../src/lib/fleetPoller.js');
const { resetUnitIndex } = await import('../../src/lib/useUnitIndex.js');

const items = [
  { id: '1', type: 'feature', title: 'A', status: 'in_progress', group: 'G' },
  { id: '2', type: 'feature', title: 'B', status: 'blocked', group: 'G' },
  { id: '3', type: 'feature', title: 'C', status: 'planned', group: 'H' },
];
const gates = [{ id: 'g1', itemId: '3', status: 'pending', stepId: 'design' }];
const sidebarProps = {
  items, gates, onViewChange: vi.fn(), connected: true, hiddenGroups: new Set(), onToggleGroup: vi.fn(),
  visibleTracks: [], spawnedAgents: [], agentRelays: [], agentActivity: [], agentErrors: [], storageScope: 'proj-x',
};
const rowCount = () => screen.queryAllByTestId('attention-row').length;

beforeEach(() => { global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' })); localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// COMP-COCKPIT-WHAT-LINE-1 fixtures: an sm_status fleet body, a unit index, and the raw inputs the rule table reads.
const NOW = Date.parse('2026-10-31T12:00:00Z');
const hoursAgo = (h) => new Date(NOW - h * 3_600_000).toISOString();
const fleetBody = ({ busy = 0, jobs = 0, queue = 0 } = {}) => ({
  generated: '2026-10-31T11:58:00Z',
  sources: { sm_status: { value: {
    sessions: { value: Array.from({ length: 3 }, (_, i) => ({ name: `s${i}`, busy: i < busy })), error: null },
    jobs: { value: Array.from({ length: 4 }, (_, i) => ({ id: `j${i}`, alive: i < jobs })), error: null },
    queue: { value: Array.from({ length: queue }, (_, i) => ({ id: `q${i}` })), error: null },
  }, error: null, ts: 1, stale: false } },
});
const FLEET_DOWN = { generated: '2026-10-31T11:58:00Z', sources: { sm_status: { value: null, error: 'timed out', ts: 1, stale: false } } };
const JOBS_DOWN = { ...fleetBody(), sources: { sm_status: { value: { ...fleetBody().sources.sm_status.value, jobs: { value: null, error: 'timed out' } }, error: null, ts: 1, stale: false } } };
const indexOf = (units) => ({ units, asOf: '2026-10-31T11:55:00Z' });
const unit = (id, extra = {}) => ({ id, landedAt: null, waiting: null, ...extra });
const raw = (over) => ({ fleet: fleetBody(), agent: { status: 'idle' }, index: indexOf([]), now: NOW, lastVisitAt: null, ...over });
const routeFetch = (routes) => {
  global.fetch = vi.fn(async (url) => {
    const hit = Object.entries(routes).find(([p]) => String(url).startsWith(p));
    return { ok: true, status: 200, json: async () => (hit ? hit[1] : {}), text: async () => '' };
  });
};
const fleetBodyRows = (rows) => ({ ...fleetBody(), sources: { sm_status: { value: { ...fleetBody().sources.sm_status.value, queue: { value: rows, error: null } }, error: null } } });
const resetPollers = () => { resetFleetPoller(); resetUnitIndex(); };

const STATE_ROWS = [
  ['Unknown: sm_status down and no unit index', raw({ fleet: FLEET_DOWN, index: null }), 'Unknown'],
  ['Moving beats Working: a landing 1 h ago while a job runs', raw({ fleet: fleetBody({ jobs: 1 }), index: indexOf([unit('A', { landedAt: hoursAgo(1) })]) }), 'Moving'],
  ['Working, nothing landed: a busy session, last landing 3 h ago', raw({ fleet: fleetBody({ busy: 1 }), index: indexOf([unit('A', { landedAt: hoursAgo(3) })]) }), 'Working, nothing landed'],
  ['Working: only Compose\'s own agent is working', raw({ agent: { status: 'working', category: 'writing' } }), 'Working, nothing landed'],
  ['Stalled: nothing running, a unit waits on review', raw({ index: indexOf([unit('A', { waiting: 'review' })]) }), 'Stalled'],
  ['Stalled: nothing running, an owner question is open', raw({ fleet: fleetBody({ queue: 2 }) }), 'Stalled'],
  ['Idle, not Stalled: only decided and fyi rows are open (they never count)', raw({ fleet: fleetBodyRows([{ id: 'd', text: 'APPLIED: done' }, { id: 'f', text: 'FYI: note' }]) }), 'Idle'],
  ['Stalled: one security row is open', raw({ fleet: fleetBodyRows([{ id: 's', text: 'SECURITY: x' }]) }), 'Stalled'],
  ['Idle: nothing running, nothing waiting, last landing 3 h ago', raw({ index: indexOf([unit('A', { landedAt: hoursAgo(3) })]) }), 'Idle'],
  ['Unknown, not Idle: the index is down but sm_status answers quiet (UNKNOWN-FU-1: was Idle)', raw({ index: null }), 'Unknown'],
];

// COMP-COCKPIT-UNKNOWN-FU-1: unknown index (null) or unknown fleet x what else is known. A positive known signal still wins.
const UNKNOWN_ROWS = [
  ['unknown index, fleet quiet', raw({ index: null }), 'Unknown'],
  ['unknown index, agent running', raw({ index: null, agent: { status: 'working', category: 'writing' } }), 'Working'],
  ['unknown index, a job running', raw({ index: null, fleet: fleetBody({ jobs: 1 }) }), 'Working'],
  ['unknown index, owner ask open', raw({ index: null, fleet: fleetBody({ queue: 1 }) }), 'Stalled'],
  ['known index, a landing 1 h ago', raw({ index: indexOf([unit('A', { landedAt: hoursAgo(1) })]) }), 'Moving'],
  ['known index with a landing, fleet down', raw({ fleet: FLEET_DOWN, index: indexOf([unit('A', { landedAt: hoursAgo(1) })]) }), 'Moving'],
  ['known quiet index, fleet down (running and owner asks unknown)', raw({ fleet: FLEET_DOWN, index: indexOf([]) }), 'Unknown'],
  ['known index waiting on review, fleet down', raw({ fleet: FLEET_DOWN, index: indexOf([unit('A', { waiting: 'review' })]) }), 'Unknown'],
  ['known index waiting on review, sessions read, the jobs list failed', raw({ fleet: JOBS_DOWN, index: indexOf([unit('A', { waiting: 'review' })]) }), 'Unknown'],
  ['the jobs list failed while a session is busy', raw({ fleet: { ...JOBS_DOWN, sources: { sm_status: { ...JOBS_DOWN.sources.sm_status, value: { ...JOBS_DOWN.sources.sm_status.value, sessions: { value: [{ name: 's', busy: true }], error: null } } } } }, index: indexOf([unit('A', { waiting: 'review' })]) }), 'Working, nothing landed'],
  ['control: everything known and quiet', raw({ index: indexOf([]) }), 'Idle'],
];

// COMP-COCKPIT-UNKNOWN-FU-2: the words claim only what is known. [name, raw, id, exact label, exact hover text]
const RUN = "something is running (Compose's agent, a busy session or a live job)";
const WORDS_ROWS = [
  ['unknown index x agent running: no "nothing landed"', raw({ index: null, agent: { status: 'working', category: 'writing' } }), 'working', 'Working',
    `${RUN}; whether a unit landed in the last 2 hours is unknown because the unit index is incomplete or not loaded`],
  ['unknown fleet x waiting known: no "nothing is running"', raw({ fleet: null, index: indexOf([unit('A', { waiting: 'review' })]) }), 'unknown', 'Unknown',
    'no landing or running agent is known, and a source the answer needs is unknown (the fleet is unreadable, or the unit index is incomplete or not loaded)'],
  ['known index x busy session: the known wording, unchanged', raw({ fleet: fleetBody({ busy: 1 }), index: indexOf([unit('A', { landedAt: hoursAgo(3) })]) }), 'working', 'Working, nothing landed',
    `${RUN} and nothing landed in the last 2 hours`],
  ['known fleet x waiting known: the known wording, unchanged', raw({ index: indexOf([unit('A', { waiting: 'review' })]) }), 'stalled', 'Stalled',
    'nothing is running and at least one unit waits on a review or on you'],
];

const ROWS = [
  ['agent pill starts Idle and follows compose:agent-status', () => {
    render(<AgentStatusPill />);
    expect(screen.getByTestId('header-agent-status').textContent).toBe('Compose agent: Idle');
    act(() => { window.dispatchEvent(new CustomEvent('compose:agent-status', { detail: { status: 'working', category: 'writing' } })); });
    expect(screen.getByTestId('header-agent-status').textContent).toBe('Compose agent: Writing');
  }],
  ['WHAT_RULES first match per state: one row per state', () => {
    expect(WHAT_RULES.map((r) => r.state)).toEqual(['Unknown', 'Moving', 'Working, nothing landed', 'Stalled', 'Idle']);
    expect(STATE_ROWS.map(([name, r]) => [name, whatState(r)])).toEqual(STATE_ROWS.map(([name, , want]) => [name, want]));
  }],
  ['unknown inputs: no rule concludes from a null; Unknown names what is unknown', () => {
    expect(UNKNOWN_ROWS.map(([name, r]) => [name, whatState(r)])).toEqual(UNKNOWN_ROWS.map(([name, , want]) => [name, want]));
    const i = whatInputs(raw({ index: null }));
    expect([i.landedInWindow, i.waitingAny, i.isRunning]).toEqual([null, null, false]);
    expect(whatRule(raw({ index: null })).reason).toMatch(/unit index/);
    expect(whatRule(raw({ index: indexOf([]) })).reason).toBeUndefined();
    const k = whatInputs(raw({ index: indexOf([]) }));
    expect([k.landedInWindow, k.waitingAny, k.isRunning]).toEqual([false, false, false]);
  }],
  ['whatCounts: working sums sessions, jobs and the agent; unknown sources are null, never 0', () => {
    const lastVisitAt = NOW - 2 * 3_600_000;
    const index = indexOf([unit('A', { waiting: 'review' }), unit('B', { landedAt: hoursAgo(1) }), unit('C', { landedAt: hoursAgo(5) })]);
    expect(whatCounts(raw({ fleet: fleetBody({ busy: 2, jobs: 3, queue: 4 }), agent: { status: 'working', category: 'writing' }, index, lastVisitAt })))
      .toEqual({ working: 6, waitingReview: 1, waitingYou: 4, landedSinceVisit: 1 });
    const typed = [{ id: 'a', text: 'SECURITY: x' }, { id: 'b', text: 'QUESTION: y', red: false }, { id: 'c', text: 'APPLIED: z' }, { id: 'd', text: 'FYI: w' }];
    expect(whatCounts(raw({ fleet: fleetBodyRows(typed) })).waitingYou).toBe(2); // a decided and a fyi row are not counted
    expect(whatCounts(raw({ fleet: FLEET_DOWN, index: null, lastVisitAt })))
      .toEqual({ working: null, waitingReview: null, waitingYou: null, landedSinceVisit: null });
    expect(whatCounts(raw({ index, lastVisitAt: null })).landedSinceVisit).toBeNull();
  }],
  ['header pill: two labelled parts, no word hidden at any width', () => {
    resetPollers();
    routeFetch({ '/api/fleet': fleetBody({ busy: 2, jobs: 3 }) });
    render(<AgentStatusPill />);
    const pill = screen.getByTestId('header-agent-pill');
    expect(screen.getByTestId('header-agent-status').textContent).toBe('Compose agent: Idle');
    expect(screen.getByTestId('header-agent-status').getAttribute('aria-label')).toBe('Compose agent: Idle');
    expect(pill.querySelector('[class*="hidden"]')).toBeNull();
  }],
  ['header pill: sm_status down reads Fleet: unknown with no error text', async () => {
    resetPollers();
    routeFetch({ '/api/fleet': FLEET_DOWN });
    render(<AgentStatusPill />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('header-agent-fleet').textContent).toBe('Fleet: unknown'));
    expect(screen.getByTestId('header-agent-pill').textContent).not.toMatch(/timed out|error/i);
  }],
  ['unknown sources read as words in the what line (C6): never 0, never a bare "?", never an error string', async () => {
    resetPollers();
    routeFetch({ '/api/fleet': FLEET_DOWN, '/api/units/index': {} });
    render(<WhatLine onOpenFleet={vi.fn()} onNavigate={vi.fn()} />);
    expect(screen.getByTestId('what-line-skeleton')).toBeTruthy();
    await screen.findByTestId('what-line');
    expect(screen.getByTestId('what-state').textContent).toBe('Unknown');
    const counts = ['working', 'review', 'you', 'landed'].map((id) => screen.getByTestId(`what-count-${id}`).textContent);
    expect(counts).toEqual([
      'working: fleet not reachable, retrying', 'waiting on review: unit index not loaded, retrying',
      'waiting on you: owner queue not reachable, retrying', 'landed since your last visit: unit index not loaded, retrying',
    ]);
    expect(counts.join(' ')).not.toMatch(/\b0\b|error|timed out|\?/i);
    expect(screen.getByTestId('what-line').textContent).not.toContain('?');
    expect(screen.getByTestId('what-count-working').getAttribute('data-known')).toBe('false');
  }],
  ['a source that is not there is "not found", with no promise to try again', async () => {
    resetPollers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    routeFetch({
      '/api/fleet': { ...FLEET_DOWN, sources: { sm_status: { ...FLEET_DOWN.sources.sm_status, error: 'reader missing: sm_status.py' } } },
      '/api/units/index': { units: [], warnings: ['queues dir not found'] },
    });
    render(<WhatLine onOpenFleet={vi.fn()} onNavigate={vi.fn()} />);
    await screen.findByTestId('what-line');
    expect(['working', 'review', 'you', 'landed'].map((id) => screen.getByTestId(`what-count-${id}`).textContent)).toEqual([
      'working: fleet not found', 'waiting on review: unit index not found',
      'waiting on you: owner queue not found', 'landed since your last visit: unit index not found',
    ]);
  }],
  ['an incomplete unit index through the real poller: the status word is Unknown, never Idle, and says why', async () => {
    resetPollers();
    routeFetch({ '/api/fleet': fleetBody(), '/api/units/index': { units: [], error: 'queues dir unreadable (ENOTDIR)' } });
    render(<WhatLine onOpenFleet={vi.fn()} onNavigate={vi.fn()} />);
    await screen.findByTestId('what-line');
    expect(screen.getByTestId('what-state').textContent).not.toBe('Idle');
    expect(screen.getByTestId('what-state').textContent).toBe('Unknown');
    expect(screen.getByTestId('what-state').getAttribute('title')).toMatch(/unit index is incomplete/);
    expect(screen.getByTestId('what-count-review').getAttribute('data-known')).toBe('false');
  }],
  ['whatRule words: exact label and hover text per row, with a stable id apart from the label', () => {
    expect(WORDS_ROWS.map(([name, r]) => { const w = whatRule(r); return [name, w.id, w.state, w.when]; }))
      .toEqual(WORDS_ROWS.map(([name, , id, state, when]) => [name, id, state, when]));
    expect(WHAT_RULES.map((r) => r.id)).toEqual(['unknown', 'moving', 'working', 'stalled', 'idle']);
  }],
  ['an agent working while the unit index is incomplete (real pollers): the word is Working, never "nothing landed" (FU-1 review probe a)', async () => {
    resetPollers();
    routeFetch({ '/api/fleet': fleetBody(), '/api/units/index': { units: [], error: 'queues dir unreadable (ENOTDIR)' } });
    render(<WhatLine onOpenFleet={vi.fn()} onNavigate={vi.fn()} />);
    await screen.findByTestId('what-line');
    act(() => { window.dispatchEvent(new CustomEvent('compose:agent-status', { detail: { status: 'working', category: 'writing' } })); });
    expect(screen.getByTestId('what-state').textContent).toBe('Working');
    const cur = screen.getAllByTestId('what-rule').find((li) => li.getAttribute('data-current') === 'true');
    expect(cur.textContent).toContain('whether a unit landed in the last 2 hours is unknown because the unit index is incomplete or not loaded');
    expect(cur.textContent).not.toContain('nothing landed');
  }],
  ['an unknown count with an earlier reading shows that value and its age, muted (C6)', () => {
    const w = countWords({ n: null, label: 'waiting on you', why: 'owner queue not reachable, retrying', last: { n: 1, at: NOW - 4 * 60_000 }, now: NOW });
    expect([w.known, w.why]).toEqual([false, 'owner queue not reachable, retrying']);
    expect(w.text).toMatch(/^1 waiting on you, 4\s?m\w* ago$/);
    expect(countWords({ n: 0, label: 'working', why: 'x', last: null, now: NOW })).toEqual({ text: '0 working', known: true });
  }],
  ['the what line reads as one sentence and its hover marks the matching rule', async () => {
    resetPollers();
    localStorage.setItem(lastVisitKey('/w/a'), String(Date.now() - 3_600_000));
    routeFetch({ '/api/fleet': fleetBody({ busy: 2, jobs: 3, queue: 11 }), '/api/units/index': indexOf([unit('A', { waiting: 'review' })]) });
    render(<WhatLine onOpenFleet={vi.fn()} onNavigate={vi.fn()} />);
    const line = await screen.findByTestId('what-line');
    expect(screen.getByTestId('what-state').textContent).toBe('Working, nothing landed');
    expect(line).toBeTruthy();
    expect(screen.getByTestId('what-count-working').textContent).toBe('5 working');
    expect(screen.getByTestId('what-count-review').textContent).toBe('1 waiting on review');
    // C3: the owner count leads the line as a chip naming the first ask.
    expect(screen.getByTestId('what-count-you').textContent).toMatch(/^11 needs you/);
    expect(line.firstElementChild).toBe(screen.getByTestId('what-count-you'));
    expect(screen.getByTestId('what-count-landed').textContent).toBe('0 landed since your last visit');
    const rules = screen.getAllByTestId('what-rule');
    expect(rules.map((r) => r.getAttribute('data-current'))).toEqual(['false', 'false', 'true', 'false', 'false']);
  }],
  ['what line counts open their places: working and review, and landed go to Fleet and Process', async () => {
    resetPollers();
    localStorage.setItem(lastVisitKey('/w/a'), String(Date.now() - 3_600_000));
    routeFetch({ '/api/fleet': fleetBody({ busy: 1 }), '/api/units/index': indexOf([]) });
    const onOpenFleet = vi.fn();
    const onNavigate = vi.fn();
    render(<WhatLine onOpenFleet={onOpenFleet} onNavigate={onNavigate} />);
    await screen.findByTestId('what-line');
    fireEvent.click(screen.getByTestId('what-count-working'));
    fireEvent.click(screen.getByTestId('what-count-review'));
    fireEvent.click(screen.getByTestId('what-count-landed'));
    expect(onOpenFleet).toHaveBeenCalledTimes(1);
    expect(onNavigate.mock.calls).toEqual([['process'], ['process']]);
  }],
  ['waiting on you: compose:open-inbox first, the Fleet pane when nothing handles it', async () => {
    resetPollers();
    routeFetch({ '/api/fleet': fleetBody({ queue: 2 }), '/api/units/index': indexOf([]) });
    const onOpenFleet = vi.fn();
    render(<WhatLine onOpenFleet={onOpenFleet} onNavigate={vi.fn()} />);
    await screen.findByTestId('what-line');
    fireEvent.click(screen.getByTestId('what-count-you'));
    expect(onOpenFleet).toHaveBeenCalledTimes(1);
    const handled = (e) => e.preventDefault();
    window.addEventListener('compose:open-inbox', handled);
    fireEvent.click(screen.getByTestId('what-count-you'));
    window.removeEventListener('compose:open-inbox', handled);
    expect(onOpenFleet).toHaveBeenCalledTimes(1);
  }],
  ['last visit is written when the page hides, never on load', async () => {
    resetPollers();
    routeFetch({ '/api/fleet': fleetBody(), '/api/units/index': indexOf([]) });
    render(<WhatLine onOpenFleet={vi.fn()} onNavigate={vi.fn()} />);
    await screen.findByTestId('what-line');
    await act(async () => {}); // the line is drawn first and tells the visit what it shows a moment later
    expect(localStorage.getItem(lastVisitKey('/w/a'))).toBeNull();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    delete document.visibilityState;
    expect(Number(localStorage.getItem(lastVisitKey('/w/a')))).toBeGreaterThan(0);
  }],
  ['sidebar no longer carries the counters or the pill', () => {
    const { container } = render(<AttentionQueueSidebar {...sidebarProps} />);
    expect(container.querySelector('[data-testid="header-counters"]')).toBeNull();
    expect(container.textContent).not.toMatch(/\d+ items/);
    expect(container.textContent).not.toMatch(/\bIdle\b/);
  }],
  // COMP-UI-DROP-FIRST-1 item 1: the "Blocked features" list (Compose's own roadmap items) is gone from the sidebar;
  // the Roadmap view's filters list them. With blocked items and a pending gate in the props, no row renders.
  ['sidebar lists no Compose roadmap items, even with blocked items and gates', () => {
    const { container } = render(<AttentionQueueSidebar {...sidebarProps} />);
    expect(screen.queryByTestId('attention-toggle')).toBeNull();
    expect(rowCount()).toBe(0);
    expect(container.textContent).not.toMatch(/Blocked features/);
  }],
];

describe('header counters and attention collapse', () => {
  for (const [name, run] of ROWS) it(name, run);
});
