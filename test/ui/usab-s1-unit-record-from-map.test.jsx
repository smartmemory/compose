/**
 * COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP: a task row on the roadmap Map opens the unit's record beside the Map, in the same
 * panel Day uses (shared/UnitRecordPanel.jsx); the verdict opens it with the report shown; [x] keeps the Map's open rows.
 * fetch is stubbed: three small map levels and the record/file routes' shapes (COMP-UNIT-RECORD-PANEL-1 fixtures).
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NavigationContext } from '../../src/lib/navigation.jsx';
import RoadmapMapView from '../../src/components/roadmap/RoadmapMapView.jsx';
import UnitRecordPanel from '../../src/components/shared/UnitRecordPanel.jsx';
import UnitRecord from '../../src/components/cockpit/ops/looks/UnitRecord.jsx';
import { useUnitRecord } from '../../src/lib/useUnitRecord.js';

// 1. Fixtures -----------------------------------------------------------------------------------------------------------

const node = (o) => ({ status: 'IN_PROGRESS', children: 0, by_status: {}, flags: {}, open_tasks: 0, ...o });
const LEVELS = {
  root: [node({ id: '1', level: 'block', title: 'Demo 2026-12-04 and video', children: 1 })],
  'block:1': [node({ id: 'F-PACK-1', level: 'feature', title: 'sample demo package', parent: '1', children: 2,
    source: { file: 'smart-memory-docs/docs/ROADMAP.md', line: 3970 }, source_path: '~/ws/smart-memory-docs/docs/ROADMAP.md' })],
  'feature:F-PACK-1': [
    node({ id: 'T-A', level: 'task', title: 'T-A: sample demo package', parent: 'F-PACK-1', verdict: 'READY FOR REVIEW',
      units: ['T-A'], source: { file: 'ops/units/T-A' }, source_path: '~/ws/ops/units/T-A' }),
    node({ id: 'T-B', level: 'task', title: 'T-B: no review yet', parent: 'F-PACK-1', verdict: null,
      units: ['T-B'], source: { file: 'ops/units/T-B' }, source_path: '~/ws/ops/units/T-B' }),
  ],
};
const none = { count: 0, line: null, file: null, withoutVerdict: [] };
const record = (id, o = {}) => ({
  id, lane: 'demo-lead', step: 'review', stampRow: true, why: { text: 'report says READY FOR REVIEW', since: null, source: 'report' },
  waitsOn: [], verdicts: { review: none, report: none, verdict: none }, events: [], job: null, jobCount: 0, wave: null,
  files: [{ name: 'brief.md', kind: 'brief', size: 2048 }], sources: { stamps: 'ok', 'unit folder': 'ok' }, ...o,
});
const RECORDS = {
  'T-A': record('T-A', {
    verdicts: { review: none, report: { count: 2, line: 'VERDICT: READY FOR REVIEW ops e5ac095', file: 'report.md', withoutVerdict: [] }, verdict: none },
    files: [{ name: 'brief.md', kind: 'brief', size: 2048 }, { name: 'report-old.md', kind: 'report', size: 1024 }, { name: 'report.md', kind: 'report', size: 4096 }],
  }),
  'T-B': record('T-B', { lane: null, stampRow: false }),
  'T-TWIN': record('T-TWIN', { lane: null, step: null, stampRow: false, filed: ['desk', 'side'] }),
};

const calls = [];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = new URL(String(url), 'http://localhost');
    calls.push(u.pathname + u.search);
    const q = Object.fromEntries(u.searchParams);
    if (u.pathname === '/api/roadmap/map') {
      const key = q.block ? `block:${q.block}` : q.feature ? `feature:${q.feature}` : 'root';
      const children = LEVELS[key] ?? [];
      return json({ level: key === 'root' ? 'block' : key.startsWith('block') ? 'feature' : 'task', children, total: children.length, next_offset: null });
    }
    const m = u.pathname.match(/^\/api\/units\/([^/]+)\/(record|file)$/);
    if (m && m[2] === 'record') return RECORDS[m[1]] ? json(RECORDS[m[1]]) : json({ error: 'not found' }, 404);
    if (m && m[2] === 'file') return json({ name: q.name, size: 4096, text: `# ${m[1]} ${q.name}\nVERDICT: READY FOR REVIEW`, truncated: false });
    return json({ error: 'unexpected' }, 404);
  }));
});
// COMP-USABILITY-S2: the Map's open rows live in the address, so each test starts from a clean one.
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

// 2. Helpers ------------------------------------------------------------------------------------------------------------

function renderMap() {
  const nav = { openView: vi.fn(), openRoom: vi.fn(), canNavigate: () => true, openLocalFile: vi.fn() };
  const view = render(<NavigationContext.Provider value={nav}><RoadmapMapView /></NavigationContext.Provider>);
  return { ...view, nav };
}

async function openToTasks(container) {
  const block = await waitFor(() => { const el = container.querySelector('[data-map-row="block"][data-node-id="1"]'); expect(el).toBeTruthy(); return el; });
  fireEvent.click(block.querySelector('button[aria-label="open"]'));
  const feat = await waitFor(() => { const el = container.querySelector('[data-node-id="F-PACK-1"]'); expect(el).toBeTruthy(); return el; });
  fireEvent.click(feat.querySelector('button[aria-label="open"]'));
  await waitFor(() => expect(container.querySelectorAll('[data-map-row="task"]').length).toBe(2));
}
const recordReads = (id) => calls.filter((c) => c === `/api/units/${id}/record`).length;
const panels = () => screen.queryAllByTestId('unit-record-panel');

// 3. Tests --------------------------------------------------------------------------------------------------------------

describe('Map: a task row opens the unit record beside the Map', () => {
  it('row click opens one panel, headed by the unit id, with the record read once; the Map keeps its rows', async () => {
    const { container } = renderMap();
    await openToTasks(container);
    fireEvent.click(container.querySelector('[data-record-for="T-A"]'));
    const panel = await screen.findByRole('complementary', { name: 'Record of T-A' });
    expect(within(panel).getByTestId('unit-record-panel-id').textContent).toBe('T-A');
    await waitFor(() => expect(within(panel).getByTestId('unit-record-why').textContent).toContain('report says READY FOR REVIEW'));
    expect(within(panel).getByTestId('unit-record-verdicts').textContent).toContain('VERDICT: READY FOR REVIEW ops e5ac095');
    expect(recordReads('T-A')).toBe(1);
    expect(container.querySelectorAll('[data-map-row="task"]').length).toBe(2);
    expect(container.querySelector('[data-node-id="F-PACK-1"]')).toBeTruthy();
  });

  it('the verdict opens the panel with the newest report the record names shown in the viewer', async () => {
    const { container } = renderMap();
    await openToTasks(container);
    fireEvent.click(container.querySelector('[data-verdict-for="T-A"]'));
    const viewer = await screen.findByTestId('unit-file-viewer');
    expect(viewer.getAttribute('aria-label')).toBe('report.md of T-A');
    await waitFor(() => expect(viewer.textContent).toContain('# T-A report.md'));
    expect(calls).toContain('/api/units/T-A/file?name=report.md');
    expect(recordReads('T-A')).toBe(1);
  });

  it('the verdict of the task that is already open shows its report; a click beside the rows closes the record', async () => {
    const { container } = renderMap();
    await openToTasks(container);
    const press = async (el) => { fireEvent.mouseDown(el); fireEvent.click(el); await new Promise((done) => setTimeout(done, 10)); };
    await press(container.querySelector('[data-record-for="T-A"]'));
    await screen.findByRole('complementary', { name: 'Record of T-A' });
    await press(container.querySelector('[data-verdict-for="T-A"]'));
    expect((await screen.findByTestId('unit-file-viewer')).getAttribute('aria-label')).toBe('report.md of T-A');
    expect(window.location.search).toContain('T-A');
    await press(container.querySelector('[data-map-header]'));
    expect(panels()).toHaveLength(0);
  });

  it('a task with no verdict says "no verdict" as text; its title still opens the panel, which says no review yet', async () => {
    const { container } = renderMap();
    await openToTasks(container);
    const row = container.querySelector('[data-map-row="task"][data-node-id="T-B"]');
    expect(row.querySelector('[data-verdict-for]')).toBeNull();
    expect(row.textContent).toContain('no verdict');
    fireEvent.click(row.querySelector('[data-record-for="T-B"]'));
    const panel = await screen.findByRole('complementary', { name: 'Record of T-B' });
    await waitFor(() => expect(within(panel).getByTestId('unit-record-verdicts').textContent).toContain('no review yet'));
    // no stamp row = no lane: the board could not open on it, so the panel says why instead of offering the button
    expect(within(panel).queryByTestId('look-open-board')).toBeNull();
    expect(within(panel).getByTestId('unit-record-board-why').textContent).toContain('not on the Cadence board: no stamp row');
  });

  it('a second row switches the one panel; [x] closes it and the Map keeps its open rows', async () => {
    const { container } = renderMap();
    await openToTasks(container);
    fireEvent.click(container.querySelector('[data-record-for="T-A"]'));
    await screen.findByRole('complementary', { name: 'Record of T-A' });
    await waitFor(() => expect(screen.getByTestId('unit-record-verdicts').textContent).toContain('e5ac095'));
    fireEvent.click(container.querySelector('[data-record-for="T-B"]'));
    const switched = screen.getByRole('complementary', { name: 'Record of T-B' });
    await waitFor(() => expect(within(switched).getByTestId('unit-record-verdicts').textContent).toContain('no review yet'));
    expect(panels().length).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close record' }));
    expect(panels().length).toBe(0);
    expect(container.querySelectorAll('[data-map-row="task"]').length).toBe(2);
    expect(container.querySelector('[data-node-id="F-PACK-1"]')).toBeTruthy();
  });

  it('the bottom row: Show on Day, the Cadence board on that unit, and the folder open (moved off the task row)', async () => {
    const { container, nav } = renderMap();
    await openToTasks(container);
    expect(container.querySelector('[data-map-row="task"][data-node-id="T-A"]').textContent).not.toMatch(/\bopen\b/);
    fireEvent.click(container.querySelector('[data-record-for="T-A"]'));
    const panel = await screen.findByRole('complementary', { name: 'Record of T-A' });
    await waitFor(() => expect(within(panel).getByTestId('unit-record-why')).toBeTruthy());
    fireEvent.click(within(panel).getByTestId('unit-record-show-day'));
    expect(nav.openView).toHaveBeenCalledWith('day');
    fireEvent.click(within(panel).getByTestId('look-open-board'));
    expect(nav.openRoom).toHaveBeenCalledWith('cadence', { kind: 'unit', id: 'T-A', lane: 'demo-lead' });
    expect(within(panel).getByTestId('unit-record-folder').textContent).toContain('open');
  });
});

describe('one panel switching units', () => {
  it('no render ever pairs a unit id with another unit\'s record (the hook says loading until the new read lands)', async () => {
    const seen = [];
    function Probe({ id }) { const r = useUnitRecord(id); seen.push([id, r.status, r.record?.id ?? null]); return null; }
    const v = render(<Probe id="T-A" />);
    await waitFor(() => expect(seen.at(-1)).toEqual(['T-A', 'ok', 'T-A']));
    v.rerender(<Probe id="T-B" />);
    await waitFor(() => expect(seen.at(-1)).toEqual(['T-B', 'ok', 'T-B']));
    v.rerender(<Probe id={null} />);
    expect(seen.at(-1)).toEqual([null, 'idle', null]);
    expect(seen.filter(([id, , rid]) => rid && rid !== id)).toEqual([]);
  });
});

describe('F-07: one id in two lanes', () => {
  it('the panel says the true reason and asks which one; the answer opens that lane', async () => {
    const onOpenBoard = vi.fn();
    render(<UnitRecordPanel id="T-TWIN" onOpenBoard={onOpenBoard} boardNeedsLane onClose={() => {}} />);
    const panel = await screen.findByRole('complementary', { name: 'Record of T-TWIN' });
    await waitFor(() => expect(within(panel).getByTestId('unit-record-which').textContent).toContain('filed 2 times'));
    expect(panel.textContent).toContain('step: not shown, because this work is filed 2 times (desk, side)');
    expect(panel.textContent).not.toMatch(/no stamp row|no lane/);
    expect(within(panel).getAllByTestId('look-open-board').map((b) => b.textContent)).toEqual(['The one in desk', 'The one in side']);
    fireEvent.click(within(panel).getByText('The one in side'));
    expect(onOpenBoard).toHaveBeenCalledExactlyOnceWith({ id: 'T-TWIN', lane: 'side' });
  });
});

describe("Day's panel unchanged", () => {
  it('without onClose the panel draws no header and no row of its own, and the same record words as UnitRecord', async () => {
    const a = render(<UnitRecordPanel id="T-B" />);
    await waitFor(() => expect(a.getByTestId('unit-record-verdicts')).toBeTruthy());
    expect(a.queryByRole('complementary')).toBeNull();
    expect(a.queryByTestId('unit-record-secondary')).toBeNull();
    const panelText = a.getByTestId('unit-record').textContent;
    cleanup();
    const b = render(<UnitRecord id="T-B" />);
    await waitFor(() => expect(b.getByTestId('unit-record-verdicts')).toBeTruthy());
    expect(b.getByTestId('unit-record').textContent).toBe(panelText);
  });
});

describe('C6-D-6: the record says the time of this computer, whichever page opened it', () => {
  const zone = process.env.TZ;
  afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

  it.each([['Asia/Singapore', '2026-12-24 02:30'], ['America/Los_Angeles', '2026-12-23 10:30']])('%s', async (tz, shown) => {
    process.env.TZ = tz;
    RECORDS['T-TIME'] = record('T-TIME', { events: [{ t: Date.parse('2026-12-23T18:30:00Z'), what: 'filed', source: 'stamps' }] });
    render(<UnitRecordPanel id="T-TIME" onClose={() => {}} />); // as the Map and the window over every page open it
    const map = (await screen.findByText(/filed/)).textContent;
    cleanup();
    render(<UnitRecordPanel id="T-TIME" offsetMin={-new Date().getTimezoneOffset()} />); // as Day opens it
    const day = (await screen.findByText(/filed/)).textContent;
    expect(map).toContain(shown);
    expect(map).toBe(day);
  });
});
