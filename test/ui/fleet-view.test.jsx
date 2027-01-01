/**
 * COMP-COCKPIT-12: Fleet view (Sessions tab), Ops strip pills and mobile Status tab against the REAL
 * GET /api/fleet route. The readers are the fixture scripts in test/fixtures/fleet, selected by the
 * COMPOSE_FLEET_* path overrides; the Cadence handler is the sibling's own (on its fixture roots) when the
 * sibling exists, all in test/fixtures/fleet/serve.mjs (its own Node process, since vitest cannot import the
 * sibling handler). fetch is only re-pointed from the page's relative URL to that loopback server.
 */
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, configure } from '@testing-library/react';
// Async waits default to 1000 ms; a loaded full-suite run needs longer (push18 flake). Same assertions, wider wait.
configure({ asyncUtilTimeout: 5000 });
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeRecordSandbox } from '../helpers/record-sandbox.js';
import { blockerReasons, proposedLine } from '../../src/components/cockpit/fleetLogic.js';
import { requestRoomFocus } from '../../src/components/cockpit/roomFocus.js';
import { unitLabel } from '../../src/lib/unitLabel.js';
import { explain } from '../../src/lib/glossary.js';
import { resetUnitIndex } from '../../src/lib/useUnitIndex.js';
import { FLEET_POLL_MS, resetFleetPoller, subscribeFleet } from '../../src/lib/fleetPoller.js';

vi.mock('../../src/components/vision/useVisionStore.js', () => {
  const s = { activeBuild: null, gates: new Map(), items: new Map(), recentErrors: [], resolveGate: null, iterationStates: new Map() };
  return { useVisionStore: (sel) => (typeof sel === 'function' ? sel(s) : s) };
});

const { default: SessionsView } = await import('../../src/components/vision/SessionsView.jsx');
const { default: OpsStrip } = await import('../../src/components/cockpit/OpsStrip.jsx');
const { default: StatusTab } = await import('../../src/mobile/tabs/StatusTab.jsx');
const { default: BottomNav } = await import('../../src/mobile/components/BottomNav.jsx');

const FIX = join(process.cwd(), 'test', 'fixtures', 'fleet'); // vitest runs from the repo root; jsdom's import.meta.url is not a file URL
const realFetch = globalThis.fetch;

/** The server's whole environment: made-up readers and records, copied or named inside one folder this file makes. */
function fixtureEnv(box, overrides = {}) {
  const at = (...parts) => join(box.root, ...parts);
  for (const dir of ['home', 'project']) mkdirSync(at(dir), { recursive: true });
  for (const name of ['sm-status.mjs', 'sm-status.json', 'stratum.mjs', 'shadow.jsonl']) cpSync(join(FIX, name), at('readers', name));
  return {
    PATH: process.env.PATH,
    ...(process.env.COMPOSE_CADENCE_UI_DIR && { COMPOSE_CADENCE_UI_DIR: process.env.COMPOSE_CADENCE_UI_DIR }),
    FLEET_FIXTURE_ROOT: box.root,
    HOME: at('home'),
    COMPOSE_TARGET: at('project'),
    COMPOSE_FLEET_PYTHON: process.execPath,
    COMPOSE_FLEET_SM_STATUS: at('readers', 'sm-status.mjs'),
    COMPOSE_FLEET_STRATUM_BIN: at('readers', 'stratum.mjs'),
    COMPOSE_FLEET_CADENCE_SHADOW: at('readers', 'shadow.jsonl'),
    COMPOSE_FLEET_CADENCE_SNAPSHOT: at('home', 'snapshot.json'),
    COMPOSE_FLEET_OWNER_QUEUE: at('home', 'owner_queue.py'),
    COMPOSE_FLEET_DETACHED_DIR: at('home', 'detached'),
    COMPOSE_FLEET_JOBS_DIR: at('home', 'jobs'),
    COMPOSE_FLEET_WORKTREES_DIR: at('home', 'job-worktrees'),
    ...overrides,
  };
}

/** Start test/fixtures/fleet/serve.mjs (real route, real Cadence handler) and wait for its port. */
async function startServer(env, { cadence = true } = {}) {
  const child = spawn(process.execPath, [join(FIX, 'serve.mjs')], {
    env: { ...env, ...(cadence ? {} : { FLEET_FIXTURE_NO_CADENCE: '1' }) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', (d) => { errors += d; process.stderr.write(d); });
  const line = await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (d) => { out += d; if (out.includes('\n')) resolve(out); });
    child.on('close', (code) => reject(new Error(`serve.mjs exited ${code}: ${errors.trim()}`)));
  });
  const [, port, withCadence] = line.match(/PORT (\d+) CADENCE (\d)/);
  return { stop: () => { child.stdin.end(); child.kill(); }, base: `http://127.0.0.1:${port}`, cadence: withCadence === '1' };
}

const NO_CADENCE = () => Promise.resolve(new Response(JSON.stringify({ available: false }), { status: 404, headers: { 'content-type': 'application/json' } }));

// COMP-UI-LINKS-1: these pin the no-Cadence build's Fleet (the cards from GET /api/fleet), so Cadence availability answers no. With
// Cadence available the pane is built from Cadence's parts instead (comp-ui-links.test.jsx).
function pointFetchAt(base, route = () => null) {
  vi.stubGlobal('fetch', (url, opts) => (String(url).includes('/api/cadence-ui/available')
    ? NO_CADENCE()
    : route(String(url)) ?? realFetch(new URL(String(url), base), opts)));
}

