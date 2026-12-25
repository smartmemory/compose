/**
 * usab-s5-feature-panel.test.jsx — COMP-USABILITY-S5-FEATURE-PANEL: a feature's id and title on the Map open a read-only
 * feature panel beside it (address `node=feature:<id>`), in the record panel's slot.
 * fetch is answered by the real Map read (lib/roadmap-screen-read.js over the test roadmap) and, for the entry route, by
 * answers built from the same records (the route itself is tested in test/usab-s5-roadmap-entry-read.test.js).
 * Mechanism: the panel's title, status, block, entry text and source; units from the Map route, a unit click opening the
 * record panel in its place; plan text opened in place; no plan, no wave, drift, the continues line; not on the roadmap;
 * copy path; the chevron still expanding in place; no edit, status, kill or delete control.
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { loadScreenSources, readScreenLevel, findInTree } from '../../lib/roadmap-screen-read.js';
import { TEST_RECORDS_FILE } from '../../lib/roadmap-map.js';
import FeaturePanel from '../../src/components/roadmap/FeaturePanel.jsx';
import RoadmapMapView from '../../src/components/roadmap/RoadmapMapView.jsx';
import { notParsedOf, roadmapUnitLinks } from '../../server/roadmap-map-routes.js';
import { statusWord } from '../../src/lib/statusWord.js';

const src = loadScreenSources(TEST_RECORDS_FILE, { warn: () => {}, workspaceRoot: null });
const BIG = '2';
const FEATURE = 'BUG-DECISIONS-LINKER-SEES-1000-ONLY-1'; // 9th feature of block 2, has one task
const NO_TASK = src.map.features.find((f) => (src.map.flagsOf.get(f.id) ?? []).includes('open-with-no-task'))?.id;
const links = roadmapUnitLinks(src);
const calls = [];

function json(body, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }); }

/** The entry route's answer for a feature of the test roadmap (FEATURE: a truncated entry and a wave; NO_TASK: a plan file). */
function entryAnswer(q) {
  const f = src.map.featureById.get(q.id);
  if (!f) return json({ error: 'not on the roadmap', id: q.id, not_on_roadmap: true }, 404);
  if (q.part === 'plan') return json({ id: q.id, plan: { name: 'plan.md', exists: true, text: `# ${q.id} plan\nthe plan text`, truncated: false } });
  const b = src.map.blockById.get(f.parent);
  const line = f.source?.line ?? 1;
  return json({
    id: f.id, title: f.title, status: f.status, block: { id: b.id, title: b.title }, flags: src.map.flagsOf.get(f.id) ?? [],
    source: `smart-memory-docs/docs/ROADMAP.md:${line}`, source_path: '~/ws/smart-memory-docs/docs/ROADMAP.md',
    entry: { line, text: `### ${f.id} — ${f.title}\n**Status:** ${f.status}`, shown: 2, total: q.id === FEATURE ? 300 : 2,
      truncated: q.id === FEATURE, continues_from: q.id === FEATURE ? line + 120 : null },
    entry_missing: null, ...(q.id === FEATURE && { statusNote: 'Roadmap: COMPLETE · Record: PLANNED' }),
    plan: { name: 'plan.md', exists: q.id === NO_TASK },
    waves: q.id === FEATURE ? [{ unit: src.map.tasksOf.get(FEATURE)[0].id, wave: 'WAVE-X', step: 's1' }] : [],
  });
}

