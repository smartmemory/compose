/**
 * COMP-USABILITY-S3-FIND-FROM-TOP: type an id or words in the Map's find box or in Cmd-K and land on the roadmap row or the
 * unit record. The find route is answered by the real search (lib/roadmap-screen-read.js findInTree over buildMap) on a small
 * record set shaped like the audit's case (CLINICAL-ROCKET-VALLEY-1 is a feature and its one task); a chosen match opens through
 * the Map's address (S2 `node=`, `open=`) or, for a unit with no roadmap row, the shell's `unit=` (S4).
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import RoadmapMapView from '../../src/components/roadmap/RoadmapMapView.jsx';
import { buildMap } from '../../lib/roadmap-map.js';
import { findInTree } from '../../lib/roadmap-screen-read.js';
import { parseUrl } from '../../lib/url-state.js';
import { resetUnitIndex } from '../../src/lib/useUnitIndex.js';

// 1. Fixtures -----------------------------------------------------------------------------------------------------------

const CTP = 'CLINICAL-ROCKET-VALLEY-1';
const NO_ROW = 'COMP-USABILITY-LINKS-AUDIT-1'; // a filed unit with no roadmap row
const RECS = [
  { id: '1', level: 'block', title: 'Demo 2026-12-04 and video', status: 'IN_PROGRESS' },
  { id: '2', level: 'block', title: '2.0.x bug fixes and hardening', status: 'IN_PROGRESS' },
  { id: CTP, level: 'feature', parent: '1', title: 'sample demo package', status: 'IN_PROGRESS' },
  { id: CTP, level: 'task', parent: CTP, title: 'READY FOR REVIEW', status: 'IN_PROGRESS', units: [CTP] },
  { id: 'BUG-EARLY-1', level: 'feature', parent: '2', title: 'first page', status: 'PLANNED' },
  // ranks below the task (inside its id, not at the start) but is drawn above it (same block group): the walk's case
  { id: 'VIDEO-CLINICAL-1', level: 'feature', parent: '1', title: 'Clinical film', status: 'PLANNED' },
  { id: 'BUG-LATE-1', level: 'feature', parent: '2', title: 'second page', status: 'PLANNED' },
];
const SRC = { map: buildMap(RECS) };
const node = (o) => ({ status: 'IN_PROGRESS', children: 0, by_status: {}, flags: {}, open_tasks: 0, ...o });
const LEVELS = {
  root: [node({ id: '1', level: 'block', title: 'Demo 2026-12-04 and video', children: 1 }),
    node({ id: '2', level: 'block', title: '2.0.x bug fixes and hardening', children: 2 })],
  'block:1': [node({ id: CTP, level: 'feature', title: 'sample demo package', parent: '1', children: 1 }),
    node({ id: 'VIDEO-CLINICAL-1', level: 'feature', title: 'Clinical film', parent: '1' })],
  'feature:CLINICAL-ROCKET-VALLEY-1': [node({ id: CTP, level: 'task', title: 'READY FOR REVIEW', parent: CTP, verdict: 'READY FOR REVIEW',
    units: [CTP], source: { file: `ops/units/${CTP}` }, source_path: `~/ws/ops/units/${CTP}` })],
  'block:2': [node({ id: 'BUG-EARLY-1', level: 'feature', title: 'first page', parent: '2' }),
    node({ id: 'BUG-LATE-1', level: 'feature', title: 'second page', parent: '2' })],
};
const UNITS = { units: [{ id: CTP, lane: 'demo-lead', title: 'sample demo package' },
  { id: NO_ROW, lane: 'features-lead', title: 'Where every Compose link goes' }], glossary: {} };
const none = { count: 0, line: null, file: null, withoutVerdict: [] };
const unitRecord = (id) => ({ id, lane: 'demo-lead', step: 'review', stampRow: true, why: { text: 'r', since: null, source: 'report' },
  waitsOn: [], verdicts: { review: none, report: none, verdict: none }, events: [], job: null, jobCount: 0, wave: null,
  files: [{ name: 'brief.md', kind: 'brief', size: 10 }], sources: { stamps: 'ok', 'unit folder': 'ok' } });

const calls = [];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function answer(url) {
  const u = new URL(String(url), 'http://localhost');
  calls.push(u.pathname + u.search);
  const q = Object.fromEntries(u.searchParams);
  if (u.pathname === '/api/roadmap/map/find') return json(findInTree(SRC, q.q ?? '', { limit: q.limit }));
  if (u.pathname === '/api/roadmap/map') {
    const key = q.block ? `block:${q.block}` : q.feature ? `feature:${q.feature}` : 'root';
    const all = LEVELS[key] ?? [];
    const children = q.flag ? [] : all;
    return json({ children, total: children.length, next_offset: null });
  }
  if (u.pathname === '/api/roadmap/map/units') return json({ units: {}, records: {} });
  if (u.pathname === '/api/units/index') return json(UNITS);
  const m = u.pathname.match(/^\/api\/units\/([^/]+)\/record$/);
  if (m) return json(unitRecord(decodeURIComponent(m[1])));
  if (u.pathname === '/api/cadence-ui/available') return json({ available: true });
  return json({});
}

beforeEach(() => {
  calls.length = 0;
  resetUnitIndex();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('fetch', vi.fn(async (url) => answer(url)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

// 2. Helpers ------------------------------------------------------------------------------------------------------------

const place = () => parseUrl(window.location.search, '', null);
const openKeys = () => (place().open ?? []).map((r) => `${r.level}:${r.id}`);
function renderMap() {
  window.history.replaceState(null, '', '/?view=roadmap-map');
  const nav = { openView: vi.fn(), openRoom: vi.fn(), canNavigate: () => true, openLocalFile: vi.fn() };
  return render(<NavigationContext.Provider value={nav}><RoadmapMapView /></NavigationContext.Provider>);
}
const box = (c) => c.querySelector('[data-roadmap-search]');
const typeFind = (c, text) => fireEvent.change(box(c), { target: { value: text } });
const settled = (c) => waitFor(() => { const el = c.querySelector('[data-find-count]'); expect(el?.dataset.findCount).not.toBe(''); return el; });
const matchKeys = (c) => [...c.querySelectorAll('[data-find-match]')].map((b) => b.dataset.findMatch);

// 3. The Map's find box -------------------------------------------------------------------------------------------------

describe("the Map's find box searches the whole roadmap (R16)", () => {
  it('note 1: CLINICAL finds every level with its path and a count, not "0 match in blocks"', async () => {
    const { container: c } = renderMap();
    await waitFor(() => expect(c.querySelectorAll('[data-map-row="block"]').length).toBe(2));
    typeFind(c, 'CLINICAL');
    const count = await settled(c);
    expect(count.dataset.findCount).toBe('3');
    expect(count.textContent).toBe('3 matches on the roadmap');
    expect(matchKeys(c)).toEqual([`feature:${CTP}`, 'feature:VIDEO-CLINICAL-1', `task:${CTP}`]); // drawn grouped by path
    const groups = [...c.querySelectorAll('[data-find-group]')].map((g) => g.dataset.findGroup);
    expect(groups).toEqual(['1 Demo 2026-12-04 and video', `1 Demo 2026-12-04 and video › ${CTP}`]);
    expect(within(c.querySelector(`[data-find-match="task:${CTP}"]`)).getByText('unit')).toBeTruthy();
    expect(calls.some((x) => x.startsWith('/api/roadmap/map/find?q=CLINICAL'))).toBe(true);
    expect(calls.some((x) => x.startsWith('/api/roadmap/map?') && x.includes('q='))).toBe(false); // the level is not filtered by text
    expect(c.textContent).not.toMatch(/0 match in blocks/);
  });

  it('note 2: Enter on the unit match opens block 1 and the feature, marks the task row and opens its record; the address names it', async () => {
    const { container: c } = renderMap();
    typeFind(c, 'CLINICAL');
    await settled(c);
    await act(async () => {}); // the matches are drawn first, the first one is marked a moment later
    // the arrows walk the drawn order: the unit match is third on screen though second in the server's ranking
    const steps = matchKeys(c).indexOf(`task:${CTP}`);
    expect(steps).toBe(2);
    for (let k = 0; k < steps; k += 1) fireEvent.keyDown(box(c), { key: 'ArrowDown' });
    expect(c.querySelector(`[data-find-match="task:${CTP}"]`).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box(c), { key: 'Enter' });
    await waitFor(() => expect(place().node).toEqual({ level: 'task', id: CTP }));
    expect(openKeys()).toEqual(expect.arrayContaining(['block:1', `feature:${CTP}`]));
    await waitFor(() => expect(c.querySelector(`[data-record-for="${CTP}"][aria-pressed="true"]`)).toBeTruthy());
    expect(await screen.findByTestId('unit-record-panel')).toBeTruthy();
    expect(box(c).value).toBe(''); // the list closes; the tree shows the row
    expect(c.querySelector('[data-roadmap-find]')).toBeNull();
  });

  it('an arrow key pressed the moment the matches appear counts', async () => {
    const { container: c } = renderMap();
    typeFind(c, 'CLINICAL');
    await new Promise((done) => {
      const drawn = () => { if (matchKeys(c).length) { seen.disconnect(); done(); } };
      const seen = new MutationObserver(drawn);
      seen.observe(c, { childList: true, subtree: true });
    });
    fireEvent.keyDown(box(c), { key: 'ArrowDown' });
    await act(async () => {});
    expect([...c.querySelectorAll('[data-find-match]')].map((b) => b.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
  });

  it('note 3: title words in any case find the feature by its title', async () => {
    const { container: c } = renderMap();
    typeFind(c, 'demo package');
    await settled(c);
    expect(matchKeys(c)).toContain(`feature:${CTP}`);
    fireEvent.click(c.querySelector(`[data-find-match="feature:${CTP}"]`));
    await waitFor(() => expect(place().node).toEqual({ level: 'feature', id: CTP }));
    expect(openKeys()).toContain('block:1');
    await waitFor(() => expect(c.querySelector(`[data-map-row="feature"][data-node-id="${CTP}"]`)).toBeTruthy());
  });

  it('note 6: nothing found says so in plain words', async () => {
    const { container: c } = renderMap();
    typeFind(c, 'zzzz-no-such-thing');
    const count = await settled(c);
    expect(count.textContent).toMatch(/^Nothing on the roadmap matches “zzzz-no-such-thing”/);
    expect(matchKeys(c)).toEqual([]);
  });

  it('note 7: an empty box lists the blocks as before; the drift select still filters the open level', async () => {
    const { container: c } = renderMap();
    await waitFor(() => expect(c.querySelectorAll('[data-map-row="block"]').length).toBe(2));
    typeFind(c, 'CLINICAL');
    await settled(c);
    typeFind(c, '');
    await waitFor(() => expect(c.querySelector('[data-roadmap-find]')).toBeNull());
    expect(c.querySelectorAll('[data-map-row="block"]').length).toBe(2);
    fireEvent.change(c.querySelector('[data-roadmap-flag]'), { target: { value: 'open-with-no-task' } });
    await waitFor(() => expect(calls.some((x) => x.startsWith('/api/roadmap/map?') && x.includes('flag=open-with-no-task'))).toBe(true));
    expect(c.querySelector('[data-filter-scope]').textContent).toContain('match in blocks');
  });
});

// 4. Cmd-K in the shell ---------------------------------------------------------------------------------------------------

async function renderApp(url = '/?view=day') {
  window.history.replaceState(null, '', url);
  const { default: App } = await import('../../src/App.jsx');
  const r = render(<App />);
  return r;
}
async function cmdK(text) {
  await act(async () => { fireEvent.keyDown(document, { key: 'k', metaKey: true }); });
  const input = await screen.findByPlaceholderText(/Search items, gates, sessions/);
  fireEvent.change(input, { target: { value: text } });
  return input;
}
const sectionRows = (label) => {
  const head = screen.getByText(label, { selector: 'span' }).closest('div');
  const rows = [];
  for (let el = head.nextElementSibling; el && el.tagName === 'BUTTON'; el = el.nextElementSibling) rows.push(el);
  return rows;
};

describe('Cmd-K finds roadmap nodes and units (R28)', () => {
  it('note 4: a unit id lists the feature and the unit under Roadmap; choosing the unit lands on the Map row with its record', async () => {
    await renderApp();
    await cmdK(CTP);
    await screen.findByText('Roadmap', { selector: 'span' });
    const rows = sectionRows('Roadmap');
    expect(rows.map((b) => b.textContent)).toEqual([expect.stringContaining('feature'), expect.stringContaining('unit')]);
    await act(async () => { fireEvent.click(rows[1]); });
    await waitFor(() => expect(place().view).toBe('roadmap-map'));
    expect(place().node).toEqual({ level: 'task', id: CTP });
    expect(openKeys()).toEqual(['block:1', `feature:${CTP}`]);
    await waitFor(() => expect(document.querySelector(`[data-record-for="${CTP}"][aria-pressed="true"]`)).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByPlaceholderText(/Search items/)).toBeNull(); // the palette closed
  });

  it('note 5: a unit with no roadmap row is under Units; choosing it opens its record panel where you are (unit=)', async () => {
    await renderApp('/?view=sessions&pane=sessions');
    await cmdK(NO_ROW);
    await screen.findByText('Units', { selector: 'span' });
    const rows = sectionRows('Units');
    expect(rows.map((b) => b.textContent)).toEqual([expect.stringContaining(NO_ROW)]);
    expect(screen.queryByText('Roadmap', { selector: 'span' })).toBeNull();
    await act(async () => { fireEvent.click(rows[0]); });
    const panel = await screen.findByTestId('unit-record-panel');
    expect(panel.getAttribute('data-unit')).toBe(NO_ROW);
    expect(place().unit).toBe(NO_ROW);
    expect(place().view).toBe('sessions');
  });

  it('note 6: nothing anywhere says so in plain words', async () => {
    await renderApp();
    await cmdK('zzzz-no-such-thing');
    expect(await screen.findByText(/^Nothing on the roadmap or in units matches “zzzz-no-such-thing”/)).toBeTruthy();
  });

  it('a closed palette sends no find (the unit index is the shared poll other views already read)', async () => {
    await renderApp();
    await new Promise((r) => setTimeout(r, 300));
    expect(calls.filter((x) => x.startsWith('/api/roadmap/map/find'))).toEqual([]);
  });
});