describe('the fixture server reads only the folder the test made', () => {
  const box = makeRecordSandbox('fleet-refusal-');
  afterAll(() => box.remove());

  it('refuses a missing variable or a path outside the folder, and says which', async () => {
    const without = (name) => { const env = fixtureEnv(box); delete env[name]; return env; };
    for (const name of ['HOME', 'COMPOSE_TARGET', 'COMPOSE_FLEET_JOBS_DIR', 'COMPOSE_FLEET_SM_STATUS']) {
      await expect(startServer(without(name))).rejects.toThrow(`${name} is not set`);
    }
    await expect(startServer(without('FLEET_FIXTURE_ROOT'))).rejects.toThrow('no sandbox folder is named');
    await expect(startServer(fixtureEnv(box, { HOME: join(box.root, '..') }))).rejects.toThrow('HOME is not inside the folder the test made');
  }, 60_000);
});

describe('Fleet UI on the real route (fixture readers)', () => {
  const box = makeRecordSandbox('fleet-view-');
  let srv;
  beforeAll(async () => { srv = await startServer(fixtureEnv(box)); });
  afterAll(() => { srv?.stop(); box.remove(); });
  beforeEach(() => { resetFleetPoller(); pointFetchAt(srv.base); });
  afterEach(() => vi.unstubAllGlobals());

  it('Sessions tab Fleet pane shows every panel, thresholds, Stratum liveness and a per-source unavailable card', async () => {
    let pane = 'sessions';
    const { rerender } = render(<SessionsView sessions={[]} pane={pane} onPaneChange={(p) => { pane = p; }} />);
    fireEvent.click(await screen.findByTestId('sessions-pane-fleet'));
    rerender(<SessionsView sessions={[]} pane={pane} onPaneChange={(p) => { pane = p; }} />);
    await screen.findByTestId('fleet-view', {}, { timeout: 10_000 });
    await screen.findByText('Pick the rollout order for the fixture unit', {}, { timeout: 10_000 });
    const ctx = screen.getAllByTestId('fleet-session-row').map((r) => r.querySelector('[data-ctx]').getAttribute('data-ctx'));
    expect(ctx).toEqual(['red', 'yellow', 'ok']);
    const from = screen.getAllByTestId('fleet-job-row').map((r) => r.querySelector('[data-alive-from]').getAttribute('data-alive-from'));
    expect(from).toEqual(['sm_status', 'stratum', 'stratum']);
    expect(screen.getByTestId('fleet-stratum').textContent).toContain('1 / 16');
    expect(screen.getByTestId('fleet-unavailable-spend').textContent).toBe('The spending was not found.');
    expect(screen.getByTestId('fleet-disk').textContent).toContain('80 GB free');
    expect(screen.getByTestId('fleet-ledger').textContent).toContain('fixture ledger line two');
    expect(screen.getByTestId('fleet-partial-ledger').textContent).toBe('The ledger could only be read in part. The rows shown are a lower bound.');
    expect(document.body.textContent).not.toContain('must not leak');
    if (srv.cadence) {
      expect(screen.getByTestId('fleet-proposed').textContent).toBe('Cadence would start: forge/FIXTURE-1 · top blockers: parked-until 153, no-brief 125, held 49, claimed 22');
    } else {
      expect(screen.queryByTestId('fleet-cadence')).toBeNull();
    }
    expect(screen.getByTestId('fleet-view').querySelectorAll('button, a, input')).toHaveLength(0); // read-only: no actions
    expect(screen.getAllByRole('tab').map((b) => b.textContent)).toEqual(['Compose agent sessions', 'Fleet']);
  }, 20_000);

  it('RULE-PLAIN: open-job and ready rows print the plain title first, the code after, and say when none is recorded', async () => {
    const index = {
      units: [
        { id: 'job-alive', lane: 'forge', title: 'Keep the fixture job alive', titleSource: 'goal' },
        { id: 'job-dead', lane: 'forge', title: null, titleSource: 'none' },
        { id: 'FIXTURE-READY-1', lane: '2.0', title: 'The fixture unit', titleSource: 'stamp' },
      ],
      glossary: {},
    };
    resetUnitIndex();
    pointFetchAt(srv.base, (url) => (url.startsWith('/api/units/index') ? Promise.resolve({ ok: true, json: async () => index }) : null));
    let pane = 'sessions';
    const { rerender } = render(<SessionsView sessions={[]} pane={pane} onPaneChange={(p) => { pane = p; }} />);
    fireEvent.click(await screen.findByTestId('sessions-pane-fleet'));
    rerender(<SessionsView sessions={[]} pane={pane} onPaneChange={(p) => { pane = p; }} />);
    await screen.findByText('Keep the fixture job alive', {}, { timeout: 10_000 });
    const jobs = screen.getAllByTestId('fleet-job-row').map((r) => r.querySelector('[data-testid="unit-name"]'));
    const byText = Object.fromEntries(jobs.map((n) => [n.textContent, n]));
    expect(Object.keys(byText).sort()).toEqual(['Keep the fixture job alive · job-alive', 'job-dead · no title recorded', 'job-nopid · no title recorded']);
    expect(byText['Keep the fixture job alive · job-alive'].getAttribute('title')).toContain('from its goal');
    if (srv.cadence) {
      const ready = await screen.findAllByTestId('fleet-ready-row');
      expect(ready[0].textContent).toContain('The fixture unit · FIXTURE-READY-1');
    }
  }, 20_000);

  it('opens a specific Fleet warning with the keyboard and Escape returns to the source', async () => {
    render(<><SessionsView sessions={[]} pane="fleet" onPaneChange={() => {}} /><OpsStrip onOpenFleet={focus => requestRoomFocus('fleet', focus)} /></>);
    for (const [label, source] of [['disk 80 GB free', 'Disk space'], ['1 session >250K', 'Session context']]) {
      const trigger = (await screen.findByText(label, {}, { timeout: 10_000 })).closest('[role="button"]');
      fireEvent.keyDown(trigger, { key: ' ' });
      const region = await screen.findByTestId('fleet-warning');
      expect(region.textContent).toContain(source);
      expect(region.textContent).toContain(source === 'Disk space' ? 'warning below' : 'context tokens');
      expect(document.activeElement).toBe(region);
      fireEvent.keyDown(region, { key: 'Escape' });
      expect(screen.queryByTestId('fleet-warning')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    }
  }, 20_000);

  it('Ops strip shows the two pills (no owner-question pill, N1) and a click opens the Fleet view', async () => {
    const onOpenFleet = vi.fn();
    render(<OpsStrip activeView="dashboard" onOpenFleet={onOpenFleet} />);
    const ctx = await screen.findByText('1 session >250K', {}, { timeout: 10_000 });
    expect(screen.queryByText(/owner question/)).toBeNull(); // COMP-UI-GATES-IN-DRAWER-1: the WHAT line holds that number
    expect(screen.getByText('disk 80 GB free')).toBeTruthy();
    fireEvent.click(ctx);
    expect(onOpenFleet).toHaveBeenCalledTimes(1);
  }, 20_000);

  it('mobile Status tab stacks the cards owner questions first, with no actions', async () => {
    render(<StatusTab />);
    await screen.findByTestId('fleet-owner', {}, { timeout: 10_000 });
    const ids = [...document.querySelectorAll('[data-testid^="fleet-"]')]
      .map((n) => n.getAttribute('data-testid'))
      .filter((id) => /^fleet-(owner|sessions|jobs|stratum|disk|spend|ceiling|cadence|ledger)$/.test(id));
    expect(ids[0]).toBe('fleet-owner');
    expect(ids.slice(1, 3)).toEqual(['fleet-sessions', 'fleet-jobs']);
    expect(ids.at(-1)).toBe('fleet-ledger');
    expect(screen.getByTestId('fleet-unavailable-spend')).toBeTruthy();
    expect(screen.getByTestId('mobile-tab-status').querySelectorAll('button')).toHaveLength(0);
    render(<BottomNav active="status" onSelect={() => {}} />);
    expect(screen.getByTestId('mobile-nav-status').getAttribute('aria-pressed')).toBe('true');
  }, 20_000);
});

describe('Fleet UI: reader warnings (COMP-COCKPIT-12-FU-1 M2)', () => {
  const box = makeRecordSandbox('fleet-warn-');
  let srv;
  beforeAll(async () => { srv = await startServer(fixtureEnv(box, { FLEET_FIXTURE_SM: 'warn' })); });
  afterAll(() => { srv?.stop(); box.remove(); });
  beforeEach(() => { resetFleetPoller(); pointFetchAt(srv.base); });
  afterEach(() => vi.unstubAllGlobals());

  it('a panel with rows, no error and warnings says it may be incomplete', async () => {
    let pane = 'sessions';
    const { rerender } = render(<SessionsView sessions={[]} pane={pane} onPaneChange={(p) => { pane = p; }} />);
    fireEvent.click(await screen.findByTestId('sessions-pane-fleet'));
    rerender(<SessionsView sessions={[]} pane={pane} onPaneChange={(p) => { pane = p; }} />);
    const note = await screen.findByTestId('fleet-warnings-owner', {}, { timeout: 10_000 });
    expect(note.textContent).toBe("The owner's queue could only be read in part. Rows may be missing. (5 notices)");
    expect(screen.queryByTestId('fleet-partial-owner')).toBeNull();
    expect(screen.queryByTestId('fleet-warnings-ledger')).toBeNull();
  }, 20_000);
});

describe('Fleet UI with every reader down', () => {
  const box = makeRecordSandbox('fleet-down-');
  let srv;
  beforeAll(async () => {
    const gone = (name) => join(box.root, 'nonexistent', name);
    srv = await startServer(fixtureEnv(box, { COMPOSE_FLEET_PYTHON: gone('python3'), COMPOSE_FLEET_STRATUM_BIN: gone('stratum') }), { cadence: false });
  });
  afterAll(() => { srv?.stop(); box.remove(); });
  beforeEach(() => { resetFleetPoller(); pointFetchAt(srv.base); });
  afterEach(() => vi.unstubAllGlobals());

  it('hides the Fleet pane switch, the pills and the mobile cards', async () => {
    render(<SessionsView sessions={[]} />);
    await waitFor(() => expect(screen.queryByTestId('sessions-pane-fleet')).toBeNull(), { timeout: 10_000 });
    expect(screen.getByText('No sessions')).toBeTruthy();
    const { container } = render(<OpsStrip activeView="dashboard" onOpenFleet={() => {}} />);
    await waitFor(() => expect(container.querySelector('.ops-strip')).toBeNull());
    render(<StatusTab />);
    expect((await screen.findByTestId('mobile-status-empty')).textContent).toMatch(/Open Builds .* and Agents/);
    expect(document.querySelector('[data-testid^="fleet-owner"]')).toBeNull();
  }, 20_000);
});

describe('fleet poller', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('pauses while the tab is hidden and fetches at once when shown again', async () => {
    vi.useFakeTimers();
    resetFleetPoller();
    const calls = [];
    vi.stubGlobal('fetch', async (url) => { calls.push(String(url)); return { ok: true, json: async () => ({ sources: {} }) }; });
    let visibility = 'visible';
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    const stop = subscribeFleet(() => {});
    const stop2 = subscribeFleet(() => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(FLEET_POLL_MS * 2); });
    expect(calls).toHaveLength(3); // one at subscribe (shared by both subscribers) + two intervals
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => { await vi.advanceTimersByTimeAsync(FLEET_POLL_MS * 4); });
    expect(calls).toHaveLength(3);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(calls).toHaveLength(4);
    stop(); stop2();
    await act(async () => { await vi.advanceTimersByTimeAsync(FLEET_POLL_MS * 4); });
    expect(calls).toHaveLength(4);
    expect(calls.every((u) => u === '/api/fleet')).toBe(true);
    spy.mockRestore();
  });
});

