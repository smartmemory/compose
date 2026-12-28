// COMP-USABILITY-S6-BLOCK-PANEL: the block panel. The join (lookData.js blockLook / blockView), honest since, then the panel
// (drift link sets the Map's filter, Show on Day address) and Day's block= filter.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { buildLookData, blockLook, blockView, blockOfItem, itemsFor, quietFor } from '../../src/components/cockpit/ops/lookData.js';
import { loadScreenSources, readScreenLevel } from '../../lib/roadmap-screen-read.js';
import { TEST_RECORDS_FILE } from '../../lib/roadmap-map.js';
import { notParsedOf, roadmapUnitLinks } from '../../server/roadmap-map-routes.js';
import RoadmapMapView from '../../src/components/roadmap/RoadmapMapView.jsx';
import { BlockPanelView, showBlockOnDay, sinceText } from '../../src/components/roadmap/BlockPanel.jsx';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import { resetUnitIndex } from '../../src/lib/useUnitIndex.js';
import { LiveWork, initialViewFrom } from '../../src/components/cockpit/ops/LiveWorkView.jsx';
import { parseUrl, buildUrl } from '../../lib/url-state.js';

const OFF = 480; // SGT
const NOW = Date.parse('2026-12-09T17:20:00+08:00');
const INDEX = {
  asOf: '2026-12-09T09:20:00Z',
  units: [
    { id: 'B2-RUN-1', lane: 'main', title: 'Running today', state: 'authoring', dispatchedAt: '2026-12-09T09:00:00+08:00' },
    { id: 'B2-LANDED-1', lane: 'main', title: 'Landed today', state: 'landed', landedAt: '2026-12-09T10:05:00+08:00' },
    { id: 'B2-HELD-1', lane: 'ops', title: 'Held, no start recorded', state: 'held', readyAt: '2026-12-09T15:00:00+08:00' },
    { id: 'B2-OWNER-1', lane: 'main', title: 'Waits on the owner', state: 'author', waiting: 'owner', ownerWaitSince: '2026-12-07T08:00:00+08:00' },
    { id: 'B2-OWNER-2', lane: 'main', title: 'Owner wait, no start', state: 'author', waiting: 'owner' },
    { id: 'B2-QUIET-1', lane: 'main', title: 'Open, untouched', state: 'filed', readyAt: '2026-10-01T10:00:00+08:00' },
    { id: 'B3-RUN-1', lane: 'main', title: 'Other block', state: 'review', dispatchedAt: '2026-12-09T11:00:00+08:00' },
    { id: 'NO-LINK-1', lane: 'main', title: 'No roadmap link', state: 'authoring', dispatchedAt: '2026-12-09T11:00:00+08:00' },
  ],
};
const rec = (id, block) => ({ id: `F-${id}`, level: 'task', via: 'task units', feature: `F-${id}`, featureTitle: 'F', status: 'PLANNED', block, source: null, source_path: null });
const ROADMAP = { status: 'ok', units: Object.fromEntries(['B2-RUN-1', 'B2-LANDED-1', 'B2-HELD-1', 'B2-OWNER-1', 'B2-OWNER-2', 'B2-QUIET-1'].map((id) => [id, rec(id, '2')]).concat([['B3-RUN-1', rec('B3', '3')]])) };
const data = (roadmap = ROADMAP) => buildLookData(INDEX, { roadmap, now: NOW, offsetMin: OFF });
const ids = (rows) => rows.map((r) => r.id);

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('blockLook: today\'s units of one block, by roadmap link', () => {
  it('puts each kind in its list: moving, held or stuck, waiting on you', () => {
    const b = blockLook(data(), '2');
    expect(b.status).toBe('ok');
    expect(ids(b.moving)).toEqual(['B2-LANDED-1', 'B2-RUN-1']);
    expect(ids(b.stuck)).toEqual(['B2-HELD-1']);
    expect(ids(b.waiting)).toEqual(['B2-OWNER-1', 'B2-OWNER-2']);
    expect(b.total).toBe(6); // the quiet unit counts in the block, but is not "moving today"
    expect(b.moving.find((r) => r.id === 'B2-LANDED-1').reason).toBe('landed today');
  });
  it('a held unit\'s since is not recorded (null), never today\'s stamp; an owner wait carries its recorded start', () => {
    const b = blockLook(data(), '2');
    const held = b.stuck[0];
    expect(held.since).toBeNull(); // its readyAt stamp is today (15:00) and must not be read as the held start
    expect(held.reason).toMatch(/held \/ land refused \(lane state held\)/);
    expect(b.waiting.find((r) => r.id === 'B2-OWNER-1').since).toBe(Date.parse('2026-12-07T08:00:00+08:00'));
    expect(b.waiting.find((r) => r.id === 'B2-OWNER-2').since).toBeNull();
  });
  it('other blocks and unlinked units stay out; an unknown block is empty, not an error', () => {
    expect(ids(blockLook(data(), '3').moving)).toEqual(['B3-RUN-1']);
    const six = blockLook(data(), '6');
    expect([six.status, six.total, six.moving.length, six.stuck.length, six.waiting.length]).toEqual(['ok', 0, 0, 0, 0]);
    expect(blockOfItem(itemsFor(data(), data().days.at(-1).date).find((i) => i.id === 'NO-LINK-1'))).toBeNull();
  });
  it('an unread roadmap lookup is unknown, never an empty block', () => {
    const b = blockLook(data({ status: 'error', units: {}, error: 'boom' }), '2');
    expect(b.status).toBe('unknown');
    expect(b.error).toBe('boom');
    expect(blockLook(null, '2').status).toBe('loading');
  });
  it('blockView keeps only the block\'s items and quiet units (the rule Day\'s block= uses), null keeps everything', () => {
    const d = data();
    const today = d.days.at(-1).date;
    const v = blockView(d, '2');
    expect([...itemsFor(v, today), ...quietFor(v, today)].map((i) => i.id).sort()).toEqual(['B2-HELD-1', 'B2-LANDED-1', 'B2-OWNER-1', 'B2-OWNER-2', 'B2-QUIET-1', 'B2-RUN-1']);
    expect(blockView(d, null)).toBe(d);
    expect(blockLook(d, '2').total).toBe([...itemsFor(v, today), ...quietFor(v, today)].length);
  });
});

