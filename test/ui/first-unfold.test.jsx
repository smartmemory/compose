/**
 * COMP-EFFORTS-UNFOLD-1: the Waiting on you band, the rewrite fade, source cites and the Overview host. COMP-OVERVIEW-1 retired the
 * unfold and the Briefing, Map and Storylines pages; their coverage moved to overview-port.test.jsx.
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
    if (r.__status) return { ok: false, status: r.__status, json: async () => r.body };
    return { ok: true, status: 200, json: async () => r };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
  pairLinkBackTo: (p) => '/m/pair?next=' + encodeURIComponent(p),
}));

import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import { overviewPageFromSearch } from '../../lib/view-keys.js';
import WaitingOnYou from '../../src/components/first/shared/WaitingOnYou.jsx';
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
  if (url.endsWith('/review')) return { inReview: [] }; // read, and none waits: "nothing" is said only then (A08-F4)
  return null;
};
const withCtx = (ui, ctx = {}) => <EffortsContext.Provider value={{ changed: new Set(), version: 0, openRoom: null, ...ctx }}>{ui}</EffortsContext.Provider>;

beforeEach(() => { cleanup(); routes.calls = []; routes.handler = baseHandler(payload()); resetSourceReads(); });

describe('rewrite fade and cites', () => {
  it('changedKeys names only the lines whose text changed', () => {
    const a = payload(); const b = payload({ efforts: [effort({ line: { text: 'core is moving', cites: [] } })] });
    expect([...changedKeys(a, b)]).toEqual(['effort:wave:W1']);
    expect(changedKeys(null, b).size).toBe(0);
  });

  it('a line marked changed carries the rewrite class', () => {
    const ask = { id: 'q1', title: 'Cut 2.0.28?', line: { text: 'Release 2.0.28 waits on a go', cites: [] }, options: [], src: 'owner-queue', effort: null };
    render(withCtx(<WaitingOnYou waiting={[ask]} />, { changed: new Set(['ask:q1']), version: 4 }));
    expect(document.querySelector('.first-rewrite')).toBeTruthy();
    cleanup();
    render(withCtx(<WaitingOnYou waiting={[ask]} />, { changed: new Set(['ask:q9']), version: 4 }));
    expect(document.querySelector('.first-rewrite')).toBeNull();
  });

  it('a polled change rewrites the line in place without a reload', async () => {
    let moved = false;
    const ask = (text) => ({ id: 'q1', title: 'Cut 2.0.28?', line: { text, cites: [] }, options: [], src: 'owner-queue', effort: null });
    routes.handler = baseHandler(() => payload({ waiting: [ask(moved ? 'core is moving again' : 'core is held')] }));
    render(<FirstScreen search="?tab=review" since={null} pollMs={40} />);
    expect(await screen.findByText('core is held')).toBeTruthy();
    moved = true;
    // both in one look: the next poll without a change, 40 ms on, takes the mark away again
    await waitFor(() => {
      expect(screen.getByText('core is moving again')).toBeTruthy();
      expect(document.querySelector('.first-rewrite')).toBeTruthy();
    });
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
    expect(await screen.findByText(/^What is being worked on could not be read\./)).toBeTruthy();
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
    expect(screen.getByTestId('ask-confirm-q1').textContent).toContain('Send "Go" as your answer?');
    expect(routes.calls.filter((c) => c.url === '/api/fleet/owner-answer').length).toBe(0);
    fireEvent.click(screen.getByTestId('ask-confirm-send'));
    await waitFor(() => expect(screen.queryByTestId('ask-q1')).toBeNull());
    const posts = routes.calls.filter((c) => c.url === '/api/fleet/owner-answer');
    expect(posts.length).toBe(1);
    expect(JSON.parse(posts[0].opts.body)).toEqual({ id: 'q1', choice: 'go' });
  });

  it('COMP-OVERVIEW-4: Cancel on the confirmation sends nothing and the ask stays', async () => {
    const ask = { id: 'q3', title: 'Cut 2.0.29?', line: { text: 'go?', cites: [] }, options: [{ value: 'go', label: 'Go' }], src: 'owner-queue', effort: null };
    routes.handler = baseHandler(payload({ waiting: [ask] }));
    render(<FirstScreen search="?tab=review" since={null} pollMs={100000} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Go' }));
    fireEvent.click(screen.getByTestId('ask-confirm-cancel'));
    expect(screen.queryByTestId('ask-confirm-q3')).toBeNull();
    expect(screen.getByTestId('ask-q3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Go' }).disabled).toBe(false);
    expect(routes.calls.filter((c) => c.url === '/api/fleet/owner-answer').length).toBe(0);
  });

  it('COMP-OVERVIEW-4: a 401 says nothing was recorded and offers this browser\'s sign-in, coming back here', async () => {
    const ask = { id: 'q4', title: 'Pick', line: { text: 'pick', cites: [] }, options: [{ value: 'a', label: 'A' }], src: 'owner-queue', effort: null };
    routes.handler = (url, opts) => url === '/api/fleet/owner-answer' ? { __status: 401, body: { error: 'Unauthorized' } } : baseHandler(payload({ waiting: [ask] }))(url, opts);
    render(<FirstScreen search="?tab=review" since={null} pollMs={100000} />);
    fireEvent.click(await screen.findByRole('button', { name: 'A' }));
    fireEvent.click(screen.getByTestId('ask-confirm-send'));
    expect((await screen.findByRole('status')).textContent).toBe('The answer did not go through: Unauthorized. Nothing was recorded.');
    const link = screen.getByTestId('ask-signin-q4').querySelector('a');
    expect(link.getAttribute('href').startsWith('/m/pair?next=')).toBe(true);
    expect(screen.getByTestId('ask-q4')).toBeTruthy();
    expect(routes.calls.filter((c) => c.url === '/api/fleet/owner-answer').length).toBe(1);
  });

  // Astra r3: only a sign-in refusal proves nothing was written; a failed handler, a lost response or an unreadable reply
  // may follow a write, so the page must not promise "Nothing was recorded" there.
  for (const [name, reply] of [
    ['a server error (500)', () => ({ __status: 500, body: { error: 'boom' } })],
    ['a lost response', () => { throw new TypeError('Failed to fetch'); }],
    ['an unreadable reply (200 with no reply field)', () => ({ ok: 1 })],
  ]) {
    it('COMP-OVERVIEW-4: ' + name + ' says the answer could not be confirmed, never that nothing was recorded', async () => {
      const ask = { id: 'q5', title: 'Pick', line: { text: 'pick', cites: [] }, options: [{ value: 'a', label: 'A' }], src: 'owner-queue', effort: null };
      routes.handler = (url, opts) => url === '/api/fleet/owner-answer' ? reply() : baseHandler(payload({ waiting: [ask] }))(url, opts);
      render(<FirstScreen search="?tab=review" since={null} pollMs={100000} />);
      fireEvent.click(await screen.findByRole('button', { name: 'A' }));
      fireEvent.click(screen.getByTestId('ask-confirm-send'));
      const text = (await screen.findByRole('status', {}, { timeout: 3000 })).textContent;
      await waitFor(() => expect(screen.getByRole('status').textContent).not.toMatch(/Sending/));
      expect(screen.getByRole('status').textContent).toBe("Couldn't confirm your answer. Refresh Decisions before trying again.");
      expect(screen.getByRole('status').textContent).not.toMatch(/Nothing was recorded/);
      expect(screen.queryByTestId('ask-signin-q5')).toBeNull();
      expect(text).toBeTruthy();
    });
  }

  it('COMP-OVERVIEW-4: a 403 is a refusal before any write and keeps the nothing-recorded assurance', async () => {
    const ask = { id: 'q6', title: 'Pick', line: { text: 'pick', cites: [] }, options: [{ value: 'a', label: 'A' }], src: 'owner-queue', effort: null };
    routes.handler = (url, opts) => url === '/api/fleet/owner-answer' ? { __status: 403, body: { error: 'Forbidden' } } : baseHandler(payload({ waiting: [ask] }))(url, opts);
    render(<FirstScreen search="?tab=review" since={null} pollMs={100000} />);
    fireEvent.click(await screen.findByRole('button', { name: 'A' }));
    fireEvent.click(screen.getByTestId('ask-confirm-send'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('The answer did not go through: Forbidden. Nothing was recorded.'));
  });

  it('shows asks on Decisions, and says so when none wait', async () => {
    const ask = { id: 'q2', title: 'Pick one', line: { text: 'pick', cites: [] }, options: [{ value: 'a', label: 'A' }], src: 'owner-queue', effort: null };
    routes.handler = baseHandler(payload({ waiting: [ask] }));
    render(<FirstScreen search="?tab=plan" since={null} pollMs={100000} />);
    fireEvent.click(await screen.findByTestId('overview-nav-review'));
    await waitFor(() => expect(screen.getByTestId('first-screen').getAttribute('data-page')).toBe('review'));
    expect(await screen.findByTestId('ask-q2')).toBeTruthy();
    cleanup();
    routes.handler = baseHandler(payload());
    render(<FirstScreen search="?tab=review" since={null} pollMs={100000} />);
    expect(await screen.findByText('Nothing waits on you.')).toBeTruthy();
  });
});

describe('FirstScreen', () => {
  it('reads the page from ?tab=, resolves a retired page to its replacement, and defaults to the Overview home', () => {
    expect(overviewPageFromSearch('?tab=map')).toBe('plan');
    expect(overviewPageFromSearch('?tab=briefing')).toBe('home');
    expect(overviewPageFromSearch('?view=first&tab=storylines&x=1')).toBe('work');
    expect(overviewPageFromSearch('?tab=toString')).toBe('home');
    expect(overviewPageFromSearch('?tab=review')).toBe('review');
    expect(overviewPageFromSearch('?tab=nope')).toBe('home');
    expect(overviewPageFromSearch('')).toBe('home');
  });
});