let clip;
beforeEach(() => {
  calls.length = 0;
  clip = vi.fn();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: clip }, configurable: true });
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const u = new URL(String(url), 'http://localhost');
    calls.push(`${init?.method ?? 'GET'} ${u.pathname}${u.search}`);
    const q = Object.fromEntries(u.searchParams);
    if (u.pathname === '/api/roadmap/map') {
      const lv = readScreenLevel(src, q);
      return json(lv.level === 'block' ? { ...lv, not_parsed: notParsedOf(src.map.meta) } : lv);
    }
    if (u.pathname === '/api/roadmap/map/entry') return entryAnswer(q);
    if (u.pathname === '/api/roadmap/map/units') return json({ units: links.units, records: links.records });
    if (u.pathname === '/api/roadmap/map/find') return json(findInTree(src, q.q ?? '', { limit: q.limit }));
    return json({ error: 'unexpected' }, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

const taskId = () => src.map.tasksOf.get(FEATURE)[0].id;
async function openBlockAndFeatureRow(container) {
  const blockRow = await waitFor(() => { const el = container.querySelector(`[data-map-row="block"][data-node-id="${BIG}"]`); expect(el).toBeTruthy(); return el; });
  fireEvent.click(blockRow.querySelector('button[aria-label="open"]'));
  return waitFor(() => { const el = container.querySelector(`[data-map-row="feature"][data-node-id="${FEATURE}"]`); expect(el).toBeTruthy(); return el; });
}
const panel = () => screen.getByTestId('feature-panel');

describe('feature panel (COMP-USABILITY-S5)', () => {
  it('an entry, units or a plan that could not be read are named in words, the raw text is in the console', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let entry = [500, { error: "EACCES: permission denied, open '/x/ROADMAP.md'" }];
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const u = String(url);
      if (u.includes('part=plan')) return json({ error: "ENOENT: no such file or directory, open '/x/plan.md'" }, 500);
      if (u.includes('/map/entry')) return json(entry[1], entry[0]);
      return json({}, 502);
    }));
    render(<FeaturePanel id="F-1" />);
    expect((await screen.findByTestId('feature-entry-error')).textContent).toBe('The roadmap entry could not be read.');
    expect((await screen.findByTestId('feature-units-error')).textContent).toBe('The list of units could not be read.');
    expect(warned.mock.calls.flat().join(' ')).toContain('EACCES');
    cleanup();
    entry = [200, { id: 'F-1', title: 'One', status: 'PLANNED', plan: { name: 'plan.md', exists: true }, waves: [], flags: [] }];
    render(<FeaturePanel id="F-1" />);
    fireEvent.click(await screen.findByTestId('feature-plan-open'));
    expect((await screen.findByTestId('feature-plan-error')).textContent).toBe('The plan was not found.');
    warned.mockRestore();
  });
  it('a feature title opens the panel beside the Map: title, status, block, entry text, source, units, wave', async () => {
    const { container } = render(<RoadmapMapView />);
    const row = await openBlockAndFeatureRow(container);
    fireEvent.click(row.querySelector(`[data-feature-for="${FEATURE}"]`));
    await waitFor(() => expect(screen.getByTestId('feature-entry-text').textContent).toContain(`### ${FEATURE}`));
    const f = src.map.featureById.get(FEATURE);
    const p = within(panel());
    expect(p.getByTestId('feature-title').textContent).toBe(f.title);
    expect(p.getByTestId('feature-status').textContent).toBe(statusWord(f.status).toLowerCase());
    expect(p.getByTestId('feature-status-note').textContent).toBe('Roadmap: COMPLETE · Record: PLANNED'); // the difference is named
    expect(p.getByTestId('feature-block').textContent).toBe(`block ${BIG} ${src.map.blockById.get(BIG).title}`);
    expect(p.getByTestId('feature-source').textContent).toMatch(/ROADMAP\.md:\d+$/);
    expect(p.getByTestId('feature-entry-continues').textContent).toMatch(/^entry continues in ROADMAP\.md from line \d+$/);
    await waitFor(() => expect(container.querySelector(`[data-feature-unit="${taskId()}"]`)).toBeTruthy());
    expect(p.getByTestId('feature-waves').textContent).toContain('WAVE-X');
    expect(new URLSearchParams(window.location.search).get('node')).toBe(`feature:${FEATURE}`);
    // the entry route took the id only; nothing was posted (no open on the Mac, no write)
    expect(calls.filter((c) => c.includes('/api/roadmap/map/entry'))).toEqual([`GET /api/roadmap/map/entry?id=${FEATURE}`]);
    expect(calls.some((c) => !c.startsWith('GET '))).toBe(false);
  });

  it('has no edit, status, kill or delete control; copy path copies the roadmap line; open on Mac stays', async () => {
    window.history.replaceState(null, '', `/?view=roadmap-map&node=feature:${FEATURE}`);
    render(<RoadmapMapView />);
    await waitFor(() => expect(screen.getByTestId('feature-copy-path')).toBeTruthy());
    const labels = within(panel()).queryAllByRole('button').map((b) => (b.textContent || b.getAttribute('aria-label') || '').trim().toLowerCase());
    for (const l of labels) expect(l).not.toMatch(/edit|status|kill|delete|remove|save/);
    expect(within(panel()).queryAllByRole('textbox').length + within(panel()).queryAllByRole('combobox').length).toBe(0);
    fireEvent.click(screen.getByTestId('feature-copy-path'));
    expect(clip).toHaveBeenCalledWith(expect.stringMatching(/^smart-memory-docs\/docs\/ROADMAP\.md:\d+$/));
    expect(within(screen.getByTestId('feature-secondary')).getByText('open on Mac')).toBeTruthy();
  });

  it('a unit in the panel opens the unit record panel in its place', async () => {
    window.history.replaceState(null, '', `/?view=roadmap-map&node=feature:${FEATURE}`);
    const { container } = render(<RoadmapMapView />);
    const btn = await waitFor(() => { const el = container.querySelector(`[data-feature-unit="${taskId()}"]`); expect(el).toBeTruthy(); return el; });
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId('unit-record-panel').getAttribute('data-unit')).toBe(taskId()));
    expect(screen.queryByTestId('feature-panel')).toBeNull();
    expect(new URLSearchParams(window.location.search).get('node')).toBe(`task:${taskId()}`);
  });

  it('a feature with no tasks: "no units yet", the drift, and a plan line whose text opens in place', async () => {
    expect(NO_TASK).toBeTruthy();
    window.history.replaceState(null, '', `/?view=roadmap-map&node=feature:${NO_TASK}`);
    render(<RoadmapMapView />);
    await waitFor(() => expect(screen.getByTestId('feature-no-units').textContent).toBe('no units yet'));
    expect(within(screen.getByTestId('feature-drift')).getByText('open, no task')).toBeTruthy();
    expect(screen.getByTestId('feature-no-wave').textContent).toBe('no wave');
    fireEvent.click(screen.getByTestId('feature-plan-open'));
    await waitFor(() => expect(screen.getByTestId('feature-plan-text').textContent).toContain('the plan text'));
  });

  it('no plan file and an address naming a feature no longer on the roadmap', async () => {
    window.history.replaceState(null, '', `/?view=roadmap-map&node=feature:${FEATURE}`);
    const { unmount } = render(<RoadmapMapView />);
    await waitFor(() => expect(screen.getByTestId('feature-no-plan').textContent).toBe('no plan file'));
    unmount();
    window.history.replaceState(null, '', '/?view=roadmap-map&node=feature:GONE-FEATURE-9');
    render(<RoadmapMapView />);
    await waitFor(() => expect(screen.getByTestId('feature-not-on-roadmap').textContent).toBe('GONE-FEATURE-9: not on the roadmap'));
  });

  it('the chevron still expands the tasks in place and opens no panel; ✕ closes the panel', async () => {
    const { container } = render(<RoadmapMapView />);
    const row = await openBlockAndFeatureRow(container);
    fireEvent.click(row.querySelector('button[aria-label="open"]'));
    await waitFor(() => expect(container.querySelector(`[data-map-row="task"][data-node-id="${taskId()}"]`)).toBeTruthy());
    expect(screen.queryByTestId('feature-panel')).toBeNull();
    fireEvent.click(row.querySelector(`[data-feature-for="${FEATURE}"]`));
    await waitFor(() => expect(screen.getByTestId('feature-panel')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Close feature' }));
    await waitFor(() => expect(screen.queryByTestId('feature-panel')).toBeNull());
    expect(container.querySelector(`[data-map-row="task"][data-node-id="${taskId()}"]`)).toBeTruthy();
  });
});