// 2. The panel on the Map (real Map read over the test roadmap; the unit index answered with units linked to block 2) ---------

const src = loadScreenSources(TEST_RECORDS_FILE, { warn: () => {}, workspaceRoot: null });
const links = roadmapUnitLinks(src);
const BIG = '2';
const B2_TASKS = src.map.features.filter((f) => f.parent === BIG).flatMap((f) => src.map.tasksOf.get(f.id) ?? []).map((t) => t.id);
const today = new Date();
const iso = (h) => new Date(today.getFullYear(), today.getMonth(), today.getDate(), h, 0).toISOString();
const MAP_INDEX = {
  asOf: new Date().toISOString(),
  units: [
    { id: B2_TASKS[0], lane: 'main', title: 'A held unit', state: 'held', readyAt: iso(0) },
    { id: B2_TASKS[1], lane: 'main', title: 'Waits on you', state: 'author', waiting: 'owner', ownerWaitSince: '2026-12-01T08:00:00+08:00' },
  ],
};
const calls = [];
function json(body, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }); }
function stubMapFetch() {
  calls.length = 0;
  resetUnitIndex();
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const u = new URL(String(url), 'http://localhost');
    calls.push(`${init?.method ?? 'GET'} ${u.pathname}`);
    const q = Object.fromEntries(u.searchParams);
    if (u.pathname === '/api/roadmap/map') {
      const lv = readScreenLevel(src, q);
      return json(lv.level === 'block' ? { ...lv, not_parsed: notParsedOf(src.map.meta) } : lv);
    }
    if (u.pathname === '/api/roadmap/map/units') return json({ units: links.units, records: links.records });
    if (u.pathname === '/api/units/index') return json(MAP_INDEX);
    return json({ error: 'unexpected' }, 404);
  }));
}
const blockRowEl = (container, id) => container.querySelector(`[data-map-row="block"][data-node-id="${id}"]`);