// Cadence "proposed" line (forge-main/cadence-main addendum 2026-10-30): the three line states
// (nothing proposed, proposed with blockers, proposed at wall) plus the edges. [name, cadence value, expected line]
const PROPOSED_ROWS = [
  ['nothing proposed, top 4 blockers', { readiness: { byRule: { 'parked-until': 153, 'no-brief': 123, held: 49, claimed: 23, other: 2 } }, wouldLaunch: { value: { units: [], at_wall: '' } } },
    'Cadence would start: none · top blockers: parked-until 153, no-brief 123, held 49, claimed 23'],
  ['proposed with blockers', { readiness: { byRule: { held: 3, 'no-brief': 5 } }, wouldLaunch: { value: { units: ['forge/A-1', 'wiki/B-2'], at_wall: '' } } },
    'Cadence would start: forge/A-1, wiki/B-2 · top blockers: no-brief 5, held 3'],
  ['proposed at wall (at_wall empties the list)', { readiness: { byRule: { held: 3 } }, wouldLaunch: { value: { units: [], at_wall: 'fleet cap 8/8' } } },
    'Cadence would start: none · top blockers: held 3 · held: fleet cap 8/8'],
  ['no readiness and no shadow line', { readiness: null, wouldLaunch: { value: null, error: 'shadow log: ENOENT' } },
    'Cadence would start: none'],
];

