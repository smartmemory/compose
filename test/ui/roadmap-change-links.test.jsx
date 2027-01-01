/**
 * COMP-ROOM-ROADMAP, flow 118 (rows ROADMAP-14, ROADMAP-17, DAY-1, LEARNING-5): Overview names the last roadmap change that
 * counts and opens it in History, History and Learning open each other for one period, and Back finds the place again.
 * The network is a stub: no server, no live store.
 */
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within as inside } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../../src/contexts/WorkspaceContext.jsx', () => {
  const value = { loading: false, error: null, workspace: { id: 'ws-1', root: '/x/demo' } };
  return { useWorkspace: () => value };
});

import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import ProcessView from '../../src/components/cockpit/ProcessView.jsx';
import { Changes } from '../../src/components/roadmap/reader/Changes.jsx';
import { latestChange, sentence, matters } from '../../src/components/roadmap/reader/latestChange.js';
import { historyUrl, learningUrl, readPeriod } from '../../src/components/roadmap/reader/historyLinks.js';
import { day, timeline } from '../../src/components/roadmap/reader/historyModel.js';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import { resetProcessPoller } from '../../src/lib/processPoller.js';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';
import { requestRoomFocus, resetRoomFocus } from '../../src/components/cockpit/roomFocus.js';
import { setPickedLane } from '../../src/lib/fleetProjects.js';
import { lastVisitKey, monitorVisit } from '../../src/components/cockpit/what/whatRules.js';
import { buildUrl } from '../../lib/url-state.js';

const row = (status, more = {}) => ({ title: 'Export', status, priority: 'P1', phase: 'Now', depends_on: [], ...more });
const revision = (sha, ts, changes) => ({ sha, ts, actor: 'Ann', reason: 'plan', changes, base: null, omitted: [] });
const at = (d, h = 12) => new Date(2026, 9, d, h, 30).toISOString();
const history = (revisions, events = [], next = null) => ({ events, invalid: 0, hasLog: true, revisions, next });

const NEWEST = history([
  revision('c'.repeat(40), at(29), [{ id: 'F-1', before: row('PLANNED'), after: row('PLANNED', { title: 'Export v2' }) }]),
  revision('b'.repeat(40), at(28), [
    { id: 'F-1', before: row('PLANNED'), after: row('IN_PROGRESS') },
    { id: 'F-2', before: null, after: row('PLANNED', { title: 'Import' }) },
  ]),
  revision('a'.repeat(40), at(20), null),
]);
const FEATURES = [
  { id: 'F-1', title: 'Export v2', status: 'IN_PROGRESS', depends_on: [] },
  { id: 'F-2', title: 'Import', status: 'PLANNED', depends_on: [] },
  { id: 'F-3', title: 'Share', status: 'PLANNED', depends_on: ['F-1'] },
];
const CHANGE = 'b'.repeat(40) + '-F-1';

// ---- the stub server ------------------------------------------------------------------------------------------------------
const PROCESS = JSON.parse(readFileSync(join(process.cwd(), 'test/fixtures/process/api-process.json'), 'utf8'));
let calls;
let served;
const params = () => new URLSearchParams(window.location.search);
// The summary call status sits under the work list's path and is not a read of the work list.
const reads = (path) => calls.filter((c) => c.url.startsWith(path) && !c.url.startsWith('/api/efforts/summaries/status'));
const writes = () => calls.filter((c) => c.method !== 'GET');

function envelope(records) {
  const env = structuredClone(PROCESS);
  const lanes = Object.keys(env.sources.builder.value.pages);
  env.sources.history = { value: { lanes: Object.fromEntries(lanes.map((lane) => [lane, records])), warnings: [] }, error: null, ts: 1, stale: false };
  return { env, lane: lanes[0] };
}
const daily = (date, waiting) => ({ date, waiting_share: waiting, first_pass_clean: null });

