/**
 * COMP-TAB-MAP-1: the Map tab. Cards by name and state word, only payload lines (each labelled and sourced), "Also moving"
 * past the cap with no overlap, the four layers, Esc folding, a polled change rewriting one line in place, and a bare-count
 * guard. wsFetch is mocked: no network, no live store, no claude spawn.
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

import { STATE_WORDS } from '../../src/components/first/shared/unfoldLayers.js';
import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import MapTab from '../../src/components/first/map/MapTab.jsx';
import { EffortsContext } from '../../src/components/first/shared/EffortsContext.js';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';
import { ALSO_ID, edgeGeometry, focusLayout, foldCards, gridLayout, mapCards, overlaps, sortEdges } from '../../src/components/first/map/mapLayout.js';

// ---- fixtures -------------------------------------------------------------------------------------------------------
const piece = (w, id, name, state, unit = null) => ({ id: w + '#' + id, name, state, line: { text: name + ': ' + state, cites: ['wave:' + w + '#' + id] }, story: null, today: { unit } });
const effort = (id, name, state, over = {}) => ({
  id, kind: 'wave', name, state, line: { text: name + ' is ' + state, cites: ['ledger:2026-12-13:' + id] },
  vis: { kind: 'steps', nodes: [{ id: 'a', state: 'done' }, { id: 'b', state: 'running' }] }, beats: [], next: null,
  pieces: [], updatedAt: '2026-12-13T10:00:00Z', ...over,
});
const desk = effort('DESK-WAVE', 'Desk cards', 'moving', {
  pieces: [piece('DESK-WAVE', 'canvas', 'Canvas card', 'done', 'UNIT-1'), piece('DESK-WAVE', 'decision', 'Decision', 'wait'), piece('DESK-WAVE', 'speak', 'Speak-mode menu', 'moving')],
});
const product = effort('PRODUCT-WAVE', 'Product wave', 'moving');
const release = effort('REL-2.0.28', 'Release 2.0.28', 'held');
const payload = (over = {}) => ({
  asOf: '2026-12-14T00:00:00Z', since: '2026-12-13T00:00:00Z', sources: { ledger: { ok: true } }, opening: { text: 'x', cites: [] },
  waiting: [{ id: 'q1', title: 'Which Compose screen shape', line: { text: 'Which Compose screen shape (holds Product wave)', cites: ['ask:q1'] }, options: [{ value: 'b', label: 'The Map' }], src: 'owner-queue', effort: 'PRODUCT-WAVE' }],
  efforts: [release, desk, product],
  edges: [
    { from: 'ask:q1', to: 'PRODUCT-WAVE', label: 'waits on your answer', cite: 'ask:q1' },
    { from: 'DESK-WAVE#canvas', to: 'DESK-WAVE#decision', label: 'comes before', cite: 'wave:DESK-WAVE#decision' },
  ],
  done: [{ at: '2026-12-13T18:00:00Z', text: 'Canvas card (Desk cards)', effort: 'DESK-WAVE', cite: 'wave:DESK-WAVE#canvas' }],
  doneNote: 'since 2026-12-13', parked: [{ name: 'Trader', cite: 'block:trader' }], seats: { line: '', bars: [] }, ...over,
});
const record = { id: 'UNIT-1', title: 'Canvas card for desk Maya', why: { text: 'designed at 18:30' }, waitsOn: [], verdicts: { review: { line: 'VERDICT: CLEAN', file: 'review.md', count: 1 }, report: {} }, events: [{ t: Date.parse('2026-12-13T18:30:00Z'), what: 'job c1 done', source: 'job' }], job: { label: 'c1', session: 'desk-s', status: 'done' }, jobCount: 1 };
const handler = (p) => (url) => {
  if (url.startsWith('/api/efforts/cite')) return { cite: 'ask:q1', text: 'owner queue row q1', path: 'owner-queue.jsonl', line: 3 };
  if (url.startsWith('/api/efforts')) return typeof p === 'function' ? p() : p;
  if (url.startsWith('/api/units/UNIT-1/record')) return record;
  return null;
};
const withCtx = (ui, ctx = {}) => <EffortsContext.Provider value={{ changed: new Set(), version: 0, openRoom: null, ...ctx }}>{ui}</EffortsContext.Provider>;
const boxOf = (el) => { const m = /translate\((-?\d+(?:\.\d+)?)px, (-?\d+(?:\.\d+)?)px\)/.exec(el.style.transform); return { x: +m[1], y: +m[2], w: parseFloat(el.style.width), h: parseFloat(el.style.height) }; };
const restCards = () => [...document.querySelectorAll('[data-testid^="map-card-"]')];

beforeEach(() => { cleanup(); routes.calls = []; routes.handler = handler(payload()); resetSourceReads(); });

// ---- at rest --------------------------------------------------------------------------------------------------------
describe('Map at rest', () => {
  it('one card per effort with its state in words, the ask that holds one, parked, done and a worded key', () => {
    render(withCtx(<MapTab data={payload()} />));
    for (const [id, word] of [['REL-2.0.28', 'held'], ['DESK-WAVE', 'moving'], ['PRODUCT-WAVE', 'moving'], ['ask:q1', 'waits on you']]) {
      const c = screen.getByTestId('map-card-' + id);
      expect(c.textContent).toContain(word); // N2: the colour bar never carries state alone
    }
    expect(screen.getByTestId('map-card-ask:q1').textContent).toContain('Your choice: The Map');
    expect(screen.getByTestId('waiting-on-you').textContent).toContain('Which Compose screen shape'); // N5 at 0 steps
    expect(screen.getByTestId('map-parked').textContent).toContain('Trader');
    expect(screen.getByTestId('map-done').textContent).toContain('Canvas card (Desk cards)');
    expect(screen.getByTestId('map-key').textContent).toMatch(/waits on you.*held.*moving.*next.*done/);
  });

  it('an open ask tied to no effort (served as an effort of kind ask) renders as its ask card, never crashes the map', () => {
    // COMP-OVERVIEW-1: the efforts reader lists an unattached ask as its own effort with id 'ask:<id>' and no ask field;
    // the card read card.ask.title and the whole panel showed PANEL CRASHED.
    const lone = { id: 'q2', title: 'Ship the Overview', line: { text: 'Ship the Overview as home', cites: ['ask:q2'] }, options: [{ value: 'go', label: 'Go' }], src: 'owner-queue' };
    const askEffort = effort('ask:q2', 'Ship the Overview', 'you', { kind: 'ask' });
    const data = payload({ waiting: [...payload().waiting, lone], efforts: [askEffort, release, desk, product] });
    expect(mapCards(data).find((c) => c.id === 'ask:q2').ask).toBe(lone);
    render(withCtx(<MapTab data={data} />));
    expect(screen.getByTestId('map-card-ask:q2').textContent).toContain('Your choice: Go');
  });

  it('an ask effort whose ask record is missing still renders as an effort card', () => {
    const askEffort = effort('ask:gone', 'An ask no longer waiting', 'you', { kind: 'ask' });
    render(withCtx(<MapTab data={payload({ efforts: [askEffort, release] })} />));
    expect(screen.getByTestId('map-card-ask:gone').textContent).toContain('An ask no longer waiting is you');
  });

  it('M1: draws only payload lines between cards, each with its label and source; a piece edge inside one card is not a card line', () => {
    render(withCtx(<MapTab data={payload()} />));
    const lines = screen.getAllByTestId('map-edge');
    expect(lines.length).toBe(1);
    expect(lines[0].dataset).toMatchObject({ from: 'ask:q1', to: 'PRODUCT-WAVE', label: 'waits on your answer', cite: 'ask:q1' });
    expect(lines[0].querySelector('[data-testid="source-cite"]')).toBeTruthy();
    for (const l of lines) { expect(l.dataset.label).toBeTruthy(); expect(l.dataset.cite).toBeTruthy(); }
  });

  it('M1: with no edge source between two efforts no line is drawn; an edge with no cite is dropped with one WARNING', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(withCtx(<MapTab data={payload({ waiting: [], edges: [{ from: 'DESK-WAVE', to: 'PRODUCT-WAVE', label: 'feels related' }] })} />));
    expect(screen.queryAllByTestId('map-edge').length).toBe(0);
    expect(warn.mock.calls.some((c) => /WARNING 1 edge\(s\) not drawn/.test(c[0]))).toBe(true);
    warn.mockRestore();
  });

  it('N1: every number at rest sits inside a box that names an effort, piece or list', () => {
    render(withCtx(<MapTab data={payload()} />));
    const map = screen.getByTestId('map-canvas');
    const leaves = [...map.querySelectorAll('*')].filter((el) => el.children.length === 0 && /\d/.test(el.textContent));
    expect(leaves.length).toBeGreaterThan(0); // the step words "1 of 2 done" and the release name carry digits
    for (const el of leaves) expect(el.closest('[data-named]')?.dataset.named, el.textContent).toBeTruthy();
    // and no line is a bare count
    for (const el of leaves) expect(el.textContent.trim()).not.toMatch(/^\d+\s*(held|moving|done|running|efforts?)?$/);
  });
});

// ---- M2: many efforts -----------------------------------------------------------------------------------------------
describe('M2: past the cap', () => {
  const many = Array.from({ length: 12 }, (_, i) => effort('E' + i, 'Effort number ' + String.fromCharCode(65 + i), i < 2 ? 'held' : i < 9 ? 'moving' : 'done', { updatedAt: '2026-12-13T' + String(10 + i).padStart(2, '0') + ':00:00Z' }));

  it('keeps 7 cards plus "Also moving" naming the 5 quietest; no two cards overlap at any width', () => {
    const data = payload({ waiting: [], edges: [], efforts: many });
    const { shown, folded } = foldCards(mapCards(data));
    expect(shown.length).toBe(8);
    expect(shown.at(-1).id).toBe(ALSO_ID);
    expect(folded.map((c) => c.id)).toEqual(['E3', 'E2', 'E11', 'E10', 'E9']); // the quietest: oldest moving, then done
    for (const w of [390, 768, 1100, 1440, 2000]) {
      const g = gridLayout(shown, w);
      const boxes = [...g.positions.values()];
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j])).toBe(false);
    }
    render(withCtx(<MapTab data={data} />));
    const els = restCards();
    expect(els.length).toBe(8);
    const also = screen.getByTestId('map-card-' + ALSO_ID);
    for (const c of folded) expect(also.textContent).toContain(c.name);
    const bs = els.map(boxOf);
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) expect(overlaps(bs[i], bs[j])).toBe(false);
  });

  it('a folded effort opens in one step from "Also moving"', () => {
    const data = payload({ waiting: [], edges: [], efforts: many });
    render(withCtx(<MapTab data={data} />));
    const folded = foldCards(mapCards(data)).folded[0];
    fireEvent.click(screen.getByRole('button', { name: new RegExp(folded.name) }));
    expect(screen.getByTestId('map-card-' + folded.id).dataset.centred).toBe('true');
  });

  it('the focus layout never overlaps the centre card or another piece, up to 14 pieces', () => {
    for (const n of [0, 1, 3, 8, 14]) for (const w of [600, 1100, 1440]) {
      const f = focusLayout(Array.from({ length: n }, (_, i) => ({ id: 'p' + i })), w);
      const boxes = [f.centre, ...f.slots.values()];
      expect(f.slots.size).toBe(n);
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j]), `n=${n} w=${w}`).toBe(false);
      for (const b of boxes) { expect(b.x).toBeGreaterThanOrEqual(0); expect(b.y + b.h).toBeLessThanOrEqual(f.height); }
    }
  });

  it('a line to a folded effort lands on "Also moving"; a line with both ends folded is not drawn', () => {
    const data = payload({ waiting: [], efforts: many, edges: [{ from: 'E0', to: 'E11', label: 'waits on', cite: 'wave:E11#x' }, { from: 'E10', to: 'E11', label: 'waits on', cite: 'wave:E11#y' }] });
    const { shown, folded } = foldCards(mapCards(data));
    const s = sortEdges(data.edges, shown, folded);
    expect(s.between).toEqual([{ from: 'E0', to: ALSO_ID, labels: ['waits on'], cites: ['wave:E11#x'], label: 'waits on' }]);
  });
});

// ---- layers 1 to 4 --------------------------------------------------------------------------------------------------
describe('Map layers', () => {
  it('card to centre with its pieces (1), story on the right (2), today (3), day chart (4); Esc folds one layer at a time', async () => {
    const openRoom = vi.fn();
    render(withCtx(<MapTab data={payload()} />, { openRoom }));
    fireEvent.click(screen.getByRole('button', { name: /Open Desk cards/ }));
    expect(screen.getByTestId('map-card-DESK-WAVE').dataset.centred).toBe('true');
    expect(screen.getByTestId('map-card-PRODUCT-WAVE').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByTestId('map-canvas').dataset.layer).toBe('1');
    expect(screen.queryAllByTestId('map-edge').length).toBe(0);
    for (const p of ['Canvas card', 'Decision', 'Speak-mode menu']) expect(screen.getByRole('button', { name: new RegExp('^' + p) })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Canvas card/ }));
    expect(screen.getByTestId('map-canvas').dataset.layer).toBe('2');
    expect(await screen.findByText('Canvas card for desk Maya')).toBeTruthy();
    const pe = screen.getAllByTestId('map-piece-edge');
    expect(pe.length).toBe(1);
    expect(pe[0].dataset).toMatchObject({ label: 'comes before', cite: 'wave:DESK-WAVE#decision' });

    fireEvent.click(screen.getByRole('button', { name: /Today: jobs, reviews, timeline/ }));
    expect(screen.getByTestId('map-canvas').dataset.layer).toBe('3');
    expect(await screen.findByText(/VERDICT: CLEAN/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open it in the day chart' }));
    expect(openRoom).toHaveBeenCalledWith('day', { kind: 'unit', id: 'UNIT-1' });

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('map-canvas').dataset.layer).toBe('2');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('map-canvas').dataset.layer).toBe('1');
    expect(screen.queryByTestId('map-panel')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('map-canvas').dataset.layer).toBe('0');
    expect(screen.getByTestId('map-card-DESK-WAVE').dataset.centred).toBeUndefined();
    expect(screen.getAllByTestId('map-edge').length).toBe(1);
  });
});

// ---- N4: a polled change --------------------------------------------------------------------------------------------
describe('N4: dynamic', () => {
  it('a new reading rewrites the changed line in place; the opened card stays centred', async () => {
    let n = 0;
    routes.handler = handler(() => {
      n += 1;
      return n === 1 ? payload() : payload({ efforts: [release, { ...desk, line: { text: 'Desk cards: speak-mode menu landed', cites: ['ledger:2026-12-13:r9'] } }, product] });
    });
    render(<FirstScreen search="?tab=map" since={null} pollMs={40} />);
    fireEvent.click(await screen.findByRole('button', { name: /Open Desk cards/ }));
    await waitFor(() => expect(screen.getByTestId('map-card-DESK-WAVE').textContent).toContain('speak-mode menu landed'));
    const card = screen.getByTestId('map-card-DESK-WAVE');
    expect(card.querySelector('[data-rewrite="true"]')?.textContent).toContain('speak-mode menu landed');
    expect(card.dataset.centred).toBe('true');
    expect(screen.getByTestId('map-card-REL-2.0.28').querySelector('[data-rewrite="true"]')).toBeNull();
  });

  it('a state that changes while the sentence stays the same fades its state word in place', async () => {
    let n = 0;
    routes.handler = handler(() => {
      n += 1;
      return n === 1 ? payload() : payload({ efforts: [release, { ...desk, state: 'done' }, product] });
    });
    render(<FirstScreen search="?tab=map" since={null} pollMs={40} />);
    await screen.findByTestId('map-card-DESK-WAVE');
    expect(screen.getByTestId('map-card-DESK-WAVE').querySelector('[data-rewrite="true"]')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('map-card-DESK-WAVE').dataset.state).toBe('done'));
    const word = screen.getByTestId('map-card-DESK-WAVE').querySelector('[data-rewrite="true"]');
    expect(word?.textContent).toBe(STATE_WORDS.done);
  });
});

// ---- line labels never sit on a box ----------------------------------------------------------------------------------
describe('M1: a line label sits in a gap, not on a box', () => {
  it('in a focused layout, every piece-to-piece label point is outside every box', () => {
    const pieces = Array.from({ length: 9 }, (_, i) => ({ id: 'W#p' + i, name: 'piece ' + i, state: 'moving' }));
    const fl = focusLayout(pieces, 1150);
    const boxes = [fl.centre, ...fl.slots.values()];
    const inside = (pt, b) => pt.x > b.x && pt.x < b.x + b.w && pt.y > b.y && pt.y < b.y + b.h;
    const slots = [...fl.slots.values()];
    for (const a of slots) for (const b of slots) {
      if (a === b) continue;
      const g = edgeGeometry(a, b, boxes);
      const at = g.label ?? g.mid;
      expect(boxes.some((x) => inside(at, x)), JSON.stringify({ a, b, at })).toBe(false);
    }
  });
});