// Ready-row blocker reasons: [name, belt unit, expected text]
const REASON_ROWS = [
  ['every blockers entry', { blockers: ['no-brief', 'held'], blocker: 'no-brief', decision: 'blocked' }, 'no-brief, held'],
  ['single blocker when blockers is empty', { blockers: [], blocker: 'parked-until', decision: 'blocked' }, 'parked-until'],
  ['verdict when unblocked', { blockers: [], blocker: null, decision: 'launchable' }, 'launchable'],
];

describe('Cadence proposed line', () => {
  it('is one line in every state, never an empty panel', () => {
    for (const [name, cadence, line] of PROPOSED_ROWS) expect(proposedLine(cadence), name).toBe(line);
  });
  it('ready rows carry their blocker reasons', () => {
    for (const [name, unit, text] of REASON_ROWS) expect(blockerReasons(unit), name).toBe(text);
  });
});

// unitLabel / explain: [name, id, lane, index, expected label, expected sentence]
const IDX = {
  units: [
    { id: 'A-1', lane: 'main', title: 'From a stamp', titleSource: 'stamp' },
    { id: 'A-2', lane: 'main', title: 'From a goal', titleSource: 'goal' },
    { id: 'U0b', lane: '2.0', title: 'Lane glossary text', titleSource: 'glossary' },
    { id: 'A-4', lane: 'ops', title: 'From a brief', titleSource: 'brief' },
    { id: 'A-5', lane: 'ops', title: null, titleSource: 'none' },
  ],
  glossary: { '2.0': { U0b: 'Lane glossary text' } },
};
const LABEL_ROWS = [
  ['stamp title', 'A-1', 'main', IDX, { title: 'From a stamp', code: 'A-1', source: 'stamp' }, null],
  ['goal title', 'A-2', 'main', IDX, { title: 'From a goal', code: 'A-2', source: 'goal' }, null],
  ['glossary title and sentence', 'U0b', '2.0', IDX, { title: 'Lane glossary text', code: 'U0b', source: 'glossary' }, 'Lane glossary text'],
  ['brief title', 'A-4', 'ops', IDX, { title: 'From a brief', code: 'A-4', source: 'brief' }, null],
  ['lane-qualified id', 'ops/A-4', undefined, IDX, { title: 'From a brief', code: 'A-4', source: 'brief' }, null],
  ['none: a known hole', 'A-5', 'ops', IDX, { title: null, code: 'A-5', source: 'none' }, null],
  ['none: an unknown unit', 'Z-9', undefined, IDX, { title: null, code: 'Z-9', source: 'none' }, null],
  ['loading: no index yet', 'A-1', 'main', null, { title: null, code: 'A-1', source: 'loading' }, null],
  ['cockpit term when the index has none', 'gate', undefined, IDX, { title: null, code: 'gate', source: 'none' }, 'The automatic checks a unit must pass before it can land.'],
];

describe('unitLabel and explain', () => {
  it('resolve each title source, the holes and loading', () => {
    for (const [name, id, lane, index, label, sentence] of LABEL_ROWS) {
      expect(unitLabel(id, index, lane), name).toEqual(label);
      expect(explain(label.code, lane, index), name).toBe(sentence);
    }
  });
});

// COMP-COCKPIT-NOTIFY-CHIP-1: the alert chip, its tray and the security banner, from sources Compose already reads.
const { collect, chipState, bannerText, tagOf } = await import('../../src/components/cockpit/notify/notifyLogic.js');
const { default: NotifyChip } = await import('../../src/components/cockpit/notify/NotifyChip.jsx');
const { default: SecurityBanner } = await import('../../src/components/cockpit/notify/SecurityBanner.jsx');
const { resetNotifyPoller } = await import('../../src/components/cockpit/notify/useNotifySources.js');

