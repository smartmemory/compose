/**
 * overview-port.test.jsx — COMP-OVERVIEW-1 plan section 2: the coverage of the retired Briefing, Map and Storylines pages
 * and the unfold, ported to the Overview before they are deleted. Evidence (a sentence's source one click away, the
 * source-title fallback, an unreadable feed in words), history (an effort's recorded moments with times, a route to Day, a
 * step's jump to the day chart), standalone asks (shown once, with their options) and answer handling (one owner-answer
 * post, the ask leaves on the next reading). wsFetch is mocked: no network, no live store, no claude spawn.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within, act } from '@testing-library/react';

const routes = { handler: null, calls: [] };
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => {
    routes.calls.push({ url, opts });
    const r = routes.handler(url, opts);
    if (r == null) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
  pairLinkBackTo: (p) => '/m/pair?next=' + encodeURIComponent(p),
}));

import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import SourceCite from '../../src/components/first/shared/SourceCite.jsx';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { changedKeys } from '../../src/components/first/useEfforts.js';
import { withoutAnswerable } from '../../src/overview/links.js';
import { historyOf } from '../../src/overview/History.jsx';

const beat = (i, text, kind = 'done', at = '2026-12-13T10:0' + i + ':00Z') => ({ at, text, kind, cite: 'ledger:2026-12-13:r' + i });
const effort = (over = {}) => ({
  id: 'wave:W1', kind: 'wave', name: 'Release 2.0.28', state: 'held',
  line: { text: 'core is held for review', cites: ['ledger:2026-12-13:r1'] },
  vis: null, beats: [beat(1, 'You said go', 'you'), beat(3, 'Review caught a rule bug'), { at: null, text: 'An undated note', kind: 'done', cite: 'ledger:x' }],
  next: 'Land core after the review', updatedAt: '2026-12-13T10:04:00Z',
  pieces: [{ id: 'core', name: 'Core landing', state: 'held', line: { text: 'core waits on review', cites: ['ledger:2026-12-13:r1'] }, story: null, today: { unit: 'UNIT-1' } },
    { id: 'docs', name: 'Docs flip', state: 'next', line: { text: 'Docs flip', cites: [] }, story: null, today: { unit: null } }],
  ...over,
});
const askEffort = { id: 'ask:a1', kind: 'ask', name: 'Which screen shape', state: 'you', line: { text: 'Which screen shape', cites: [] }, vis: null, beats: [], next: null, updatedAt: null, pieces: [] };
const ask = (id, over = {}) => ({ id, title: 'Cut 2.0.28?', line: { text: 'Release 2.0.28 waits on a go', cites: [] }, options: [{ value: 'go', label: 'Go' }, { value: 'hold', label: 'Hold' }], src: 'owner-queue', effort: null, ...over });
const payload = (over = {}) => ({
  asOf: '2026-12-14T00:00:00Z', since: null, sources: { ledger: { ok: true } }, opening: { text: '', cites: [] },
  waiting: [], efforts: [effort()], edges: [], done: [], doneNote: 'first visit', parked: [], seats: { line: '', bars: [] }, ...over,
});
const baseHandler = (p) => (url) => {
  if (url.startsWith('/api/efforts/cite')) return { cite: 'ledger:2026-12-13:r1', text: 'core held until review', path: 'ledger/2026-12-13.jsonl', line: 7 };
  if (url.startsWith('/api/efforts')) return typeof p === 'function' ? p() : p;
  if (url.endsWith('/review')) return { inReview: [] }; // read, and none waits: "nothing" is said only then (A08-F4)
  return null;
};
const openEffort = async (id) => {
  fireEvent.click(await screen.findByTestId('overview-effort-' + id));
  return screen.findByTestId('overview-drawer');
};

beforeEach(() => {
  cleanup(); routes.calls = []; routes.handler = baseHandler(payload()); resetSourceReads(); resetFleetPoller();
  window.history.replaceState(null, '', '/?view=first');
});

describe('evidence', () => {
  it('a click shows the source of a sentence; no cites means plain text', async () => {
    render(<><SourceCite text="core held" cites={['ledger:2026-12-13:r1']} /><SourceCite text="plain title" cites={[]} /></>);
    fireEvent.click(screen.getByTestId('source-cite'));
    expect(await screen.findByText('core held until review')).toBeTruthy();
    expect(screen.getByText(/ledger\/2026-12-13.jsonl:7/)).toBeTruthy();
    expect(screen.getAllByTestId('source-cite').length).toBe(1);
  });

  it("the effort drawer shows the effort's cited line, its source one click away", async () => {
    render(<FirstScreen search="?tab=work" since={null} pollMs={100000} />);
    const drawer = await openEffort('wave:W1');
    const line = within(drawer).getByTestId('overview-effort-line');
    expect(line.textContent).toContain('core is held for review');
    fireEvent.click(within(line).getByTestId('source-cite'));
    expect(await screen.findByText('core held until review')).toBeTruthy();
  });

  it('a payload with no model text shows the source title; an unreadable feed says so in words', async () => {
    routes.handler = baseHandler(payload({ efforts: [effort({ line: { text: 'Release 2.0.28', cites: [] } })] }));
    render(<FirstScreen search="?tab=work" since={null} pollMs={100000} />);
    const drawer = await openEffort('wave:W1');
    expect(within(drawer).getByTestId('overview-effort-line').textContent).toBe('Release 2.0.28');
    cleanup();
    routes.handler = () => null;
    render(<FirstScreen search="" since={null} pollMs={100000} />);
    expect(await screen.findByText(/^What is being worked on could not be read\./)).toBeTruthy();
  });

  it("a polled reading rewrites the open effort's line in place, without a reload (effort refresh)", async () => {
    let n = 0;
    routes.handler = baseHandler(() => (n++ < 1 ? payload() : payload({ efforts: [effort({ line: { text: 'core is moving again', cites: [] } })] })));
    render(<FirstScreen search="?tab=work" since={null} pollMs={40} />);
    const drawer = await openEffort('wave:W1');
    await waitFor(() => expect(within(drawer).getByTestId('overview-effort-line').textContent).toBe('core is moving again'));
    expect(screen.getByTestId('overview-drawer')).toBe(drawer);
  });

  it('A02-F6: Back to another page closes the open panel; Back onto the same page keeps it', async () => {
    window.history.replaceState(null, '', '/?view=first&tab=work');
    render(<FirstScreen search="?view=first&tab=work" since={null} pollMs={100000} />);
    await openEffort('wave:W1');
    const land = (url) => act(async () => { window.history.replaceState(null, '', url); window.dispatchEvent(new PopStateEvent('popstate')); });
    await land('/?view=first&tab=work&keep=1');
    expect(screen.getByTestId('overview-drawer')).toBeTruthy();
    await land('/?view=first');
    expect(screen.getByTestId('first-screen').getAttribute('data-page')).toBe('home');
    expect(screen.queryByTestId('overview-drawer')).toBeNull();
  });

  it('changedKeys names only the lines whose text changed', () => {
    const a = payload(); const b = payload({ efforts: [effort({ line: { text: 'core is moving', cites: [] } })] });
    expect([...changedKeys(a, b)]).toEqual(['effort:wave:W1']);
    expect(changedKeys(null, b).size).toBe(0);
  });
});

describe('history', () => {
  it('lists every recorded moment newest first with its time and words, an undated one in words, and what comes next', async () => {
    render(<FirstScreen search="?tab=work" since={null} pollMs={100000} />);
    const drawer = await openEffort('wave:W1');
    const moments = within(drawer).getAllByTestId('overview-history-moment').map((li) => li.textContent);
    expect(moments).toHaveLength(3);
    expect(moments[0]).toContain('Review caught a rule bug');
    expect(moments[1]).toContain('You said go');
    expect(moments[2]).toMatch(/^time not recorded An undated note/);
    expect(within(drawer).getByText('Next: Land core after the review')).toBeTruthy();
    expect(historyOf([{ at: null }, { at: '2026-12-13T10:01:00Z' }]).map((b) => b.at)).toEqual(['2026-12-13T10:01:00Z', null]);
  });

  it('an effort with no moments says so; Day history opens Day', async () => {
    const onNavigate = vi.fn();
    routes.handler = baseHandler(payload({ efforts: [effort({ beats: [] })] }));
    render(<FirstScreen search="?tab=work" since={null} pollMs={100000} onNavigate={onNavigate} />);
    const drawer = await openEffort('wave:W1');
    expect(within(drawer).getByText('No moments are recorded for this effort yet.')).toBeTruthy();
    fireEvent.click(within(drawer).getByTestId('overview-day-history'));
    expect(onNavigate).toHaveBeenCalledWith('day');
  });

  it("a step opens in the day chart focused on its unit; a step with no unit says so in words", async () => {
    const onOpenRoom = vi.fn();
    render(<FirstScreen search="?tab=work" since={null} pollMs={100000} onOpenRoom={onOpenRoom} />);
    let drawer = await openEffort('wave:W1');
    fireEvent.click(within(drawer).getByText('Core landing'));
    await waitFor(() => expect(screen.getByTestId('overview-step-day')).toBeTruthy());
    fireEvent.click(screen.getByTestId('overview-step-day'));
    expect(onOpenRoom).toHaveBeenCalledWith('day', expect.objectContaining({ kind: 'unit', id: 'UNIT-1' }));
    fireEvent.click(screen.getByText('Back'));
    drawer = screen.getByTestId('overview-drawer');
    fireEvent.click(within(drawer).getAllByText('Docs flip')[0].closest('button'));
    expect(await screen.findByText(/No unit is named for this step/)).toBeTruthy();
  });
});

describe('standalone asks', () => {
  it('an ask that is its own effort shows once, on Decisions with its options, not again as a work row', async () => {
    routes.handler = baseHandler(payload({ efforts: [askEffort, effort()], waiting: [ask('a1', { effort: 'ask:a1' })] }));
    render(<FirstScreen search="?tab=work" since={null} pollMs={100000} />);
    await screen.findByTestId('overview-effort-wave:W1');
    expect(screen.queryByTestId('overview-effort-ask:a1')).toBeNull();
    fireEvent.click(screen.getByTestId('overview-nav-review'));
    expect(await screen.findAllByTestId('ask-a1')).toHaveLength(1);
    const band = screen.getByTestId('ask-a1');
    expect(within(band).getByRole('button', { name: 'Go' })).toBeTruthy();
    expect(within(band).getByRole('button', { name: 'Hold' })).toBeTruthy();
  });

  it('an ask effort whose ask record is missing, or while the asks feed is down, stays listed', () => {
    expect(withoutAnswerable([askEffort], []).map((e) => e.id)).toEqual(['ask:a1']);
    expect(withoutAnswerable([askEffort], null).map((e) => e.id)).toEqual(['ask:a1']);
    expect(withoutAnswerable([askEffort], [{ id: 'a1', effort: 'ask:a1' }])).toEqual([]);
  });
});

describe('answer handling', () => {
  it('answers through the owner-answer route once and the ask leaves on the next reading', async () => {
    let answered = false;
    routes.handler = (url, opts) => {
      if (url === '/api/fleet/owner-answer') { answered = true; return { reply: 'accepted' }; }
      return baseHandler(() => payload({ waiting: answered ? [] : [ask('q1')] }))(url, opts);
    };
    render(<FirstScreen search="?tab=review" since={null} pollMs={40} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Go' }));
    fireEvent.click(screen.getByTestId('ask-confirm-send')); // COMP-OVERVIEW-4: confirmed before it is sent
    await waitFor(() => expect(screen.queryByTestId('ask-q1')).toBeNull());
    const posts = routes.calls.filter((c) => c.url === '/api/fleet/owner-answer');
    expect(posts.length).toBe(1);
    expect(JSON.parse(posts[0].opts.body)).toEqual({ id: 'q1', choice: 'go' });
  });

  it('says so in words when nothing waits on you', async () => {
    render(<FirstScreen search="?tab=review" since={null} pollMs={100000} />);
    expect(await screen.findByText('Nothing waits on you.')).toBeTruthy();
  });
});