describe('block panel on the Map (COMP-USABILITY-S6)', () => {
  afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

  it('the block title opens the panel: features by status and open count from the block row, today\'s units by kind, address node=block', async () => {
    stubMapFetch();
    const nav = { openView: vi.fn(), openUnit: vi.fn() };
    const { container } = render(<NavigationContext.Provider value={nav}><RoadmapMapView /></NavigationContext.Provider>);
    const row = await waitFor(() => { const el = blockRowEl(container, BIG); expect(el).toBeTruthy(); return el; });
    fireEvent.click(row.querySelector(`[data-block-for="${BIG}"]`));
    const p = within(await screen.findByTestId('block-panel'));
    const b = src.map.blockById.get(BIG);
    const level = readScreenLevel(src, {}).children.find((c) => c.id === BIG);
    expect(p.getByTestId('block-title').textContent).toBe(b.title);
    expect(p.getByTestId('block-feature-count').textContent).toBe(`${level.children} features`);
    expect(p.getByTestId('block-open').textContent).toBe(`${level.open_tasks ?? 0} open`);
    for (const [s, n] of Object.entries(level.by_status)) expect(container.querySelector(`[data-block-status="${s}"]`).textContent).toMatch(new RegExp(` ${n}$`));
    expect(new URLSearchParams(window.location.search).get('node')).toBe(`block:${BIG}`);
    await waitFor(() => expect(p.getByTestId('block-stuck').textContent).toContain(B2_TASKS[0]));
    expect(p.getByTestId('block-stuck').textContent).toContain('since: not recorded'); // its only stamp is today's: never read as the held start
    expect(p.getByTestId('block-waiting').textContent).toContain(B2_TASKS[1]);
    expect(p.getByTestId('block-waiting').textContent).toContain('since 2026-12-01');
    expect(p.getByTestId('block-moving-empty').textContent).toBe('nothing moving today');
    // a unit opens its record panel (the shell's unit= panel)
    fireEvent.click(container.querySelector(`[data-block-unit-open="${B2_TASKS[0]}"]`));
    expect(nav.openUnit).toHaveBeenCalledWith(B2_TASKS[0]);
    // read-only: no write, no new read route (only the Map, records lookup and unit index reads Day already makes)
    expect(calls.some((c) => !c.startsWith('GET '))).toBe(false);
    expect(new Set(calls.map((c) => c.split(' ')[1]))).toEqual(new Set(['/api/roadmap/map', '/api/roadmap/map/units', '/api/units/index']));
  });

  it('a drift kind in the panel sets the Map\'s drift filter on the block (opened), the panel stays', async () => {
    stubMapFetch();
    const { container } = render(<NavigationContext.Provider value={{ openView: vi.fn() }}><RoadmapMapView /></NavigationContext.Provider>);
    const row = await waitFor(() => { const el = blockRowEl(container, BIG); expect(el).toBeTruthy(); return el; });
    fireEvent.click(row.querySelector(`[data-block-for="${BIG}"]`));
    const link = await waitFor(() => { const el = container.querySelector('[data-block-drift="open-with-no-task"]'); expect(el).toBeTruthy(); return el; });
    expect(link.textContent).toMatch(/^open, no task \d+$/);
    fireEvent.click(link);
    await waitFor(() => expect(container.querySelector('[data-roadmap-flag]').value).toBe('open-with-no-task'));
    expect(container.querySelector('[data-filter-scope]').textContent).toContain(`${BIG} features`);
    expect(new URLSearchParams(window.location.search).getAll('open')).toContain(`block:${BIG}`);
    expect(screen.getByTestId('block-panel')).toBeTruthy();
    await waitFor(() => {
      const feats = [...container.querySelectorAll('[data-map-row="feature"]')].map((el) => el.dataset.nodeId);
      expect(feats.length).toBeGreaterThan(0);
      for (const id of feats) expect(src.map.flagsOf.get(id) ?? []).toContain('open-with-no-task');
    });
  });

  it('the chevron still expands the block in place and opens no panel; ✕ closes the panel', async () => {
    stubMapFetch();
    const { container } = render(<RoadmapMapView />);
    const row = await waitFor(() => { const el = blockRowEl(container, BIG); expect(el).toBeTruthy(); return el; });
    fireEvent.click(row.querySelector('button[aria-label="open"]'));
    await waitFor(() => expect(container.querySelector('[data-map-row="feature"]')).toBeTruthy());
    expect(screen.queryByTestId('block-panel')).toBeNull();
    fireEvent.click(row.querySelector(`[data-block-for="${BIG}"]`));
    await screen.findByTestId('block-panel');
    fireEvent.click(screen.getByLabelText('Close block'));
    await waitFor(() => expect(screen.queryByTestId('block-panel')).toBeNull());
    expect(new URLSearchParams(window.location.search).get('node')).toBeNull();
    expect(container.querySelector('[data-map-row="feature"]')).toBeTruthy(); // the expansion stays
  });
});

// 3. The panel on plain props: an empty block, an unread lookup, the since text ---------------------------------------------
describe('BlockPanelView', () => {
  it('a parked block with 0 features: "0 features", empty lists with their words, no error', () => {
    render(<BlockPanelView id="6" node={{ id: '6', title: 'Trader', status: 'PARKED', children: 0, by_status: {}, open_tasks: 0, flags: {} }}
      look={{ status: 'ok', moving: [], stuck: [], waiting: [], total: 0 }} now={Date.now()} offsetMin={480} onShowDay={() => {}} />);
    expect(screen.getByTestId('block-feature-count').textContent).toBe('0 features');
    expect(screen.getByTestId('block-moving-empty').textContent).toBe('nothing moving today');
    expect(screen.getByTestId('block-stuck-empty').textContent).toBe('nothing held or stuck');
    expect(screen.getByTestId('block-waiting-empty').textContent).toBe('nothing waiting on you here');
    expect(screen.getByTestId('block-no-drift')).toBeTruthy();
    expect(screen.queryByTestId('block-look-unknown')).toBeNull();
  });
  it('an unread roadmap lookup says so instead of empty lists', () => {
    render(<BlockPanelView id="2" node={null} look={{ status: 'unknown', moving: [], stuck: [], waiting: [], total: 0, error: 'boom' }} now={0} offsetMin={0} />);
    expect(screen.getByTestId('block-look-unknown').textContent).toBe("today's units cannot be placed in blocks: The roadmap could not be read."); // the raw text is in the console
    expect(screen.queryByTestId('block-moving-empty')).toBeNull();
  });
  it('since text: a recorded start with its age, else "since: not recorded" (never today)', () => {
    const start = Date.parse('2026-12-07T08:00:00+08:00');
    expect(sinceText(start, start + 26 * 3600_000, 480)).toBe('since 2026-12-07 08:00 (1d 2h)');
    expect(sinceText(null, Date.now(), 480)).toBe('since: not recorded');
  });
});