const NOW = Date.parse('2026-10-31T12:00:00Z');
const up = (value) => ({ value, error: null });
const smFleet = (panels) => ({ sources: { sm_status: up(Object.fromEntries(Object.entries(panels).map(([k, v]) => [k, up(v)]))) } });
const QUEUE = [
  { id: 'q1', by: 'forge-main', text: 'SECURITY: key rotated in the clear', age: 7200, red: false },
  { id: 'q2', by: 'ops-main', text: 'QUESTION: pick the order', age: 90_000, red: true },
  { id: 'q3', by: 'ops-main', text: 'OYSTER-ANCHOR-SADDLE-BLANKET-OYSTER-1 landed', age: 60, red: false },
];
const REVIEW_OK = up({ reviewMaxH: 24, inReview: [], inReviewByLane: {}, ungrouped: { count: 0, oldestLanded: null }, errors: [] });
const CAD_OK = { outage: up({ state: 'ok' }), attention: up({ alerts: [] }), review: REVIEW_OK };
const DISK_OK = { free_gb: 500 };

// One row table: [name, sources, expected state, expected row keys, expected unknown labels, banner text]
const NOTIFY_ROWS = [
  ['all clear when every source answers and nothing is open', { fleet: smFleet({ queue: [], sessions: [], df: DISK_OK }), ...CAD_OK }, 'all-clear', [], [], null],
  ['owner queue: SECURITY tag is a critical security row, an overdue ask and an ask not yet overdue are warn rows',
    { fleet: smFleet({ queue: QUEUE, sessions: [], df: DISK_OK }), ...CAD_OK }, 'alerts', ['security:q1', 'ask:q2', 'ask:q3'], [], 'Security: key rotated in the clear (2.0h)'],
  ['context: a session over 250K adds a row, 249K does not',
    { fleet: smFleet({ queue: [], sessions: [{ name: 'forge-main', ctx: 260_000 }, { name: 'ops-main', ctx: 249_000 }], df: DISK_OK }), ...CAD_OK }, 'alerts', ['ctx:forge-main'], [], null],
  ['disk: under 100 GB adds a row, exactly 100 does not',
    { fleet: smFleet({ queue: [], sessions: [], df: { free_gb: 80 } }), ...CAD_OK }, 'alerts', ['disk'], [], null],
  ['outage: state outage is a row, cadence stale is unknown (never clear)',
    { fleet: smFleet({ queue: [], sessions: [], df: DISK_OK }), outage: up({ state: 'outage', since: '2026-10-31T11:50:00Z', fails: 3 }), attention: up({ alerts: [] }) }, 'alerts', ['outage'], [], null],
  ['outage stale is unavailable, not clear',
    { fleet: smFleet({ queue: [], sessions: [], df: DISK_OK }), outage: up({ state: 'stale' }), attention: up({ alerts: [] }) }, 'unknown', [], ['cadence outage'], null],
  ['attention: a non-ok wall is a row',
    { fleet: smFleet({ queue: [], sessions: [], df: DISK_OK }), outage: up({ state: 'ok' }), attention: up({ alerts: [{ name: 'seat1 5h', state: 'trip', why: 'at the wall' }] }) }, 'alerts', ['attention:seat1 5h'], [], null],
  ['cadence down (both screens fail) is Alerts unknown with each source named',
    { fleet: smFleet({ queue: [], sessions: [], df: DISK_OK }), outage: { value: null, error: 'HTTP 502' }, attention: { value: null, error: 'HTTP 502' } }, 'unknown', [], ['cadence outage', 'cadence attention'], null],
  ['sm_status down is one unavailable source, not clear',
    { fleet: { sources: { sm_status: { value: null, error: 'spawn failed' } } }, ...CAD_OK }, 'unknown', [], ['sm_status'], null],
  // NOTIFY-INBOX-1 (forge-main ruling 19:29): the chip counts what the inbox calls security or an ask, one class per row
  ['class decided: overdue APPLIED rows never count',
    { fleet: smFleet({ queue: [{ id: 'd1', by: 'x', text: 'APPLIED: ruling made', age: 9e4, red: true }], sessions: [], df: DISK_OK }), ...CAD_OK }, 'all-clear', [], [], null],
  ['class fyi: overdue FYI and UPDATED rows never count',
    { fleet: smFleet({ queue: [{ id: 'f1', by: 'x', text: 'FYI, no action', age: 9e4, red: true }, { id: 'f2', by: 'x', text: 'UPDATED: moved', age: 9e4, red: true }], sessions: [], df: DISK_OK }), ...CAD_OK }, 'all-clear', [], [], null],
  ['class ask: an overdue untyped row counts as an ask',
    { fleet: smFleet({ queue: [{ id: 'u1', by: 'x', text: 'SM20-CUTOVER needs a pick', age: 9e4, red: true }], sessions: [], df: DISK_OK }), ...CAD_OK }, 'alerts', ['ask:u1'], [], null],
  ['class ask: a not-yet-overdue ask counts too (COUNT-ONE-1)',
    { fleet: smFleet({ queue: [{ id: 'n1', by: 'x', text: 'QUESTION: pick', age: 60, red: false }], sessions: [], df: DISK_OK }), ...CAD_OK }, 'alerts', ['ask:n1'], [], null],
  ['class security: CREDENTIAL counts and paints the banner',
    { fleet: smFleet({ queue: [{ id: 's1', by: 'x', text: 'CREDENTIAL leaked', age: 60, red: false }], sessions: [], df: DISK_OK }), ...CAD_OK }, 'alerts', ['security:s1'], [], 'Security: leaked (1m)'],
  ['class fallback: a wall on defaults is not a row, so the chip stays clear',
    { fleet: smFleet({ queue: [], sessions: [], df: DISK_OK }), outage: up({ state: 'ok' }), attention: up({ alerts: [{ name: 'load1', state: 'fallback' }, { name: 'swap_used', state: 'fallback' }] }) }, 'all-clear', [], [], null],
];

