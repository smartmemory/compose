/**
 * COMP-EFFORTS-UNFOLD-1: the shared unfold, the Waiting on you band, the rewrite fade, source cites and the Overview host (COMP-OVERVIEW-1: Briefing, Map, Storylines and Decisions are its pages).
 * wsFetch is mocked: no network, no live store, no claude spawn.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const routes = { handler: null, calls: [] };
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => {
    routes.calls.push({ url, opts });
    const r = routes.handler(url, opts);
    if (r == null) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));

import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import { overviewPageFromSearch } from '../../lib/view-keys.js';
import Unfold from '../../src/components/first/shared/Unfold.jsx';
import SourceCite from '../../src/components/first/shared/SourceCite.jsx';
import { EffortsContext } from '../../src/components/first/shared/EffortsContext.js';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';
import { changedKeys } from '../../src/components/first/useEfforts.js';

const effort = (over = {}) => ({
  id: 'wave:W1', kind: 'wave', name: 'Release 2.0.28', state: 'held',
  line: { text: 'core is held', cites: ['ledger:2026-12-13:r1'] },
  vis: { kind: 'chain', nodes: [{ id: 'a', state: 'done' }, { id: 'b', state: 'running' }, { id: 'c', state: 'ready' }] },
  beats: [], next: null, updatedAt: null,
  pieces: [{ id: 'core', name: 'core', state: 'held', line: { text: 'core waits on review', cites: [] }, story: null, today: { unit: 'UNIT-1' } }],
  ...over,
});
const payload = (over = {}) => ({
  asOf: '2026-12-14T00:00:00Z', since: null, sources: { ledger: { ok: true } }, opening: { text: '1 choice waits on you.', cites: [] },
  waiting: [], efforts: [effort()], edges: [], done: [], doneNote: 'first visit', parked: [], seats: { line: '', bars: [] }, ...over,
});
const record = {
  id: 'UNIT-1', title: 'Core landing', why: { text: 'land refused on core: red test' }, waitsOn: [{ what: 'the owner' }],
  verdicts: { review: { line: 'VERDICT: HIGH=0', file: 'review.md', count: 1 }, report: {} },
  events: [{ t: Date.parse('2026-12-14T01:00:00Z'), what: 'job j1 started', source: 'job' }],
  job: { label: 'j1', session: 'sess-a', status: 'running' }, jobCount: 1,
};
const baseHandler = (p) => (url) => {
  if (url.startsWith('/api/efforts/cite')) return { cite: 'ledger:2026-12-13:r1', text: 'core held until review', path: 'ledger/2026-12-13.jsonl', line: 7 };
  if (url.startsWith('/api/efforts')) return typeof p === 'function' ? p() : p;
  if (url.startsWith('/api/units/UNIT-1/record')) return record;
  return null;
};
const withCtx = (ui, ctx = {}) => <EffortsContext.Provider value={{ changed: new Set(), version: 0, openRoom: null, ...ctx }}>{ui}</EffortsContext.Provider>;

beforeEach(() => { cleanup(); routes.calls = []; routes.handler = baseHandler(payload()); resetSourceReads(); });

describe('Unfold: four layers', () => {
  it('opens pieces, story, today in place, jumps to the day chart, and Esc folds one layer at a time', async () => {
    const openRoom = vi.fn();
    render(withCtx(<Unfold effort={effort()} />, { openRoom }));
    expect(screen.queryByTestId('pieces-wave:W1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Unfold Release 2.0.28/ }));
    expect(screen.getByTestId('pieces-wave:W1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'core' }));
    expect(await screen.findByText('Core landing')).toBeTruthy();
    expect(await screen.findByText(/sess-a/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Today: jobs, reviews, timeline/ }));
    expect(await screen.findByText(/VERDICT: HIGH=0/)).toBeTruthy();
    expect(screen.getByText(/job j1 started/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open it in the day chart' }));
    expect(openRoom).toHaveBeenCalledWith('day', { kind: 'unit', id: 'UNIT-1' });
    const art = screen.getByTestId('effort-wave:W1');
    fireEvent.keyDown(art, { key: 'Escape' });
    expect(screen.queryByTestId('today-panel')).toBeNull();
    expect(screen.getByTestId('story-panel')).toBeTruthy();
    fireEvent.keyDown(art, { key: 'Escape' });
    expect(screen.queryByTestId('story-panel')).toBeNull();
    expect(screen.getByTestId('pieces-wave:W1')).toBeTruthy();
    fireEvent.keyDown(art, { key: 'Escape' });
    expect(screen.queryByTestId('pieces-wave:W1')).toBeNull();
    // a second click folds too
    fireEvent.click(screen.getByRole('button', { name: /Unfold Release/ }));
    fireEvent.click(screen.getByRole('button', { name: /Fold Release/ }));
    expect(screen.queryByTestId('pieces-wave:W1')).toBeNull();
  });

  it('keeps its open state when the payload changes, and a piece with no unit says so in words', () => {
    const { rerender } = render(withCtx(<Unfold effort={effort()} />));
    fireEvent.click(screen.getByRole('button', { name: /Unfold/ }));
    fireEvent.click(screen.getByRole('button', { name: 'core' }));
    const next = effort({ line: { text: 'core is moving', cites: [] }, pieces: [{ id: 'core', name: 'core', state: 'moving', line: { text: 'core landing', cites: [] }, story: null, today: { unit: null } }] });
    rerender(withCtx(<Unfold effort={next} />));
    expect(screen.getByTestId('story-panel')).toBeTruthy();
    expect(screen.getByText(/No unit is named for this piece/)).toBeTruthy();
    expect(screen.getByText('core is moving')).toBeTruthy();
  });

  it('the picture always has its words beside it', () => {
    render(withCtx(<Unfold effort={effort()} />));
    expect(screen.getByText('1 of 3 done, 1 running, 1 ready')).toBeTruthy();
  });
});

describe('rewrite fade and cites', () => {
  it('changedKeys names only the lines whose text changed', () => {
    const a = payload(); const b = payload({ efforts: [effort({ line: { text: 'core is moving', cites: [] } })] });
    expect([...changedKeys(a, b)]).toEqual(['effort:wave:W1']);
    expect(changedKeys(null, b).size).toBe(0);
  });

  it('a line marked changed carries the rewrite class', () => {
    render(withCtx(<Unfold effort={effort()} />, { changed: new Set(['effort:wave:W1']), version: 4 }));
    expect(document.querySelector('.first-rewrite')).toBeTruthy();
  });

  it('a polled change rewrites the line in place without a reload', async () => {
    let n = 0;
    routes.handler = baseHandler(() => (n++ < 1 ? payload() : payload({ efforts: [effort({ line: { text: 'core is moving again', cites: [] } })] })));
    render(<FirstScreen search="?tab=briefing" since={null} pollMs={40} />);
    expect((await screen.findAllByText('Release 2.0.28')).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByText('core is moving again')).toBeTruthy());
    expect(document.querySelector('.first-rewrite')).toBeTruthy();
  });

  it('hover shows the source of a sentence; no cites means plain text', async () => {
    render(<><SourceCite text="core held" cites={['ledger:2026-12-13:r1']} /><SourceCite text="plain title" cites={[]} /></>);
    fireEvent.mouseEnter(screen.getByTestId('source-cite'));
    expect(await screen.findByText('core held until review')).toBeTruthy();
    expect(screen.getByText(/ledger\/2026-12-13.jsonl:7/)).toBeTruthy();
    expect(screen.getAllByTestId('source-cite').length).toBe(1);
  });

  it('a payload with no model text shows the source titles; an unreadable feed says so in words', async () => {
    routes.handler = baseHandler(payload({ efforts: [effort({ line: { text: 'Release 2.0.28', cites: [] } })] }));
    render(<FirstScreen search="" since={null} pollMs={100000} />);
    expect((await screen.findAllByText('Release 2.0.28')).length).toBeGreaterThan(0);
    cleanup();
    routes.handler = () => null;
    render(<FirstScreen search="" since={null} pollMs={100000} />);
    expect(await screen.findByText(/could not be read: HTTP 404/)).toBeTruthy();
  });
});

describe('Waiting on you', () => {
  it('answers through the owner-answer route once and the ask leaves on the next payload', async () => {
    let answered = false;
    const ask = { id: 'q1', title: 'Cut 2.0.28?', line: { text: 'Release 2.0.28 waits on a go', cites: [] }, options: [{ value: 'go', label: 'Go' }, { value: 'hold', label: 'Hold' }], src: 'owner-queue', effort: null };
    routes.handler = (url, opts) => {
      if (url === '/api/fleet/owner-answer') { answered = true; return { reply: 'accepted' }; }
      return baseHandler(() => payload({ waiting: answered ? [] : [ask] }))(url, opts);
    };
    render(<FirstScreen search="?tab=review" since={null} pollMs={40} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Go' }));
    await waitFor(() => expect(screen.queryByTestId('ask-q1')).toBeNull());
    const posts = routes.calls.filter((c) => c.url === '/api/fleet/owner-answer');
    expect(posts.length).toBe(1);
    expect(JSON.parse(posts[0].opts.body)).toEqual({ id: 'q1', choice: 'go' });
  });

  it('shows asks on Decisions and on the Briefing, Map and Storylines pages, and says so when none wait', async () => {
    const ask = { id: 'q2', title: 'Pick one', line: { text: 'pick', cites: [] }, options: [{ value: 'a', label: 'A' }], src: 'owner-queue', effort: null };
    routes.handler = baseHandler(payload({ waiting: [ask] }));
    render(<FirstScreen search="?tab=map" since={null} pollMs={100000} />);
    for (const p of ['map', 'storylines', 'briefing', 'review']) {
      fireEvent.click(await screen.findByTestId('overview-nav-' + p));
      await waitFor(() => expect(screen.getByTestId('first-screen').getAttribute('data-page')).toBe(p));
      expect(await screen.findByTestId('ask-q2')).toBeTruthy();
    }
    cleanup();
    routes.handler = baseHandler(payload());
    render(<FirstScreen search="?tab=review" since={null} pollMs={100000} />);
    expect(await screen.findByText('Nothing waits on you.')).toBeTruthy();
  });
});

describe('FirstScreen', () => {
  it('reads the page from ?tab= (legacy tab links included) and defaults to the Overview home', () => {
    expect(overviewPageFromSearch('?tab=map')).toBe('map');
    expect(overviewPageFromSearch('?tab=review')).toBe('review');
    expect(overviewPageFromSearch('?tab=nope')).toBe('home');
    expect(overviewPageFromSearch('')).toBe('home');
  });
});
