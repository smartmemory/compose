/**
 * COMP-TAB-BRIEFING-1: the Briefing tab on a fixture payload. wsFetch is mocked: no network, no live store, no claude spawn.
 * Owns N1 (no bare counts), N3/B1 (few lines at rest), N4 (rewrite in place), N7 (since you looked), B2 (Also moving names what it folds).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

const routes = { handler: null };
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => {
    const r = routes.handler(url, opts);
    if (r == null) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));

import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';
import { splitEfforts, LEAD_MAX } from '../../src/components/first/briefing/briefingRules.js';

const piece = (id, name, state = 'moving') => ({ id, name, state, line: { text: name + ' line', cites: [] }, story: null, today: { unit: null } });
const eff = (id, name, state, over = {}) => ({
  id, kind: 'wave', name, state, line: { text: name + ' is ' + state, cites: [] },
  vis: { kind: 'pips', total: 3, done: 1, running: 1 }, beats: [], next: null, updatedAt: '2026-12-14T0' + (id.length % 9) + ':00:00Z',
  pieces: [piece(id + '-p1', name + ' first piece'), piece(id + '-p2', name + ' second piece', 'done')], ...over,
});
const efforts = () => [
  eff('r', 'Release 2.0.28', 'held', { updatedAt: '2026-12-14T03:00:00Z' }),
  eff('d', 'Desk cards', 'moving', { updatedAt: '2026-12-14T02:00:00Z' }),
  eff('p', 'Product wave', 'moving', { updatedAt: '2026-12-14T04:00:00Z' }),
  eff('b', 'Ensemble boards', 'moving', { updatedAt: '2026-12-14T01:00:00Z' }),
  eff('x', 'Shape pick', 'you', { updatedAt: '2026-12-14T00:30:00Z' }),
  eff('m', 'Mail relay', 'moving', { updatedAt: '2026-12-13T10:00:00Z' }),
  eff('n', 'Docs sweep', 'next'),
  eff('c', 'Roadmap conversion', 'done'),
];
const payload = (over = {}) => ({
  asOf: '2026-12-14T05:00:00Z', since: '2026-12-14T00:00:00Z', sources: { ledger: { ok: true } },
  opening: { text: 'Core is held for a fix. 1 choice waits on you.', cites: [] },
  waiting: [{ id: 'a1', title: 'Which screen shape', line: { text: 'Pick one.', cites: [] }, options: [{ value: 'a', label: 'Briefing' }], src: 'ask:a1' }],
  efforts: efforts(), edges: [],
  done: [{ at: '2026-12-14T01:00:00Z', text: 'Roadmap conversion finished', effort: 'c', cite: 'ledger:2026-12-14:r9' }],
  doneNote: 'finished since 2026-12-14T00:00:00Z', parked: [{ name: 'GPU move', cite: 'map:gpu' }, { name: 'Old ideas', cite: 'map:ideas' }], seats: { line: '', bars: [] }, ...over,
});
const serve = (get) => { routes.handler = (url) => (url.startsWith('/api/efforts/cite') ? { cite: 'c', text: 'src line', path: 'p', line: 1 } : url.startsWith('/api/efforts') ? get() : null); };
const show = async (p, extra = {}) => {
  serve(typeof p === 'function' ? p : () => p);
  const r = render(<FirstScreen search="?tab=briefing" since={extra.since === undefined ? '2026-12-14T00:00:00Z' : extra.since} pollMs={extra.pollMs ?? 600000} />);
  await screen.findByTestId('tab-briefing');
  return r;
};
beforeEach(() => { cleanup(); resetSourceReads(); });

describe('splitEfforts', () => {
  it('leads with you, then held, then moving by newest update, at most four; the rest fold and none is lost', () => {
    const { lead, also } = splitEfforts(efforts());
    expect(lead.map((e) => e.name)).toEqual(['Shape pick', 'Release 2.0.28', 'Product wave', 'Desk cards']);
    expect(lead).toHaveLength(LEAD_MAX);
    expect(also.map((e) => e.name)).toEqual(['Ensemble boards', 'Mail relay', 'Docs sweep']);
    expect([...lead, ...also].some((e) => e.state === 'done')).toBe(false);
  });
});

describe('an ask that is its own effort', () => {
  it('shows once, in Waiting on you, not again as an effort row', async () => {
    const askEffort = eff('ask:a1', 'Which screen shape', 'you', { kind: 'ask', pieces: [] });
    await show(payload({ efforts: [askEffort, ...efforts()], waiting: [{ ...payload().waiting[0], effort: 'ask:a1' }] }));
    expect(screen.getAllByTestId('ask-a1')).toHaveLength(1);
    expect(screen.queryByTestId('effort-ask:a1')).toBeNull();
    expect(splitEfforts([askEffort], [{ id: 'a1', effort: 'ask:a1' }]).lead).toEqual([]);
  });
});

describe('Briefing at rest', () => {
  it('shows the bands in order with at most nine at-rest lines, four efforts, and every folded effort named (N3, B1, B2)', async () => {
    await show(payload());
    const root = screen.getByTestId('tab-briefing');
    const lines = [...root.querySelectorAll('[data-line]')].map((n) => n.getAttribute('data-line'));
    expect(lines).toEqual(['opening', 'waiting', 'effort', 'effort', 'effort', 'effort', 'also', 'done', 'parked']);
    const also = screen.getByTestId('briefing-also').textContent;
    for (const n of ['Ensemble boards', 'Mail relay', 'Docs sweep']) expect(also).toContain(n);
    expect(screen.queryByTestId('also-open')).toBeNull();
    fireEvent.click(within(screen.getByTestId('briefing-also')).getByRole('button'));
    expect(within(screen.getByTestId('also-open')).getByRole('button', { name: /Unfold Mail relay/ })).toBeTruthy();
  });

  it('N1: no number or bar sits without a named thing; every picture has words beside it (N2)', async () => {
    await show(payload());
    const root = screen.getByTestId('tab-briefing');
    for (const n of root.querySelectorAll('*')) {
      if (n.children.length === 0 && /^\s*\d+\s*$/.test(n.textContent)) throw new Error('bare count: ' + n.outerHTML);
    }
    for (const v of root.querySelectorAll('[data-testid="effort-visual"]')) expect(v.textContent).toMatch(/\d+ of \d+ done/);
    for (const e of root.querySelectorAll('[data-testid^="effort-"]')) expect(e.textContent.length).toBeGreaterThan(10);
  });
});

describe('Done since you looked (N7)', () => {
  it('lists what finished after the last look with its time and opens the effort in place', async () => {
    await show(payload());
    const done = screen.getByTestId('briefing-done');
    expect(done.textContent).toContain('Roadmap conversion finished');
    fireEvent.click(within(done).getAllByRole('button').find((b) => /Roadmap conversion finished/.test(b.textContent)));
    expect(within(screen.getByTestId('done-open')).getByRole('button', { name: /Unfold Roadmap conversion/ })).toBeTruthy();
  });
  it('says "first visit" in words, never an empty list, and says so when nothing finished', async () => {
    await show(payload({ since: null, done: [] }), { since: null });
    expect(screen.getByTestId('briefing-done').textContent).toMatch(/First visit/);
    cleanup(); resetSourceReads();
    await show(payload({ done: [] }));
    expect(screen.getByTestId('briefing-done').textContent).toMatch(/Nothing has finished since you last looked/);
  });
  it('N10: a missing parked list is said in words', async () => {
    await show(payload({ parked: [] }));
    expect(screen.getByTestId('briefing-parked').textContent).toMatch(/Nothing is parked/);
  });
});

describe('N4: a source change rewrites in place', () => {
  it('rewrites the changed line with the fade, keeps an opened effort open, adds a new done entry', async () => {
    let n = 0;
    await show(() => (n++ < 1 ? payload() : payload({
      opening: { text: 'Core is released. 1 choice waits on you.', cites: [] },
      done: [{ at: '2026-12-14T04:50:00Z', text: 'Desk card shipped', effort: 'd', cite: 'ledger:2026-12-14:r10' }, ...payload().done],
    })), { pollMs: 80 });
    fireEvent.click(screen.getByRole('button', { name: /Unfold Release 2.0.28/ }));
    expect(screen.getByTestId('pieces-r')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('briefing-opening').textContent).toContain('Core is released'));
    expect(screen.getByTestId('briefing-opening').querySelector('[data-rewrite="true"]')).toBeTruthy();
    expect(screen.getByTestId('pieces-r')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('briefing-done').textContent).toContain('Desk card shipped'));
    expect(screen.getByTestId('briefing-done').querySelector('[data-rewrite="true"]')).toBeTruthy();
  });
});
