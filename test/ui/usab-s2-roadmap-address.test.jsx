/**
 * COMP-USABILITY-S2-ONE-ROADMAP-ONE-ADDRESS: one roadmap, one address. The Map's open rows and the row the place points at
 * live only in the URL (`lib/url-state.js`: `open=<level>:<id>` per expanded row, `node=<level>:<id>`), so reload, Back, a
 * Graph -> Map switch, a pasted link and Day's "Roadmap entry" all land on the same place.
 * fetch is stubbed: the map levels (block 2 has two pages), the records lookup, the record routes (the S1 panel).
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import RoadmapMapView from '../../src/components/roadmap/RoadmapMapView.jsx';
import { openRoadmapRow } from '../../src/components/cockpit/ops/LiveWorkView.jsx';
import { parseUrl, buildUrl } from '../../lib/url-state.js';

it('opens the requested roadmap surface from Work and preserves explicit reader links on reload', () => {
  const work = '?view=first&tab=work&rm=X&rm_tab=work&rm_mode=monitor&rm_scale=features&rmTools=graph';
  for (const view of ['roadmap-map', 'graph']) {
    const target = new URLSearchParams(buildUrl({ view }, work));
    expect(target.get('view')).toBe(view);
    expect(target.get('rm')).toBe('X');
    for (const key of ['rm_tab', 'rm_scale', 'rmTools']) expect(target.has(key)).toBe(false);
    const direct = '?view=' + view + '&rm=X&rm_tab=work&rm_mode=monitor';
    expect(buildUrl({ view }, direct)).toBe(direct);
  }
});

// 1. Fixtures -----------------------------------------------------------------------------------------------------------

const CTP = 'CLINICAL-TRIALS-PACK-1'; // the real case: a feature and its one task share this id
const node = (o) => ({ status: 'IN_PROGRESS', children: 0, by_status: {}, flags: {}, open_tasks: 0, ...o });
const LEVELS = {
  root: [node({ id: '1', level: 'block', title: 'Demo 2026-12-04 and video', children: 1 }),
    node({ id: '2', level: 'block', title: '2.0.x bug fixes and hardening', children: 2 })],
  'block:1': [node({ id: CTP, level: 'feature', title: 'Clinical trial demo package', parent: '1', children: 1,
    source: { file: 'smart-memory-docs/docs/ROADMAP.md', line: 3970 } })],
  'feature:CLINICAL-TRIALS-PACK-1': [node({ id: CTP, level: 'task', title: 'READY FOR REVIEW', parent: CTP, verdict: 'READY FOR REVIEW',
    units: [CTP], source: { file: `smart-memory-ops/units/${CTP}` }, source_path: `~/ws/smart-memory-ops/units/${CTP}` })],
  'block:2': [node({ id: 'BUG-EARLY-1', level: 'feature', title: 'first page', parent: '2' }),
    node({ id: 'BUG-LATE-1', level: 'feature', title: 'second page', parent: '2' })],
};
const RECORDS = { [CTP]: { id: CTP, level: 'feature', feature: CTP, block: '1' },
  'BUG-EARLY-1': { id: 'BUG-EARLY-1', level: 'feature', feature: 'BUG-EARLY-1', block: '2' },
  'BUG-LATE-1': { id: 'BUG-LATE-1', level: 'feature', feature: 'BUG-LATE-1', block: '2' } };
const none = { count: 0, line: null, file: null, withoutVerdict: [] };
const unitRecord = (id) => ({ id, lane: 'lead-demo', step: 'review', stampRow: true, why: { text: 'r', since: null, source: 'report' },
  waitsOn: [], verdicts: { review: none, report: none, verdict: none }, events: [], job: null, jobCount: 0, wave: null,
  files: [{ name: 'brief.md', kind: 'brief', size: 10 }], sources: { stamps: 'ok', 'unit folder': 'ok' } });

const calls = [];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  calls.length = 0;
  window.history.replaceState(null, '', '/?proj=SmartMemory&view=roadmap-map');
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = new URL(String(url), 'http://localhost');
    calls.push(u.pathname + u.search);
    const q = Object.fromEntries(u.searchParams);
    if (u.pathname === '/api/roadmap/map') {
      const key = q.block ? `block:${q.block}` : q.feature ? `feature:${q.feature}` : 'root';
      const all = LEVELS[key] ?? [];
      const paged = key === 'block:2'; // one row a page, so the second feature is only on page two
      const off = Number(q.offset ?? 0);
      const children = paged ? all.slice(off, off + 1) : all;
      return json({ children, total: all.length, next_offset: paged && off + 1 < all.length ? off + 1 : null });
    }
    if (u.pathname === '/api/roadmap/map/units') return json({ units: {}, records: RECORDS });
    const m = u.pathname.match(/^\/api\/units\/([^/]+)\/record$/);
    if (m) return json(unitRecord(decodeURIComponent(m[1])));
    return json({ error: 'unexpected' }, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

// 2. Helpers ------------------------------------------------------------------------------------------------------------

function renderMap() {
  const nav = { openView: vi.fn(), openRoom: vi.fn(), canNavigate: () => true, openLocalFile: vi.fn() };
  return render(<NavigationContext.Provider value={nav}><RoadmapMapView /></NavigationContext.Provider>);
}
const rowSel = (level, id) => `[data-map-row="${level}"][data-node-id="${id}"]`;
const row = (c, level, id) => waitFor(() => { const el = c.querySelector(rowSel(level, id)); expect(el).toBeTruthy(); return el; });
const toggle = async (c, level, id) => fireEvent.click((await row(c, level, id)).querySelector('button[aria-label]'));
const place = () => parseUrl(window.location.search, '', null);
const openKeys = () => (place().open ?? []).map((r) => `${r.level}:${r.id}`);
const panelFor = (c, id) => c.querySelector(`[data-record-for="${id}"][aria-pressed="true"]`);

// 3. The address --------------------------------------------------------------------------------------------------------

describe('url-state carries the Map place (one row table)', () => {
  it('round-trips node for each level; a feature and its task of the same id are different addresses', () => {
    const rows = [
      { node: { level: 'block', id: '1' }, open: [] },
      { node: { level: 'feature', id: CTP }, open: [{ level: 'block', id: '1' }] },
      { node: { level: 'task', id: CTP }, open: [{ level: 'block', id: '1' }, { level: 'feature', id: CTP }] },
    ];
    for (const r of rows) {
      const url = buildUrl({ view: 'roadmap-map', pane: null, ribbonHash: '', ...r }, '?proj=SmartMemory');
      const got = parseUrl(url, '', null);
      expect(got.node, url).toEqual(r.node);
      expect(got.open ?? [], url).toEqual(r.open);
      expect(new URLSearchParams(url).get('proj'), url).toBe('SmartMemory');
    }
    const f = buildUrl({ view: 'roadmap-map', node: { level: 'feature', id: CTP } }, '');
    const t = buildUrl({ view: 'roadmap-map', node: { level: 'task', id: CTP } }, '');
    expect(f).not.toBe(t);
    expect(t).toContain(`node=task:${CTP}`);
  });

  it('the place rides Graph and List, is dropped off the Roadmap room, and a URL without one parses as before', () => {
    const map = buildUrl({ view: 'roadmap-map', node: { level: 'task', id: CTP }, open: [{ level: 'block', id: '1' }] }, '?proj=P');
    const graph = buildUrl({ view: 'graph', pane: null }, map);
    expect(parseUrl(graph, '', null).node).toEqual({ level: 'task', id: CTP });
    const day = buildUrl({ view: 'day', pane: null }, graph);
    expect(day).toBe('?proj=P&view=day');
    expect(parseUrl('?view=sessions&pane=fleet', '', null)).toEqual({ view: 'sessions', pane: 'fleet', ribbonHash: '' });
    expect(parseUrl('?view=roadmap-map&node=idea:x&open=task:', '', null)).toEqual({ view: 'roadmap-map', pane: null, ribbonHash: '' });
  });
});

// 4. The Map ------------------------------------------------------------------------------------------------------------

describe('the Map reads and writes its place through the address', () => {
  it('clicking the task names that task row in the address and opens its record panel', async () => {
    const { container } = renderMap();
    await toggle(container, 'block', '1');
    await toggle(container, 'feature', CTP);
    fireEvent.click(await waitFor(() => { const b = container.querySelector(`[data-record-for="${CTP}"]`); expect(b).toBeTruthy(); return b; }));
    expect(place().node).toEqual({ level: 'task', id: CTP });
    expect(openKeys()).toEqual(['block:1', `feature:${CTP}`]);
    await waitFor(() => expect(panelFor(container, CTP)).toBeTruthy());
  });

  it('a reload (or a pasted link) re-opens the block, the feature and the task panel', async () => {
    window.history.replaceState(null, '', `/?view=roadmap-map&node=task:${CTP}&open=block:1&open=feature:${CTP}`);
    const { container } = renderMap();
    await row(container, 'task', CTP);
    await waitFor(() => expect(panelFor(container, CTP)).toBeTruthy());
    // the highlight follows level and id: the task row, not the feature of the same id
    expect(container.querySelector(rowSel('task', CTP)).className).toContain('bg-sky-500/10');
    expect(container.querySelector(rowSel('feature', CTP)).className).not.toContain('bg-sky-500/10');
  });

  it('a feature named by the address (Day, a pasted link) is highlighted where it lands', async () => {
    window.history.replaceState(null, '', `/?view=roadmap-map&node=feature:${CTP}`);
    const { container } = renderMap();
    await waitFor(() => expect(container.querySelector(rowSel('feature', CTP))?.className).toContain('bg-sky-500/10'));
    expect(container.querySelector(rowSel('block', '1')).className).not.toContain('bg-sky-500/10');
  });

  it('a pasted link naming only the task opens its path from the records lookup', async () => {
    window.history.replaceState(null, '', `/?view=roadmap-map&node=task:${CTP}`);
    const { container } = renderMap();
    await row(container, 'task', CTP);
    expect(openKeys()).toEqual(['block:1', `feature:${CTP}`]);
    expect(calls).toContain('/api/roadmap/map/units');
    await waitFor(() => expect(panelFor(container, CTP)).toBeTruthy());
  });

  it('a Graph -> Map switch keeps the open rows (the audit saw 4 -> 0)', async () => {
    const first = renderMap();
    await toggle(first.container, 'block', '1');
    await toggle(first.container, 'feature', CTP);
    await toggle(first.container, 'block', '2');
    first.unmount();
    // the shell's tab switch, as App.jsx writes it
    window.history.pushState(null, '', `/${buildUrl({ view: 'graph', pane: null }, window.location.search)}`);
    window.history.pushState(null, '', `/${buildUrl({ view: 'roadmap-map', pane: null }, window.location.search)}`);
    const { container } = renderMap();
    await row(container, 'task', CTP);
    await row(container, 'feature', 'BUG-EARLY-1');
    expect(openKeys()).toEqual(['block:1', `feature:${CTP}`, 'block:2']);
  });

  it('Back undoes the last opening: block 2 closes, block 1 stays open', async () => {
    const { container } = renderMap();
    await toggle(container, 'block', '1');
    await row(container, 'feature', CTP);
    await toggle(container, 'block', '2');
    await row(container, 'feature', 'BUG-EARLY-1');
    window.history.back();
    await waitFor(() => expect(container.querySelector(rowSel('feature', 'BUG-EARLY-1'))).toBeNull());
    expect(container.querySelector(rowSel('feature', CTP))).toBeTruthy();
    expect(openKeys()).toEqual(['block:1']);
  });

  it('a node past the first page of its block is paged in', async () => {
    window.history.replaceState(null, '', '/?view=roadmap-map&node=feature:BUG-LATE-1');
    const { container } = renderMap();
    await row(container, 'feature', 'BUG-LATE-1');
    expect(calls.some((c) => c.includes('block=2') && c.includes('offset=1'))).toBe(true);
  });

  it('an address naming a row that is gone opens the Map with one line, never a blank screen', async () => {
    window.history.replaceState(null, '', '/?view=roadmap-map&node=feature:GONE-1');
    const { container } = renderMap();
    await waitFor(() => expect(container.querySelector('[data-map-gone="GONE-1"]')?.textContent).toBe('GONE-1 is not on the roadmap now'));
    await row(container, 'block', '1');
  });

  it('a block id that is gone says so after the block level is read to its end', async () => {
    window.history.replaceState(null, '', '/?view=roadmap-map&node=block:99');
    const { container } = renderMap();
    await waitFor(() => expect(container.querySelector('[data-map-gone="99"]')?.textContent).toBe('99 is not on the roadmap now'));
    expect(container.querySelector('[data-panel-open]')).toBeNull();
    expect(container.querySelector('[data-testid="block-panel"]')).toBeNull();
  });
});

// 5. Day ----------------------------------------------------------------------------------------------------------------

describe("Day's Roadmap entry lands on the Map row (D04)", () => {
  it('writes the Map address naming the row and switches to the Map; no tracker event', async () => {
    window.history.replaceState(null, '', '/?proj=SmartMemory&view=day');
    const openView = vi.fn();
    const heard = vi.fn();
    window.addEventListener('compose:select-feature', heard);
    expect(openRoadmapRow(CTP, openView)).toBe(true);
    window.removeEventListener('compose:select-feature', heard);
    expect(openView).toHaveBeenCalledWith('roadmap-map');
    expect(heard).not.toHaveBeenCalled();
    expect(place()).toMatchObject({ view: 'roadmap-map', node: { level: 'feature', id: CTP } });
    expect(new URLSearchParams(window.location.search).get('proj')).toBe('SmartMemory');
    // the Map then opens the row with its block above it
    const { container } = renderMap();
    await row(container, 'task', CTP);
    expect(openKeys()).toEqual(['block:1', `feature:${CTP}`]);
  });

  it('with no navigation it falls back to the tracker event, with a WARNING', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const heard = vi.fn();
    window.addEventListener('compose:select-feature', heard);
    expect(openRoadmapRow(CTP, null)).toBe(false);
    window.removeEventListener('compose:select-feature', heard);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/WARNING/);
    warn.mockRestore();
  });
});