beforeEach(() => {
  resetProcessPoller(); resetFleetPoller(); resetSourceReads(); resetRoomFocus(); localStorage.clear();
  calls = [];
  served = {
    reader: { cut: 'cut-1', project: 'Demo', workspace: 'ws-1', features: FEATURES },
    pages: { '': NEWEST },
    process: envelope([daily('2026-10-26', 12), daily('2026-10-28', 30)]).env,
  };
  vi.stubGlobal('fetch', vi.fn(async (input, opts = {}) => {
    const url = String(input);
    calls.push({ url, method: opts.method ?? 'GET', headers: opts.headers });
    const ok = (body) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
    const no = (status) => ({ ok: false, status, headers: new Headers(), json: async () => ({}), text: async () => '' });
    if (url.startsWith('/api/roadmap/reader/history')) {
      const page = served.pages[new URL(url, 'http://x').searchParams.get('before') ?? ''];
      return page ? ok(page) : no(400);
    }
    if (url === '/api/roadmap/reader') return served.reader ? ok(served.reader) : no(served.readerStatus ?? 500);
    if (url.startsWith('/api/efforts')) return ok({
      asOf: at(29), since: null, sources: { ledger: { ok: true } }, opening: { text: '', cites: [] }, waiting: [], edges: [], done: [],
      doneNote: '', parked: [], seats: { line: '', bars: [] }, efforts: [],
    });
    if (url.startsWith('/api/process/')) return no(503);
    if (url.startsWith('/api/process')) return ok(served.process);
    return no(503);
  }));
  window.history.replaceState(null, '', '/?view=first');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// ---- 1. The rule and the words ----------------------------------------------------------------------------------------------
describe('which change counts', () => {
  it('skips a new title and names the status change of the step before it, with the work it touched', () => {
    expect(latestChange(NEWEST, FEATURES)).toMatchObject({
      key: CHANGE, day: '2026-10-28', title: 'Export v2', sentence: 'Status changed from Not started to In progress',
      others: ['Import'], more: 0, waiting: 1,
    });
  });

  it('keeps to the asked period, and says none when nothing lies in it', () => {
    expect(latestChange(NEWEST, FEATURES, { from: '2026-10-29', to: '2026-10-29' })).toBeNull();
    expect(latestChange(NEWEST, FEATURES, { from: '', to: '2026-10-28' }).key).toBe(CHANGE);
  });

  const logged = (tool, more) => timeline(history([], [{ tool, code: 'F-1', ts: at(28), actor: null, reason: null, ...more }]))[0];
  it('a log row without the earlier value says so and is never called an added item', () => {
    expect(sentence(logged('set_feature_status', { to: 'BLOCKED' }))).toBe('Status changed to Blocked, earlier value not recorded');
    expect(sentence(logged('set_feature_priority', {}))).toBe('Priority changed, new value not recorded');
    expect(sentence(logged('add_roadmap_entry', {}))).toBe('Added to the roadmap');
  });
  it('a link, an edit of unknown content and an unchanged value do not count', () => {
    for (const tool of ['add_feature_link', 'update_roadmap_entry']) expect(matters(logged(tool, {}))).toBe(false);
    expect(matters(logged('set_feature_status', { from: 'PLANNED', to: 'PLANNED' }))).toBe(false);
  });
  it('names prerequisites by title', () => {
    const e = { id: 'F-3', ts: at(28), source: 'Git', before: row('PLANNED', { depends_on: ['F-2'] }), after: row('PLANNED', { depends_on: ['F-1'] }) };
    expect(sentence(e, (id) => FEATURES.find((f) => f.id === id).title)).toBe('Now also needs Export v2. No longer needs Import');
  });
});

describe('the addresses', () => {
  it('History gets one workspace, period and change, and no older roadmap place', () => {
    const url = new URLSearchParams(historyUrl('?view=process&learnFrom=2026-10-01&rm=old&rm_feature=F-9&rmTools=records&node=feature:F-9',
      { workspace: 'ws-1', period: { from: '2026-10-28', to: '2026-10-28' }, event: CHANGE }));
    expect(Object.fromEntries(url)).toEqual({
      view: 'roadmap-map', rm: 'ws-1', rm_tab: 'history', rm_since: '2026-10-28', rm_until: '2026-10-28', rm_event: CHANGE,
    });
  });
  it('a period survives its own room only, and a wrong or reversed one is no period', () => {
    const url = learningUrl('?view=roadmap-map', { from: '2026-10-20', to: '' });
    expect(readPeriod(url)).toEqual({ from: '2026-10-20', to: '' });
    expect(readPeriod(buildUrl({ view: 'process', pane: null, ribbonHash: '' }, url))).toEqual({ from: '2026-10-20', to: '' });
    expect(readPeriod(buildUrl({ view: 'first', pane: null, ribbonHash: '' }, url).replace('view=first', 'view=process'))).toBeNull();
    for (const bad of ['?learnFrom=2026-13-01', '?learnFrom=2026-02-31', '?learnFrom=2026-10-09&learnTo=2026-10-01', '']) expect(readPeriod(bad)).toBeNull();
  });
});

// ---- 2. Overview ------------------------------------------------------------------------------------------------------------
describe('Overview', () => {
  const VISIT = String(Date.parse(at(1)));
  const open = (onNavigate = vi.fn()) => {
    render(<FirstScreen search="?view=first" since={at(1)} pollMs={600000} onNavigate={onNavigate} />);
    return onNavigate;
  };

  it('names time with zone, change and work, and one click opens History on that day', async () => {
    localStorage.setItem(lastVisitKey(monitorVisit('/x/demo')), VISIT);
    const before = JSON.stringify({ ...localStorage });
    const onNavigate = open();
    const button = await screen.findByTestId('latest-roadmap-change');
    expect(button.textContent).toContain('Export v2');
    expect(button.textContent).toContain('Status changed from Not started to In progress');
    expect(button.textContent).toContain('Import');
    expect(button.textContent).not.toMatch(/F-1|bbbb/);
    expect(button.querySelector('time').getAttribute('dateTime')).toBe(at(28));
    expect(button.querySelector('time').textContent).toMatch(/2026/);
    expect(button.querySelector('time').textContent).toMatch(/GMT|UTC|[A-Z]{3,}/);

    const entries = window.history.length;
    button.focus();
    fireEvent.click(button);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('roadmap-map');
    expect(window.history.length).toBe(entries + 1);
    expect(params().get('rm_event')).toBe(CHANGE);
    expect(params().get('rm_since')).toBe('2026-10-28');
    // The visit mark and the baseline did not move, and nothing was written.
    expect(JSON.stringify({ ...localStorage })).toBe(before);
    expect(new Set(reads('/api/efforts').map((c) => c.url)).size).toBe(1);
    expect(writes()).toEqual([]);
  });

  it('compares with the last visit to this project, never with one to another project (A02-N1)', async () => {
    const since = async () => {
      render(<FirstScreen search="?view=first" pollMs={600000} onNavigate={() => {}} />);
      await screen.findByTestId('latest-roadmap-change');
      const url = new URL(reads('/api/efforts').at(-1).url, 'http://x');
      cleanup();
      return url.searchParams.get('since');
    };
    localStorage.setItem(lastVisitKey(monitorVisit('/x/other')), VISIT);
    expect(await since()).toBeNull();
    localStorage.setItem(lastVisitKey(monitorVisit('/x/demo')), VISIT);
    expect(Date.parse(await since())).toBe(Number(VISIT) - 1); // the whole second of the visit is news too
  });

  it('reads the roadmap once per opening, of this workspace, and again on Refresh', async () => {
    open();
    await screen.findByTestId('latest-roadmap-change');
    expect(reads('/api/roadmap/reader?').length + reads('/api/roadmap/reader').filter((c) => !c.url.includes('/history')).length).toBe(1);
    expect(reads('/api/roadmap/reader')[0].headers['X-Compose-Workspace-Id']).toBe('ws-1');
    fireEvent.click(screen.getByLabelText('Refresh data'));
    await waitFor(() => expect(reads('/api/roadmap/reader').filter((c) => !c.url.includes('/history')).length).toBe(2));
    expect(screen.getByTestId('latest-roadmap-change')).toBeTruthy();
  });

  it('goes back to older versions when the newest ones hold no change that counts', async () => {
    const [first, second, last] = NEWEST.revisions;
    served.pages = { '': history([first, { ...second, changes: null }], [], second.sha), [second.sha]: { revisions: [second, last], next: null } };
    open();
    expect((await screen.findByTestId('latest-roadmap-change')).textContent).toContain('In progress');
  });

  it('a project without a roadmap says so and how one starts, without Retry', async () => {
    Object.assign(served, { reader: null, readerStatus: 404 });
    open();
    const box = await screen.findByTestId('overview-latest-change');
    await waitFor(() => expect(box.textContent).toContain('This project has no roadmap yet, so no change is recorded. It starts with its first item'));
    expect(box.textContent).not.toContain('could not be read');
    expect(inside(box).queryByRole('button', { name: /Retry/ })).toBeNull();
  });

  it('an unread roadmap is said to be unread, with Retry, never no change', async () => {
    served.reader = null;
    open();
    const box = await screen.findByTestId('overview-latest-change');
    const retry = await inside(box).findByRole('button', { name: /Retry/ });
    expect(box.textContent).toContain('could not be read');
    expect(box.textContent).not.toContain('No change');
    served.reader = { cut: 'cut-2', project: 'Demo', workspace: 'ws-1', features: FEATURES };
    fireEvent.click(retry);
    expect(await screen.findByTestId('latest-roadmap-change')).toBeTruthy();
  });

  it('no recorded change is said with its limits', async () => {
    served.pages = { '': history([]) };
    open();
    const box = await screen.findByTestId('overview-latest-change');
    await waitFor(() => expect(box.textContent).toContain('No change that counts is recorded in what was read'));
    expect(box.textContent).toContain('can be missing');
  });
});

// ---- 3. History -------------------------------------------------------------------------------------------------------------
describe('History', () => {
  function Host({ start, report, openView }) {
    const [route, setRoute] = useState(start);
    const go = (next, replace) => { calls.push({ go: next, replace, method: 'GET', url: '' }); setRoute((r) => ({ ...r, ...next })); };
    return (
      <NavigationContext.Provider value={openView ? { openView } : null}>
        <section className="rr">
          <Changes data={{ project: 'Demo', blocks: [] }} index={{ byId: new Map() }} route={route} go={go} report={report} />
        </section>
      </NavigationContext.Provider>
    );
  }
  const button = () => screen.getByRole('button', { name: /^Learning for/ });

  it('an address with the short code of a removed item shows its changes, one that fits two says so (C6-D-9)', () => {
    const gone = (...ids) => ({ data: history([revision('d'.repeat(40), at(28), ids.map((id) => ({ id, before: row('PLANNED', { title: 'Print' }), after: null })))]) });
    const { unmount } = render(<Host start={{ tab: 'history', feature: 'HD-5' }} report={gone('desk:HD-5', 'desk:HD-6')} />);
    expect(screen.getByText('1 change')).toBeTruthy();
    expect(screen.queryByText(/There is no item/)).toBeNull();
    unmount();
    render(<Host start={{ tab: 'history', feature: 'HD-5' }} report={gone('one:HD-5', 'two:HD-5')} />);
    expect(screen.getByText(/"HD-5" means more than one item: one:HD-5, two:HD-5/)).toBeTruthy();
    cleanup();
    render(<Host start={{ tab: 'history', feature: 'HD-99' }} report={gone('desk:HD-5')} />);
    expect(screen.getByText(/There is no item "HD-99" in this roadmap/)).toBeTruthy();
  });

  it('opens Learning for the period, in one Back step, without a cause', () => {
    window.history.replaceState(null, '', '/?view=roadmap-map&rm=ws-1&rm_tab=history');
    const openView = vi.fn();
    render(<Host start={{ tab: 'history', since: '2026-10-20', until: '2026-10-29' }} report={{ data: NEWEST }} openView={openView} />);
    expect(screen.getByText(/does not show that one caused the other/)).toBeTruthy();
    const entries = window.history.length;
    fireEvent.click(button());
    expect(openView).toHaveBeenCalledWith('process');
    expect(window.history.length).toBe(entries + 1);
    expect(readPeriod(window.location.search)).toEqual({ from: '2026-10-20', to: '2026-10-29' });
    expect(window.history.state?.reader).toBeUndefined();
  });

  it('without dates it takes the day of the shown change', () => {
    render(<Host start={{ tab: 'history', event: CHANGE }} report={{ data: NEWEST }} openView={vi.fn()} />);
    fireEvent.click(button());
    expect(readPeriod(window.location.search)).toEqual({ from: '2026-10-28', to: '2026-10-28' });
  });

  it('a change that is not loaded is looked for on older pages, never replaced by another one', async () => {
    const more = vi.fn();
    const start = { tab: 'history', event: 'd'.repeat(40) + '-F-1' };
    const { rerender } = render(<Host start={start} report={{ data: NEWEST, more }} />);
    expect(more).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Reading older revisions for the change you opened/)).toBeTruthy();
    expect(document.querySelector('.rr-change')).toBeNull();
    expect(document.querySelector('.rr-event[aria-pressed=true]')).toBeNull();
    rerender(<Host start={start} report={{ data: NEWEST, more: null }} />);
    expect(screen.getByText(/is not among the changes shown/)).toBeTruthy();
    expect(document.querySelectorAll('.rr-event').length).toBeGreaterThan(0);
  });

  it('puts focus and scroll back when Back opens the room again', async () => {
    window.history.replaceState({ reader: { scroll: 40, key: CHANGE } }, '');
    render(<Host start={{ tab: 'history', event: CHANGE }} report={{ data: NEWEST }} openView={vi.fn()} />);
    await waitFor(() => expect(document.activeElement?.dataset.rm).toBe(CHANGE));
    expect(document.querySelector('.rr').scrollTop).toBe(40);
    expect(window.history.state?.reader).toBeUndefined();
  });

  it('keeps who and why folded, below date, zone and change', () => {
    render(<Host start={{ tab: 'history', event: CHANGE }} report={{ data: NEWEST }} />);
    const side = document.querySelector('.rr-change');
    expect(side.querySelector('details').open).toBe(false);
    expect(side.textContent.indexOf('Status changed')).toBeLessThan(side.textContent.indexOf('Ann'));
    expect(screen.queryByRole('button', { name: /^Learning for/ })).toBeNull(); // no way there without the shell
  });
});