describe('COMP-COCKPIT-NOTIFY-CHIP-1 rows', () => {
  it.each(NOTIFY_ROWS)('%s', (_name, sources, state, keys, unknown, banner) => {
    const collected = collect({ review: REVIEW_OK, ...sources }, NOW);
    expect(chipState(collected).state).toBe(state);
    expect(collected.rows.map((r) => r.key)).toEqual(keys);
    expect(collected.unknown).toEqual(unknown);
    const b = bannerText(collected);
    expect(b ? b.text : null).toBe(banner);
    expect(collect({ review: REVIEW_OK, ...sources }, NOW).rows.map((r) => r.key)).toEqual(keys); // stable keys across reads
  });

  it('a row says "overdue" only when it is (one row table)', () => {
    const DETAIL_ROWS = [
      ['red ask', { id: 'a', by: 'ops-main', text: 'QUESTION: x', age: 9e4, red: true }, 'ask-overdue', 'Owner question overdue, from ops-main'],
      ['not-overdue ask', { id: 'b', by: 'ops-main', text: 'QUESTION: x', age: 60, red: false }, 'ask', 'Owner question, from ops-main'],
      ['security', { id: 'c', by: 'ops-main', text: 'SECURITY: x', age: 60, red: false }, 'security', 'Owner queue, from ops-main'],
    ];
    for (const [name, q, kind, detail] of DETAIL_ROWS) {
      const [r] = collect({ fleet: smFleet({ queue: [q], sessions: [], df: DISK_OK }), ...CAD_OK }, NOW).rows;
      expect([r.kind, r.detail], name).toEqual([kind, detail]);
    }
  });

  it('tags are exact words: unit ids and dash forms are untyped', () => {
    expect(['SECURITY: x', 'CREDENTIAL leaked', 'QUESTION: a', 'APPLIED: b', 'FYI c', 'UPDATED: d', 'SEC-CLEAR-ALL-1', 'SECURITY-1 landed', 'security: x', 'SECURITY, credential (owner-only)', 'FYI, no action'].map(tagOf))
      .toEqual(['security', 'security', 'ask', 'decided', 'fyi', 'decided', 'untyped', 'untyped', 'untyped', 'security', 'fyi']); // UPDATED is decided (SOURCE-FAULTS-1, NOTIFY-INBOX M2)
  });
});

describe('COMP-COCKPIT-NOTIFY-CHIP-1 chip, tray and banner', () => {
  const stubSources = ({ fleet, cadenceOk, attention = { alerts: [] }, fleetStatus = () => 200 }) => vi.stubGlobal('fetch', async (url) => {
    const u = String(url);
    if (u === '/api/fleet') return fleetStatus() === 200 ? { ok: true, json: async () => fleet } : { ok: false, status: fleetStatus(), json: async () => ({}) };
    if (!cadenceOk) return { ok: false, status: 502, json: async () => ({}) };
    if (u.endsWith('/outage')) return { ok: true, json: async () => ({ state: 'ok' }) };
    if (u.endsWith('/review')) return { ok: true, json: async () => ({ reviewMaxH: 24, inReview: [], inReviewByLane: {}, ungrouped: { count: 0, oldestLanded: null }, errors: [] }) };
    if (u.endsWith('/attention')) return { ok: true, json: async () => attention };
    return { ok: false, status: 404, json: async () => ({}) };
  });
  beforeEach(() => { resetFleetPoller(); resetNotifyPoller(); });
  afterEach(() => vi.unstubAllGlobals());

  it('a live SECURITY row paints the red banner and the chip counts it; Open dispatches compose:open-inbox', async () => {
    stubSources({ fleet: smFleet({ queue: QUEUE, sessions: [], df: DISK_OK }), cadenceOk: true });
    const onOpenFleet = vi.fn();
    render(<><NotifyChip onOpenFleet={onOpenFleet} /><SecurityBanner onOpenFleet={onOpenFleet} /></>);
    const banner = await screen.findByTestId('security-banner');
    expect(banner.textContent).toContain('Security: key rotated in the clear');
    await waitFor(() => expect(screen.getByTestId('notify-chip').textContent).toContain('3 alerts'));
    fireEvent.click(screen.getByTestId('notify-chip'));
    expect(screen.getAllByTestId('notify-row').map((r) => r.getAttribute('data-kind'))).toEqual(['security', 'ask-overdue', 'ask']);
    const handled = vi.fn((e) => e.preventDefault());
    window.addEventListener('compose:open-inbox', handled);
    fireEvent.click(screen.getAllByTestId('notify-row-action')[0]);
    window.removeEventListener('compose:open-inbox', handled);
    expect(handled).toHaveBeenCalledTimes(1);
    expect(onOpenFleet).not.toHaveBeenCalled();
  });

  it('All clear with everything answering, and the banner is absent', async () => {
    stubSources({ fleet: smFleet({ queue: [], sessions: [], df: DISK_OK }), cadenceOk: true });
    render(<><NotifyChip /><SecurityBanner /></>);
    await waitFor(() => expect(screen.getByTestId('notify-chip').textContent).toContain('All clear'));
    expect(screen.queryByTestId('security-banner')).toBeNull();
  });

  it('M1: a fleet refresh that fails after a clean read turns All clear into Alerts unknown (last rows kept)', async () => {
    let status = 200;
    stubSources({ fleet: smFleet({ queue: [], sessions: [], df: DISK_OK }), cadenceOk: true, fleetStatus: () => status });
    render(<NotifyChip />);
    await waitFor(() => expect(screen.getByTestId('notify-chip').textContent).toContain('All clear'));
    status = 502;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await new Promise((r) => setTimeout(r, 50)); });
    await waitFor(() => expect(screen.getByTestId('notify-chip').textContent).toContain('Alerts unknown'));
    fireEvent.click(screen.getByTestId('notify-chip'));
    expect(screen.getByTestId('notify-unknown').textContent).toContain('fleet unreadable');
  });

  it('M2: a Cadence attention answer that carries errors is Alerts unknown, not All clear', async () => {
    stubSources({ fleet: smFleet({ queue: [], sessions: [], df: DISK_OK }), cadenceOk: true, attention: { alerts: [], errors: ['cadence page: fixture unavailable'] } });
    render(<NotifyChip />);
    await waitFor(() => expect(screen.getByTestId('notify-chip').textContent).toContain('Alerts unknown'));
    fireEvent.click(screen.getByTestId('notify-chip'));
    expect(screen.getByTestId('notify-unknown').textContent).toContain('cadence attention');
  });

  // COMP-UI-DROP-FIRST-1 item 4: the chip number is every row its tray lists (3 asks + the disk alert), the marker names the disk.
  it('a disk alert beside the owner asks is counted and shown as its own marker; the chip number equals its tray rows', async () => {
    stubSources({ fleet: smFleet({ queue: QUEUE, sessions: [], df: { free_gb: 80 } }), cadenceOk: true });
    render(<NotifyChip />);
    await waitFor(() => expect(screen.getByTestId('notify-chip').textContent).toContain('4 alerts · disk'));
    fireEvent.click(screen.getByTestId('notify-chip'));
    expect(screen.getAllByTestId('notify-row')).toHaveLength(4);
  });

  it('cadence down turns All clear into Alerts unknown and the tray names the source', async () => {
    stubSources({ fleet: smFleet({ queue: [], sessions: [], df: DISK_OK }), cadenceOk: false });
    render(<NotifyChip />);
    await waitFor(() => expect(screen.getByTestId('notify-chip').textContent).toContain('Alerts unknown'));
    fireEvent.click(screen.getByTestId('notify-chip'));
    expect(screen.getByTestId('notify-unknown').textContent).toContain('cadence outage, cadence attention');
  });
});

