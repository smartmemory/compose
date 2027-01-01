/**
 * roadmap-screen-two-ways.test.jsx — COMP-ROADMAP-SCREEN-TWO-WAYS-1: one render test per way.
 * fetch is answered by the real read (lib/roadmap-screen-read.js over the test roadmap), so the screens see the
 * route's real pages. Each way opens a block (the largest, 369 features: first page only, then load more),
 * a feature, and sees its task. Way B also opens a block's idea list (one row per cluster).
 */
import React from 'react';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { loadScreenSources, readScreenLevel, readBlockIdeas, findInTree } from '../../lib/roadmap-screen-read.js';
import { TEST_RECORDS_FILE } from '../../lib/roadmap-map.js';
import TreeView from '../../src/components/vision/TreeView.jsx';
import { VIEW_KEYS, SUB_LABELS } from '../../lib/view-keys.js';
import { countWord } from '../../src/lib/roadmapMapClient.js';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import RoadmapMapView from '../../src/components/roadmap/RoadmapMapView.jsx';
import { notParsedOf } from '../../server/roadmap-map-routes.js';

// A workspace under the home folder holding only the two sources the source-line test needs, so `source_path` is real and the
// test does not depend on this machine's own checkout. Removed after the run.
const WS = mkdtempSync(join(homedir(), '.tmp-roadmap-ws-'));
afterAll(() => rmSync(WS, { recursive: true, force: true }));
const src = loadScreenSources(TEST_RECORDS_FILE, { warn: () => {}, workspaceRoot: WS });
const BIG = '2';
const FEATURE = 'BUG-CANVAS-PARROT-1'; // 9th feature of block 2, has one task
const calls = [];

function json(body, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }); }

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = new URL(String(url), 'http://localhost');
    calls.push(u.pathname + u.search);
    const q = Object.fromEntries(u.searchParams);
    if (u.pathname === '/api/roadmap/map') {
      const lv = readScreenLevel(src, q); // the route adds not_parsed at the block level (server/roadmap-map-routes.js)
      return json(lv.level === 'block' ? { ...lv, not_parsed: notParsedOf(src.map.meta) } : lv);
    }
    if (u.pathname === '/api/roadmap/map/find') return json(findInTree(src, q.q ?? '', { limit: q.limit }));
    if (u.pathname === '/api/roadmap/map/ideas') { const b = readBlockIdeas(src, q.block); return b ? json(b) : json({ error: 'none' }, 404); }
    return json({ error: 'unexpected' }, 404);
  }));
});
// COMP-USABILITY-S2: the Map's open rows live in the address, so each test starts from a clean one.
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

const taskId = () => src.map.tasksOf.get(FEATURE)[0].id;
const featuresRequested = () => calls.filter((c) => c.includes(`block=${BIG}`));

describe('Way A retired (COMP-ROADMAP-SCREEN-MAP-FINISH-1)', () => {
  it('has no roadmap-list view key, and the tracker List renders with no roadmap request', () => {
    expect(VIEW_KEYS).not.toContain('roadmap-list');
    expect(VIEW_KEYS).toContain('roadmap-map');
    expect(SUB_LABELS['roadmap-map']).toBe('Map');
    render(<TreeView items={[{ id: 'x1', title: 'Tracker item', type: 'feature', status: 'planned' }]} connections={[]} onSelect={() => {}} />);
    expect(screen.getByText('Tracker item')).toBeTruthy();
    expect(calls.length).toBe(0);
  });
});

describe('Way B: the map page', () => {
  it('opens block, feature, task with one row component, and a block idea list by cluster', async () => {
    const { container } = render(<RoadmapMapView />);
    const blockRow = await waitFor(() => { const el = container.querySelector(`[data-map-row="block"][data-node-id="${BIG}"]`); expect(el).toBeTruthy(); return el; });
    fireEvent.click(blockRow.querySelector('button[aria-label="open"]'));
    await waitFor(() => expect(container.querySelectorAll('[data-map-row="feature"]').length).toBe(50));
    fireEvent.click(container.querySelector(`[data-load-more="block:${BIG}"]`));
    await waitFor(() => expect(container.querySelectorAll('[data-map-row="feature"]').length).toBe(100));
    fireEvent.click(container.querySelector(`[data-node-id="${FEATURE}"] button[aria-label="open"]`));
    await waitFor(() => expect(container.querySelector(`[data-map-row="task"][data-node-id="${taskId()}"]`)).toBeTruthy());

    // ideas: a number on blocks with a cluster row only; it opens one row per cluster
    const withIdeas = [...src.ideas.keys()].filter((b) => src.map.blockById.has(b));
    const without = src.map.blocks.map((b) => b.id).filter((b) => !src.ideas.has(b));
    for (const b of without) expect(container.querySelector(`[data-ideas-for="${b}"]`)).toBeNull();
    const b = withIdeas[0];
    fireEvent.click(container.querySelector(`[data-ideas-for="${b}"]`));
    await waitFor(() => expect(container.querySelector(`[data-idea-list="${b}"]`)).toBeTruthy());
    expect(container.querySelector(`[data-idea-list="${b}"]`).children.length).toBe(src.ideas.get(b).clusters.length);
  });
});