// ---- 4. Learning --------------------------------------------------------------------------------------------------------------
describe('Learning', () => {
  function open(search = '?view=process') {
    window.history.replaceState(window.history.state, '', '/' + search);
    const openView = vi.fn();
    const view = render(<NavigationContext.Provider value={{ openView }}><ProcessView /></NavigationContext.Provider>);
    return { openView, ...view };
  }
  const box = () => screen.findByTestId('process-plan-changes');

  it('a project without a roadmap says so, and how one starts', async () => {
    Object.assign(served, { reader: null, readerStatus: 404 });
    open();
    await waitFor(async () => expect((await box()).textContent).toContain('This project has no roadmap yet, so no change is recorded.'));
    expect((await box()).textContent).not.toContain('could not be read');
  });


  it('names the change in the period of the daily records and opens exactly it', async () => {
    const { openView } = open();
    const button = await screen.findByRole('button', { name: /Open this change in History/ });
    const text = (await box()).textContent;
    expect(text).toContain('Status changed from Not started to In progress');
    expect(text).toContain('That does not show that one caused the other');
    fireEvent.click(button);
    expect(openView).toHaveBeenCalledWith('roadmap-map');
    expect(params().get('rm_event')).toBe(CHANGE);
    expect(params().get('rm_since')).toBe('2026-10-26');
    expect(params().get('rm_until')).toBe('2026-10-28');
    expect(writes()).toEqual([]);
  });

  it('an asked period shows its daily records, unknown stays unknown, and Clear takes it out of the address', async () => {
    open('?view=process&learnFrom=2026-10-27&learnTo=2026-10-29');
    const table = await screen.findByRole('table', { name: /Daily records of/ });
    expect(table.querySelectorAll('tbody tr').length).toBe(1);
    expect(table.textContent).toContain('30%');
    expect(table.textContent).toContain('Unknown');
    fireEvent.click(screen.getByRole('button', { name: 'Clear period' }));
    expect(readPeriod(window.location.search)).toBeNull();
    expect(params().get('view')).toBe('process');
  });

  it('a period without records or changes says unknown, not zero', async () => {
    open('?view=process&learnFrom=2026-10-01&learnTo=2026-10-02');
    const el = await box();
    await waitFor(() => expect(el.textContent).toContain('No change that counts is recorded in this period'));
    expect(el.textContent).toContain('Its results then are unknown');
    expect(screen.queryByRole('button', { name: /Open this change/ })).toBeNull();
  });

  it('the day opened from Day is the period, and Back brings it with scroll and focus', async () => {
    const { lane } = envelope([]);
    setPickedLane(lane);
    requestRoomFocus('process', { day: { lane, date: '2026-10-28' } });
    const { unmount } = open();
    const button = await screen.findByRole('button', { name: /Open this change in History/ });
    expect((await box()).textContent).toContain('the day you opened');
    button.focus();
    const replaced = vi.spyOn(window.history, 'replaceState');
    fireEvent.click(button);
    const [state, , url] = replaced.mock.calls.at(-1);
    replaced.mockRestore();
    expect(readPeriod(new URL(url, 'http://x').search)).toEqual({ from: '2026-10-28', to: '2026-10-28' });
    unmount();
    window.history.replaceState(state, '', url);
    render(<NavigationContext.Provider value={{ openView: vi.fn() }}><ProcessView /></NavigationContext.Provider>);
    await waitFor(() => expect(document.activeElement?.dataset.plan).toBe('change'));
  });
});

it('the fixture days are local days', () => expect(day(at(28))).toBe('2026-10-28'));
