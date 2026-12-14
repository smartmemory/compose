/**
 * COMP-TAB-STORYLINES-1: the Storylines tab. wsFetch is mocked: no network, no live store, no claude spawn.
 * Owns: N1 (no bare count), N2 (picture with words), N4 (in-place rewrite, open pieces stay open), N5 (asks at 0 steps),
 * N6 (layers 1 to 4), S1 (every moment has time and words), S2 (two-line clamp, full text one hover away).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';

const routes = { handler: null };
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url, opts) => {
    const r = routes.handler(url, opts);
    if (r == null) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r };
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));

import StorylinesTab from '../../src/components/first/storylines/StorylinesTab.jsx';
import { momentsOf, opacityFor, pieceOfBeat, timeWords } from '../../src/components/first/storylines/storylinesRules.js';
import { EffortsContext } from '../../src/components/first/shared/EffortsContext.js';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';

const beat = (i, text, kind = 'done', at = '2026-12-13T10:0' + i + ':00Z') => ({ at, text: 's1-chat: ' + text, kind, cite: 'ledger:2026-12-13:r' + i });
const effort = (over = {}) => ({
  id: 'release:2.0.28', kind: 'release', name: 'Release 2.0.28', state: 'held',
  line: { text: 'Release 2.0.28: core is held for review', cites: ['ledger:2026-12-13:r4'] },
  vis: { kind: 'chain', nodes: [{ id: 'core', state: 'held' }, { id: 'web', state: 'done' }, { id: 'maya', state: 'done' }] },
  beats: [beat(1, 'You said go', 'you'), beat(2, 'Web and Maya went live'), beat(3, 'Review caught a rule bug in core', 'held'), beat(4, 'Fix written', 'moving')],
  next: 'Land core after the review', updatedAt: '2026-12-13T10:04:00Z',
  pieces: [{ id: 'core', name: 'core', state: 'held', line: { text: 'core waits on review', cites: [] }, story: null, today: { unit: 'UNIT-1' } }],
  ...over,
});
const quiet = () => effort({ id: 'block:compose', kind: 'block', name: 'Compose screen', state: 'moving', beats: [], next: null, line: { text: 'Compose screen: 3 of 5 units done', cites: [] }, vis: { kind: 'pips', total: 5, done: 3 }, pieces: [] });
const payload = (over = {}) => ({
  asOf: '2026-12-14T00:00:00Z', since: null, sources: { ledger: { ok: true } }, opening: { text: '1 choice waits on you. Release 2.0.28 is held; the rest is moving.', cites: [] },
  waiting: [{ id: 'ask:1', title: 'Ship the desk card?', line: { text: 'Desk card waits on your answer', cites: [] }, options: [{ label: 'Ship it', value: 'ship' }, { label: 'Hold', value: 'hold' }], src: 'ask:1' }],
  efforts: [effort(), quiet()], edges: [], done: [], parked: [{ name: 'Roadmap import', cite: 'ledger:2026-12-13:r9' }], seats: { line: '', bars: [] }, ...over,
});
const record = { id: 'UNIT-1', title: 'Core landing', why: { text: 'land refused on core: red test' }, waitsOn: [], verdicts: { review: { line: 'VERDICT: HIGH=0', file: 'review.md', count: 1 }, report: {} },
  events: [{ t: Date.parse('2026-12-14T01:00:00Z'), what: 'job j1 started', source: 'job' }], job: { label: 'j1', session: 'sess-a', status: 'running' }, jobCount: 1 };
const withCtx = (ui, ctx = {}) => <EffortsContext.Provider value={{ changed: new Set(), version: 0, openRoom: null, ...ctx }}>{ui}</EffortsContext.Provider>;
const card = (id) => screen.getByTestId('effort-' + id);

beforeEach(() => { cleanup(); resetSourceReads(); routes.handler = (url) => (url.startsWith('/api/units/UNIT-1/record') ? record : url.startsWith('/api/efforts/cite') ? { cite: 'x', text: 'ledger line', path: 'p', line: 1 } : null); });

describe('Storylines at rest', () => {
  it('N5: the ask shows at 0 steps with its options as buttons', () => {
    render(withCtx(<StorylinesTab data={payload()} />));
    const band = screen.getByTestId('waiting-on-you');
    expect(within(band).getByRole('button', { name: 'Ship it' })).toBeTruthy();
    expect(within(band).getByRole('button', { name: 'Hold' })).toBeTruthy();
  });

  it('S1: every moment shows a time and its words; the newest is the largest and the older ones are fainter', () => {
    render(withCtx(<StorylinesTab data={payload()} />));
    const beats = within(screen.getByTestId('track-release:2.0.28')).getAllByTestId('beat');
    expect(beats).toHaveLength(4);
    for (const b of beats) {
      expect(within(b).getByTestId('beat-time').textContent).toMatch(/\d\d:\d\d|time not recorded/);
      expect(b.textContent.length).toBeGreaterThan(8);
    }
    expect(beats.map((b) => b.dataset.latest)).toEqual([undefined, undefined, undefined, 'true']);
    const op = beats.map((b) => parseFloat(b.style.opacity));
    expect(op).toEqual([...op].sort((a, b) => a - b));
    expect(screen.getByText('Fix written')).toBeTruthy();
    expect(within(screen.getByTestId('track-release:2.0.28')).getByTestId('beat-next').textContent).toMatch(/Land core after the review/);
  });

  it('a moment with no time says so in words, never blank', () => {
    const e = effort({ beats: [{ at: null, text: 's1-chat: Fix written', kind: 'done', cite: 'ledger:2026-12-13:r8' }] });
    render(withCtx(<StorylinesTab data={payload({ efforts: [e] })} />));
    expect(screen.getByTestId('beat-time').textContent).toBe('time not recorded');
  });

  it('a quiet effort shows its last moment with a time and the words quiet, never a blank strip', () => {
    render(withCtx(<StorylinesTab data={payload()} />));
    const track = screen.getByTestId('track-block:compose');
    expect(within(track).getAllByTestId('beat')).toHaveLength(1);
    expect(track.textContent).toMatch(/quiet, last moment/);
    expect(track.textContent).toMatch(/Compose screen: 3 of 5 units done/);
  });

  it('N1 and N2: every number at rest sits in a strip that names its effort, and the picture has its words', () => {
    render(withCtx(<StorylinesTab data={payload()} />));
    for (const e of payload().efforts) {
      const a = card(e.id);
      expect(a.textContent).toContain(e.name);
      const nums = a.textContent.match(/\d+ of \d+ done/g) ?? [];
      expect(nums.length).toBeGreaterThan(0);
    }
    expect(card('release:2.0.28').textContent).toMatch(/2 of 3 done/);
    expect(card('block:compose').textContent).toMatch(/3 of 5 done/);
    // bare-count guard: no element whose whole text is a count with no name beside it
    const bare = [...document.querySelectorAll('span,p,div,li')].filter((n) => n.children.length === 0 && /^\s*\d+\s*(held|waiting|moving|done|choices?|running|ready)?\s*$/i.test(n.textContent));
    expect(bare.map((n) => n.textContent)).toEqual([]);
  });

  it('S2: captions clamp to two lines in the stylesheet and the full text is one hover away', () => {
    render(withCtx(<StorylinesTab data={payload({ efforts: [effort({ beats: [beat(1, 'x '.repeat(80))] })] })} />));
    const css = document.querySelector('style').textContent;
    expect(css).toMatch(/-webkit-line-clamp: 2/);
    expect(document.querySelector('.sl-cap').getAttribute('title')).toContain('x x x');
  });

  it('N3: only waiting, held and moving efforts are strips at rest; the rest is one named step away', () => {
    const efforts = [effort(), quiet(), effort({ id: 'w:done', name: 'Old wave', state: 'done' }), effort({ id: 'w:next', name: 'Next wave', state: 'next' })];
    render(withCtx(<StorylinesTab data={payload({ efforts })} />));
    expect(screen.queryByTestId('effort-w:done')).toBeNull();
    const more = screen.getByRole('button', { name: 'Also: Old wave, Next wave' });
    fireEvent.click(more);
    expect(screen.getByTestId('effort-w:done')).toBeTruthy();
  });

  it('N10: an effort whose source could not be read names it in words and still shows its moments', () => {
    render(withCtx(<StorylinesTab data={payload({ efforts: [effort({ missing: ['stratum (flow file unreadable)'] })] })} />));
    expect(card('release:2.0.28').textContent).toMatch(/Not read: stratum \(flow file unreadable\)/);
    expect(within(screen.getByTestId('track-release:2.0.28')).getAllByTestId('beat')).toHaveLength(4);
  });

  it('keeps the parked row and the opening line', () => {
    render(withCtx(<StorylinesTab data={payload()} />));
    expect(screen.getByTestId('storylines-parked').textContent).toMatch(/Roadmap import/);
    expect(screen.getByTestId('storylines-opening').textContent).toMatch(/Release 2.0.28 is held/);
  });
});

describe('Storylines unfold (N6)', () => {
  it('opens pieces, story, today, jumps to the day chart; Esc folds one layer at a time', async () => {
    const openRoom = vi.fn();
    render(withCtx(<StorylinesTab data={payload()} />, { openRoom }));
    fireEvent.click(screen.getByRole('button', { name: /Unfold Release 2.0.28/ }));
    expect(screen.getByTestId('pieces-release:2.0.28')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'core' }));
    expect(await screen.findByText('Core landing')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Today: jobs, reviews, timeline/ }));
    expect(await screen.findByText(/VERDICT: HIGH=0/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open it in the day chart' }));
    expect(openRoom).toHaveBeenCalledWith('day', { kind: 'unit', id: 'UNIT-1' });
    const art = card('release:2.0.28');
    fireEvent.keyDown(art, { key: 'Escape' });
    expect(screen.queryByTestId('today-panel')).toBeNull();
    fireEvent.keyDown(art, { key: 'Escape' });
    expect(screen.queryByTestId('story-panel')).toBeNull();
    fireEvent.keyDown(art, { key: 'Escape' });
    expect(screen.queryByTestId('pieces-release:2.0.28')).toBeNull();
  });

  it('a moment that names a piece opens that piece story in one click', async () => {
    const e = effort({ beats: [beat(1, 'UNIT-1 landed on main')] });
    render(withCtx(<StorylinesTab data={payload({ efforts: [e] })} />));
    fireEvent.click(screen.getByText('UNIT-1 landed on main'.replace('UNIT-1', 'UNIT-1')).closest('[data-testid="beat"]'));
    expect(await screen.findByText('Core landing')).toBeTruthy();
  });
});

describe('Storylines dynamic (N4)', () => {
  it('a changed line rewrites in place, an opened piece stays open, a new moment slides in', () => {
    const { rerender } = render(withCtx(<StorylinesTab data={payload()} />));
    fireEvent.click(screen.getByRole('button', { name: /Unfold Release/ }));
    fireEvent.click(screen.getByRole('button', { name: 'core' }));
    const next = payload({ efforts: [effort({ line: { text: 'Release 2.0.28: core landed', cites: [] }, beats: [...effort().beats, beat(5, 'Core landed')] }), quiet()] });
    rerender(withCtx(<StorylinesTab data={next} />, { changed: new Set(['effort:release:2.0.28']), version: 2 }));
    expect(screen.getByText('Release 2.0.28: core landed').closest('[data-rewrite]')).toBeTruthy();
    expect(screen.getByTestId('story-panel')).toBeTruthy();
    const beats = within(screen.getByTestId('track-release:2.0.28')).getAllByTestId('beat');
    expect(beats).toHaveLength(5);
    expect(beats[4].className).toMatch(/sl-enter/);
    expect(beats[3].className).not.toMatch(/sl-enter/);
    expect(beats[4].dataset.latest).toBe('true');
  });
});

describe('storylinesRules', () => {
  it('timeWords, opacityFor, pieceOfBeat, momentsOf', () => {
    expect(timeWords(null)).toBe('time not recorded');
    expect(opacityFor(0)).toBe(1);
    expect(opacityFor(99)).toBe(0.28);
    expect(pieceOfBeat({ text: 'x UNIT-1 y' }, [{ id: 'a', name: 'zz', today: { unit: 'UNIT-1' } }])).toBe('a');
    expect(pieceOfBeat({ text: 'xUNIT-1y' }, [{ id: 'a', name: 'zz', today: { unit: 'UNIT-1' } }])).toBe(null);
    expect(momentsOf(quiet()).quiet).toBe(true);
  });
  it('the tab file names no live store and spawns nothing', () => {
    const src = readFileSync('src/components/first/storylines/Strip.jsx', 'utf8') + readFileSync('src/components/first/storylines/StorylinesTab.jsx', 'utf8');
    expect(src).not.toMatch(/child_process|\.compose\/data|evidence\.jsonl|spawn\(/);
  });
});