describe('RULE-FRESH: fleet cards are never zero while loading', () => {
  const ROWS = [
    ['loading and no data yet: skeleton cards, no "No open questions"', { loading: true, data: null }, true],
    ['answered: cards carry "as of" (the inner panel ts is epoch seconds and must not read as stale)', { loading: false, data: { generated: '2026-10-31T10:00:00Z', sources: { sm_status: { value: { queue: { value: [], error: null, ts: Date.now() / 1000 } }, error: null, ts: Date.now(), stale: false } } } }, false],
  ];
  it.each(ROWS)('%s', async (_name, fleet, skeleton) => {
    const { default: FleetView } = await import('../../src/components/cockpit/FleetView.jsx');
    const { container } = render(<FleetView fleet={fleet} />);
    if (skeleton) {
      expect(container.querySelectorAll('[data-testid="fleet-skeleton-card"]').length).toBeGreaterThan(0);
      expect(container.textContent).not.toContain('No open questions');
    } else {
      expect(container.querySelector('[data-testid="fleet-owner"] [data-testid="freshness"]').textContent).toMatch(/^as of .+ \(\d+s ago\)$/);
    }
  });
});


describe('COMP-NOTIFY-INBOX-1 fallback line', () => {
  it('walls on defaults are listed apart from the count, a tripped wall still counts', () => {
    const c = collect({ fleet: smFleet({ queue: [], sessions: [], df: DISK_OK }), outage: up({ state: 'ok' }), attention: up({ alerts: [{ name: 'load1', state: 'fallback' }, { name: 'seat1 5h', state: 'trip' }] }) }, NOW);
    expect(c.defaults).toEqual(['load1']);
    expect(c.rows.map((r) => r.key)).toEqual(['attention:seat1 5h']);
    expect(defaultsLine(c)).toBe('1 reader on defaults');
  });
});

// COMP-COCKPIT-NOTIFY-INBOX-1: the owner inbox drawer, read-only.
const { groupInbox, reverseLine } = await import('../../src/components/cockpit/notify/inboxLogic.js');
const { groupOf, defaultsLine } = await import('../../src/components/cockpit/notify/notifyLogic.js');