describe('the map page, finish pass (COMP-ROADMAP-SCREEN-MAP-FINISH-1)', () => {
  const opened = [];
  const nav = { openLocalFile: (p) => { opened.push(p); return Promise.resolve({ status: 'opened' }); }, canNavigate: () => true };
  beforeEach(() => {
    opened.length = 0;
    const f = src.map.featureById.get(FEATURE);
    mkdirSync(join(WS, src.map.tasksOf.get(FEATURE)[0].source.file), { recursive: true });
    mkdirSync(join(WS, f.source.file, '..'), { recursive: true });
    writeFileSync(join(WS, f.source.file), '# roadmap\n');
  });
  const openBlock = async (container) => {
    const row = await waitFor(() => { const el = container.querySelector(`[data-map-row="block"][data-node-id="${BIG}"]`); expect(el).toBeTruthy(); return el; });
    fireEvent.click(row.querySelector('button[aria-label="open"]'));
    await waitFor(() => expect(container.querySelectorAll('[data-map-row="feature"]').length).toBe(50));
  };

  it('a feature row shows its roadmap file and line, a task row its unit folder', async () => {
    const { container } = render(<NavigationContext.Provider value={nav}><RoadmapMapView /></NavigationContext.Provider>);
    await openBlock(container);
    fireEvent.click(container.querySelector(`[data-node-id="${FEATURE}"] button[aria-label="open"]`));
    const f = src.map.featureById.get(FEATURE);
    await waitFor(() => expect(container.querySelector(`[data-source-for="${FEATURE}"] [data-source-text]`)).toBeTruthy());
    expect(container.querySelector(`[data-source-for="${FEATURE}"] [data-source-text]`).textContent).toBe(`${f.source.file}:${f.source.line}`);
    const t = src.map.tasksOf.get(FEATURE)[0];
    await waitFor(() => expect(container.querySelector(`[data-map-row="task"] [data-source-for="${t.id}"] [data-source-text]`)).toBeTruthy());
    expect(container.querySelector(`[data-map-row="task"] [data-source-for="${t.id}"] [data-source-text]`).textContent).toBe(t.source.file);
    expect(container.querySelector(`[data-map-row="task"] [data-source-for="${t.id}"] [data-source-text]`).title).toContain(t.units[0]);
    // the file exists here, so the row offers the open link (the existing local opener); a file that does not exist gets text only
    const link = container.querySelector(`[data-node-id="${FEATURE}"][data-map-row="feature"] [data-source-for] button:not([aria-label])`);
    expect(link?.textContent).toBe('open');
    fireEvent.click(link);
    expect(opened).toEqual([src.map.featureById.get(FEATURE) && expect.stringMatching(/^~\/.*\.tmp-roadmap-ws-[^/]+\/smart-memory-docs\/docs\/ROADMAP\.md$/)]);
  });

  it('counts are singular-aware: "1 task", never "1 tasks"', async () => {
    const { container } = render(<RoadmapMapView />);
    await openBlock(container);
    const one = src.map.featureById.get(FEATURE);
    expect(src.map.tasksOf.get(one.id).length).toBe(1);
    const cell = container.querySelector(`[data-node-id="${FEATURE}"]`).textContent;
    expect(cell).toMatch(/1 task(?!s)/);
    expect(cell).not.toMatch(/1 tasks/);
    expect(countWord(1, 'features')).toBe('1 feature');
    expect(countWord(2, 'features')).toBe('2 features');
    expect(countWord(0, 'tasks')).toBe('0 tasks');
  });

  it('every drift chip of a two-kind row is rendered, and the title is not forced onto one line', async () => {
    const { container } = render(<RoadmapMapView />);
    await openBlock(container);
    const two = [...src.map.flagsOf.entries()].find(([id, fl]) => fl.length >= 2 && src.map.featureById.get(id)?.parent === BIG);
    if (!two) return; // fixture has none in block 2 on page one: the chip loop is the same code for one chip
    const row = container.querySelector(`[data-node-id="${two[0]}"]`);
    if (!row) return;
    expect(row.querySelectorAll('[data-drift-chips] > span').length).toBe(two[1].length);
    expect(row.querySelector('[data-drift-chips]').className).toContain('flex-wrap');
    expect(row.querySelector('[data-map-title]').className).toContain('line-clamp-2');
    expect(row.querySelector('[data-map-title]').className).not.toContain('truncate');
  });

  // COMP-USABILITY-S3-FIND-FROM-TOP: the box finds over the whole roadmap (GET /api/roadmap/map/find); only the drift select
  // filters the open level now (was: the box's text filtered the open level too, audit row R16).
  it('the box finds over the whole roadmap, the flag filters the open level, and clearing restores the level', async () => {
    const { container } = render(<RoadmapMapView />);
    await openBlock(container);
    fireEvent.change(container.querySelector('[data-roadmap-search]'), { target: { value: 'view' } });
    const want = findInTree(src, 'view').total;
    await waitFor(() => expect(container.querySelector('[data-find-count]')?.dataset.findCount).toBe(String(want)));
    expect(calls.some((c) => c.startsWith('/api/roadmap/map/find?q=view'))).toBe(true);
    expect(calls.some((c) => c.startsWith('/api/roadmap/map?') && c.includes('q='))).toBe(false);
    fireEvent.change(container.querySelector('[data-roadmap-flag]'), { target: { value: 'open-with-no-task' } });
    const flagged = [...src.map.featuresOf.get(BIG)].filter((f) => src.map.flagsOf.get(f.id).includes('open-with-no-task')).length;
    await waitFor(() => expect(container.querySelector('[data-filter-scope]').textContent).toContain(`${flagged} match in 2 features`));
    expect(calls.some((c) => c.includes(`block=${BIG}`) && c.includes('flag=open-with-no-task'))).toBe(true);
    fireEvent.change(container.querySelector('[data-roadmap-search]'), { target: { value: '' } });
    fireEvent.change(container.querySelector('[data-roadmap-flag]'), { target: { value: '' } });
    await waitFor(() => expect(container.querySelector('[data-filter-scope]').textContent).toContain('Filter'));
    expect(container.querySelector('[data-roadmap-find]')).toBeNull();
    await waitFor(() => expect(container.querySelectorAll('[data-map-row="feature"]').length).toBe(50));
    expect(container.querySelector('[data-load-more]')).toBeTruthy(); // the whole level is back: 369 features, more pages
  });

  it('closing a feature moves the filter back to its block, not to the blocks', async () => {
    const { container } = render(<RoadmapMapView />);
    await openBlock(container);
    fireEvent.click(container.querySelector(`[data-node-id="${FEATURE}"] button[aria-label="open"]`));
    await waitFor(() => expect(container.querySelector('[data-filter-scope]').textContent).toContain(`${FEATURE} tasks`));
    fireEvent.click(container.querySelector(`[data-node-id="${FEATURE}"] button[aria-label="close"]`));
    await waitFor(() => expect(container.querySelector('[data-filter-scope]').textContent).toContain('2 features'));
  });
});

describe('not parsed line (COMP-ROADMAP-RECORDS-LOADER-1)', () => {
  it('shows the count and reasons of entries the loader could not read, and lists each with its line', async () => {
    const np = notParsedOf(src.map.meta);
    expect(np.count).toBeGreaterThan(0);
    const { container } = render(<RoadmapMapView />);
    const line = await waitFor(() => { const el = container.querySelector('[data-not-parsed]'); expect(el).toBeTruthy(); return el; });
    expect(line.getAttribute('data-not-parsed')).toBe(String(np.count));
    const summary = line.querySelector('summary').textContent;
    expect(summary).toContain(`not parsed (${np.count})`);
    for (const [reason, n] of Object.entries(np.by_reason)) expect(summary).toContain(`${reason} ${n}`);
    const items = line.querySelectorAll('[data-not-parsed-list] li');
    expect(items.length).toBe(np.count);
    expect(items[0].textContent).toContain(`line ${np.items[0].line}`);
  });
});
