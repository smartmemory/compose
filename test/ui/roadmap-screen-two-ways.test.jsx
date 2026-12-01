/**
 * roadmap-screen-two-ways.test.jsx — COMP-ROADMAP-SCREEN-TWO-WAYS-1: one render test per way.
 * fetch is answered by the real read (lib/roadmap-screen-read.js over the test roadmap), so the screens see the
 * route's real pages. Each way opens a block (the largest, 369 features: first page only, then load more),
 * a feature, and sees its task. Way B also opens a block's idea list (one row per cluster).
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { loadScreenSources, readScreenLevel, readBlockIdeas } from '../../lib/roadmap-screen-read.js';
import { TEST_RECORDS_FILE } from '../../lib/roadmap-map.js';
import TreeView from '../../src/components/vision/TreeView.jsx';
import { VIEW_KEYS, SUB_LABELS } from '../../lib/view-keys.js';
import RoadmapMapView from '../../src/components/roadmap/RoadmapMapView.jsx';

const src = loadScreenSources(TEST_RECORDS_FILE, { warn: () => {} });
const BIG = '2';
const FEATURE = 'BUG-DECISIONS-LINKER-SEES-1000-ONLY-1'; // 9th feature of block 2, has one task
const calls = [];

function json(body, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }); }

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = new URL(String(url), 'http://localhost');
    calls.push(u.pathname + u.search);
    const q = Object.fromEntries(u.searchParams);
    if (u.pathname === '/api/roadmap/map') return json(readScreenLevel(src, q));
    if (u.pathname === '/api/roadmap/map/ideas') { const b = readBlockIdeas(src, q.block); return b ? json(b) : json({ error: 'none' }, 404); }
    return json({ error: 'unexpected' }, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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