const IQ = [
  { id: 'a-new', by: 'ops-main', text: 'QUESTION: newer ask\nsecond line https://example.com/x', age: 100, red: true },
  { id: 'a-old', by: 'forge-main', text: 'QUESTION: older ask', age: 5000, red: true },
  { id: 'u-1', by: 'ops-main', text: 'MAC-PROXY-UPLINK needs you', age: 300, red: true },
  { id: 'sec-1', by: 'ops-main', text: 'SECURITY, credential (owner-only)', age: 700, red: true },
  { id: 'd-old', by: 'ops-main', text: 'APPLIED: picked b. reverse: run undo.sh --all', age: 9000, red: true },
  { id: 'd-new', by: 'ops-main', text: 'APPLIED: picked c', age: 50, red: false },
  { id: 'd-undo', by: 'ops-main', text: 'APPLIED: picked d, to undo: restore the flag', age: 80, red: false },
  { id: 'f-old', by: 'ops-main', text: 'FYI, no action', age: 8000, red: true },
  { id: 'f-new', by: 'ops-main', text: 'UPDATED: moved', age: 20, red: false },
];
const ids = (g) => g.rows.map((r) => r.id);
const inboxFetch = () => {
  const calls = [];
  vi.stubGlobal('fetch', async (url, init) => {
    calls.push([String(url), init?.method ?? 'GET']);
    const u = String(url);
    if (u === '/api/fleet') return { ok: true, json: async () => ({ ...smFleet({ queue: IQ, sessions: [], df: DISK_OK }), generated: '2026-10-31T12:34:00Z' }) };
    if (u.endsWith('/outage')) return { ok: true, json: async () => ({ state: 'ok' }) };
    if (u.endsWith('/review')) return { ok: true, json: async () => ({ reviewMaxH: 24, inReview: [], inReviewByLane: {}, ungrouped: { count: 0, oldestLanded: null }, errors: [] }) };
    if (u.endsWith('/attention')) return { ok: true, json: async () => ({ alerts: [] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  });
  return calls;
};
const openDrawer = async () => {
  render(<NotifyChip />);
  await waitFor(() => expect(screen.getByTestId('notify-chip').getAttribute('data-state')).not.toBe('loading'));
  const handled = vi.fn((e) => e.preventDefault());
  window.addEventListener('compose:open-inbox', handled);
  const prevented = window.dispatchEvent(new CustomEvent('compose:open-inbox', { cancelable: true }));
  window.removeEventListener('compose:open-inbox', handled);
  return { prevented };
};

// One row table: [name, scenario]. Each scenario asserts one behaviour of the drawer or of groupInbox.
const INBOX_ROWS = [
  ['group order and per-group row order: security, asks (oldest first, untyped with them), decided and fyi (newest first)', async () => {
    const g = groupInbox(IQ);
    expect(g.map((x) => x.id)).toEqual(['security', 'asks', 'decided', 'fyi']);
    expect(g.map(ids)).toEqual([['sec-1'], ['a-old', 'u-1', 'a-new'], ['f-new', 'd-new', 'd-undo', 'd-old'], ['f-old']]); // f-new is UPDATED: decided for you
    expect(g.map((x) => x.folded)).toEqual([false, false, true, true]);
    expect(g[1].rows.map((r) => r.untyped)).toEqual([false, true, false]);
    expect(IQ.every((q) => groupOf(q.text) === g.find((x) => ids(x).includes(q.id)).id)).toBe(true);
  }],
  ['reverse-line extraction: "reverse:", "to undo" and none', async () => {
    expect([reverseLine('APPLIED: x. reverse: run undo.sh --all'), reverseLine('rollback: git revert abc'), reverseLine('picked d, to undo: restore the flag'), reverseLine('APPLIED: picked c')])
      .toEqual(['run undo.sh --all', 'git revert abc', 'restore the flag', null]);
    expect(groupInbox(IQ)[2].rows.map((r) => r.reverse)).toEqual([null, null, 'restore the flag', 'run undo.sh --all']);
  }],
  ['opened by the event with preventDefault; counts per group and as-of time in the header', async () => {
    inboxFetch();
    const { prevented } = await openDrawer();
    expect(prevented).toBe(false);
    const drawer = await screen.findByTestId('inbox-drawer');
    expect(screen.getByTestId('inbox-counts').textContent).toMatch(/1 security · 3 asks · 4 decided for you · 1 fyi · as of \d\d:\d\d/);
    expect(drawer.querySelector('[data-testid="inbox-group"]')).not.toBeNull();
    expect(screen.getAllByTestId('inbox-group').map((x) => [x.getAttribute('data-group'), x.getAttribute('data-folded')]))
      .toEqual([['security', 'false'], ['asks', 'false'], ['decided', 'true'], ['fyi', 'true']]);
    expect(screen.getAllByTestId('inbox-untyped')).toHaveLength(1);
  }],
  ['a row expands in place to its full text, links clickable; a folded group opens; decided rows carry a reverse line and copy the id', async () => {
    inboxFetch();
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await openDrawer();
    await screen.findByTestId('inbox-drawer');
    expect(screen.queryByTestId('inbox-full')).toBeNull();
    const row = screen.getAllByTestId('inbox-row').find((r) => r.getAttribute('data-id') === 'a-new');
    fireEvent.click(row.querySelector('[data-testid="inbox-row-toggle"]'));
    expect(screen.getByTestId('inbox-full').textContent).toContain('second line https://example.com/x');
    expect((row.textContent.match(/newer ask/g) ?? []).length).toBe(1); // expanded: the first line is not printed twice
    expect(screen.getByTestId('inbox-full').querySelector('a').getAttribute('href')).toBe('https://example.com/x');
    expect(screen.queryAllByTestId('inbox-reverse')).toHaveLength(0);
    fireEvent.click(screen.getAllByTestId('inbox-group-toggle').find((b) => b.textContent.includes('decided for you')));
    expect(screen.getAllByTestId('inbox-reverse').map((x) => x.textContent))
      .toEqual(['Reply in owner-chat with id f-new to reverse', 'Reply in owner-chat with id d-new to reverse', 'restore the flag', 'run undo.sh --all']);
    fireEvent.click(screen.getAllByTestId('inbox-copy-id')[1]);
    expect(writeText).toHaveBeenCalledWith('d-new');
  }],
  ['Escape and the close button shut it; the drawer made no request but /api/fleet, the unit names and the cadence reads, and no POST', async () => {
    const calls = inboxFetch();
    await openDrawer();
    await screen.findByTestId('inbox-drawer');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('inbox-drawer')).toBeNull());
    window.dispatchEvent(new CustomEvent('compose:open-inbox', { cancelable: true }));
    fireEvent.click(await screen.findByTestId('inbox-close'));
    await waitFor(() => expect(screen.queryByTestId('inbox-drawer')).toBeNull());
    expect(calls.filter(([, m]) => m !== 'GET')).toEqual([]);
    expect([...new Set(calls.map(([u]) => u))].filter((u) => u !== '/api/fleet' && u !== '/api/units/index' && !/\/(outage|attention|review)$/.test(u))).toEqual([]);
  }],
  ['the chip count equals security plus overdue asks, never the decided or fyi rows', async () => {
    inboxFetch();
    render(<NotifyChip />);
    await waitFor(() => expect(screen.getByTestId('notify-chip').textContent).toContain('4 alerts'));
  }],
];

describe('COMP-COCKPIT-NOTIFY-INBOX-1 drawer', () => {
  beforeEach(() => { resetFleetPoller(); resetNotifyPoller(); });
  afterEach(() => vi.unstubAllGlobals());
  it.each(INBOX_ROWS)('%s', async (_name, scenario) => { await scenario(); });
});