// 4. Show on Day: the address, and Day's block= filter ---------------------------------------------------------------------------
describe('Show on Day and Day\'s block filter', () => {
  afterEach(() => { window.history.replaceState(null, '', '/'); });
  it('Show on Day pushes ?view=day&block=<id>, keeps proj=, drops the Map place, then opens Day', () => {
    window.history.replaceState(null, '', '/?view=roadmap-map&node=block:2&proj=Forge');
    const openView = vi.fn();
    expect(showBlockOnDay('2', openView)).toBe(true);
    const q = new URLSearchParams(window.location.search);
    expect([q.get('view'), q.get('block'), q.get('proj'), q.get('node')]).toEqual(['day', '2', 'Forge', null]);
    expect(openView).toHaveBeenCalledWith('day');
  });
  it('block= belongs to Day: parsed there, dropped on any other view, kept by a Day write that does not name it', () => {
    expect(parseUrl('?view=day&block=2', '', null).block).toBe('2');
    expect(parseUrl('?view=roadmap-map&block=2', '', null).block).toBeUndefined();
    expect(buildUrl({ view: 'sessions', pane: null, ribbonHash: '' }, '?view=day&block=2')).toBe('?view=sessions');
    expect(buildUrl({ view: 'day', pane: null, ribbonHash: '' }, '?view=day&block=2&proj=Forge')).toBe('?view=day&block=2&proj=Forge');
    expect(buildUrl({ view: 'day', pane: null, ribbonHash: '', block: null }, '?view=day&block=2')).toBe('?view=day');
    expect(initialViewFrom('?view=day&block=2&proj=Forge', '')).toEqual({ block: '2', proj: 'Forge' });
  });
  const source = { data: INDEX, error: null };
  it('Day with block=2 shows only the block\'s items and says "<n> items in block 2"; all blocks clears it', async () => {
    window.history.replaceState(null, '', '/?view=day&block=2');
    render(<LiveWork source={source} roadmap={ROADMAP} now={NOW} reducedMotion settings={null} initialView={{ block: '2', look: 'board' }} />);
    const expected = blockLook(data(), '2').total;
    expect(screen.getByTestId('day-block-line').textContent).toBe(`${expected} items in block 2`);
    expect(screen.getByTestId('live-work').textContent).not.toContain('Other block');
    fireEvent.click(screen.getByTestId('day-block-clear'));
    expect(screen.queryByTestId('day-block-filter')).toBeNull();
    expect(new URLSearchParams(window.location.search).get('block')).toBeNull();
    expect(screen.getByTestId('live-work').textContent).toContain('Other block');
  });
  it('F-14: Day names the block by its title, with items and without', () => {
    const roadmap = { ...ROADMAP, blocks: { 2: 'Mail', 6: 'Reports' } };
    const day = (block) => render(<LiveWork source={source} roadmap={roadmap} now={NOW} reducedMotion settings={null} initialView={{ block, look: 'board' }} />);
    const { unmount } = day('2');
    expect(screen.getByTestId('day-block-line').textContent).toBe(`${blockLook(data(), '2').total} items in block Mail`);
    unmount();
    day('6');
    expect(screen.getByTestId('day-block-line').textContent).toBe('Day has no items in block Reports today');
    expect(screen.getByText(/^Day has no items in block Reports today\. Pick/)).toBeTruthy();
  });
  it('Day with a block that has no items today says so; without block= nothing is filtered', () => {
    const { unmount } = render(<LiveWork source={source} roadmap={ROADMAP} now={NOW} reducedMotion settings={null} initialView={{ block: '6' }} />);
    expect(screen.getByTestId('day-block-line').textContent).toBe('Day has no items in block 6 today');
    unmount();
    render(<LiveWork source={source} roadmap={ROADMAP} now={NOW} reducedMotion settings={null} initialView={{ look: 'board' }} />);
    expect(screen.queryByTestId('day-block-filter')).toBeNull();
    expect(screen.getByTestId('live-work').textContent).toContain('Other block');
  });
});
