// COMP-PLAN-LOOK-1: the Live work view. Join rules first (lookData.js, lookParts.js), then the view (toggle, days, links,
// keyboard, states, saved look).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup, act } from '@testing-library/react';
import {
  buildLookData, itemsFor, quietFor, stateBreakdown, LOOK_STATES, zoneCounts, currentStep, stateOfKind, savedLook, lookPatch, stuckAge, dayKey, resolveLink,
} from '../../src/components/cockpit/ops/lookData.js';
import { landBands, skyBins, stuckSorted } from '../../src/components/cockpit/ops/looks/lookParts.js';
import { buildUrl } from '../../lib/url-state.js';
import { LiveWork, fragmentView, initialViewFrom } from '../../src/components/cockpit/ops/LiveWorkView.jsx';
import { beltTarget, useRoadmapUnits } from '../../src/components/cockpit/ops/looks/useLookSources.js';
import { stepStateText } from '../../src/components/cockpit/ops/looks/LookDetail.jsx';

const OFF = 480; // SGT
const NOW = Date.parse('2026-12-01T17:20:00+08:00');
const INDEX = {
  asOf: '2026-12-01T09:20:00Z',
  units: [
    { id: 'A-LANDED-1', lane: 'main', title: 'Landed today', state: 'landed', landedAt: '2026-12-01T10:05:00+08:00', authorDoneAt: '2026-11-30T22:00:00+08:00' },
    { id: 'COMP-OPEN-1', lane: 'forge', title: 'In review', state: 'review', dispatchedAt: '2026-11-29T09:00:00+08:00' },
    { id: 'B-OWNER-1', lane: 'main', title: null, state: 'author', waiting: 'owner', ownerWaitSince: '2026-12-01T08:00:00+08:00' },
    { id: 'C-OLD-1', lane: 'ops', title: 'Long ago', state: 'landed', landedAt: '2026-10-01T10:00:00+08:00' },
    { id: 'D-FILED-1', lane: 'ops', title: 'Filed only', state: 'filed' },
    { id: 'E-ODD-1', lane: 'hub', title: 'Odd state', state: 'weird', readyAt: '2026-12-01T12:30:00+08:00' },
    { id: 'F-STALE-1', lane: 'main', title: 'Old review backlog', state: 'review', waiting: 'review', authorDoneAt: '2026-10-01T10:00:00+08:00',
      folder: { path: '~/u/F-STALE-1', files: ['brief.md'] } },
    { id: 'G-HELD-1', lane: 'ops', title: 'Held since yesterday', state: 'held', readyAt: '2026-11-30T15:00:00+08:00' },
    { id: 'H-TASK-1', lane: 'main', title: 'Named by a task', state: 'authoring', dispatchedAt: '2026-12-01T09:00:00+08:00' },
    { id: 'I-RETIRED-1', lane: 'main', title: 'Retired', state: 'retired', readyAt: '2026-10-01T10:00:00+08:00' },
  ],
  coverage: { main: { warnings: ['2 rows skipped (not an object)'] }, broken: { error: 'broken: stamp file not found' } },
};
// The roadmap records lookup (GET /api/roadmap/map/units): H-TASK-1 is named only in a task's units[] list.
const ROADMAP = { status: 'ok', units: { 'H-TASK-1': { id: 'FEAT-H', level: 'task', via: 'task units', feature: 'FEAT-H', featureTitle: 'Feature H', status: 'PLANNED', block: '2', source: 'docs/ROADMAP.md:10', source_path: null } } };
const BELT = { status: 'ok', rows: [{ id: 'COMP-OPEN-1', lane: 'forge' }, { id: 'A-LANDED-1', lane: 'main' }, { id: 'A-LANDED-1', lane: 'hub' }] };
const data = (roadmap = ROADMAP) => buildLookData(INDEX, { roadmap, roadmapCodes: ['COMP-OPEN-1'], now: NOW, offsetMin: OFF });

describe('lookData join', () => {
  it('builds 7 days ending today, today labelled Today', () => {
    const d = data();
    expect(d.days.map((x) => x.date)).toEqual(['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01']);
    expect(d.days[6].label).toBe('Today');
    expect(d.days[5].label).toBe('Mon 11-30');
  });

  it('one item per unit per touched day; every still-open unit is on today, drawn or quiet (COMP-PLAN-LOOK-DAY-1); closed ones are not', () => {
    const d = data();
    const today = itemsFor(d, '2026-12-01').map((i) => `${i.id}:${i.state}`).sort();
    expect(today).toEqual(['A-LANDED-1:landed', 'B-OWNER-1:owner', 'COMP-OPEN-1:running', 'E-ODD-1:unknown',
      'G-HELD-1:held', 'H-TASK-1:running']);
    // open, no stamp in the window, not on the owner: quiet (counted and drawn in the folded group, never dropped)
    expect(quietFor(d, '2026-12-01').map((i) => `${i.id}:${i.state}:${i.kind}`)).toEqual(['D-FILED-1:waiting:filed', 'F-STALE-1:running:review']);
    expect(quietFor(d, 'week')).toHaveLength(2);
    expect(quietFor(d, '2026-11-30')).toHaveLength(0);
    expect(itemsFor(d, '2026-11-30').map((i) => `${i.id}:${i.state}`)).toEqual(['G-HELD-1:worked', 'A-LANDED-1:worked']);
    expect(itemsFor(d, '2026-11-29').map((i) => `${i.id}:${i.state}`)).toEqual(['COMP-OPEN-1:worked']);
    expect(itemsFor(d, 'week')).toHaveLength(9);
    expect(itemsFor(d, 'week').some((i) => i.id === 'C-OLD-1' || i.id === 'I-RETIRED-1')).toBe(false);
  });

  it('fix r1 (M4): a held unit stamped yesterday stays on today and is counted stuck', () => {
    expect(zoneCounts(itemsFor(data(), '2026-12-01'))).toEqual({ stuck: 2, moving: 3, landed: 1 });
    const g = itemsFor(data(), '2026-12-01').find((i) => i.id === 'G-HELD-1');
    expect(g.carried).toBe(true);
    expect(g.lastStamp.what).toBe('ready');
  });

  it('fix r1 (H1): a unit named in a task units[] list is linked to its feature; Vision codes still link; unlinked only when the lookup was read', () => {
    const d = data();
    const all = itemsFor(d, 'week');
    expect(all.every((i) => i.stepState === 'unknown')).toBe(true);
    expect(all.filter((i) => i.linked).map((i) => i.id).sort()).toEqual(['COMP-OPEN-1', 'COMP-OPEN-1', 'H-TASK-1']);
    const h = all.find((i) => i.id === 'H-TASK-1');
    expect(h.link).toMatchObject({ id: 'FEAT-H', level: 'task', feature: 'FEAT-H', vision: false });
    expect(h.roadmap).toBe('FEAT-H');
    expect(d.unlinked).toBe(8);
    expect(all.filter((i) => !i.linked).every((i) => i.linkState === 'unlinked')).toBe(true);
  });

  describe('fix r2 (H1): the stamp row\'s declared link resolves before the id match', () => {
    const LOOKUP = {
      status: 'ok',
      units: {
        'U-INFER-1': { id: 'F-INFER', level: 'feature', via: 'feature', feature: 'F-INFER' },
        'U-TWO-1': { id: 'T-1', level: 'task', via: 'task units', feature: 'F-A', ambiguous: [{ id: 'T-1', level: 'task', feature: 'F-A', source: null }, { id: 'T-2', level: 'task', feature: 'F-B', source: null }] },
      },
      records: {
        'R-DECL': { id: 'R-DECL', level: 'feature', via: 'feature', feature: 'R-DECL', source: 'docs/ROADMAP.md:7', source_path: null },
        'T-9': { id: 'T-9', level: 'task', via: 'task', feature: 'F-NINE' },
      },
    };
    const VISION = new Set(['COMP-MODEL-AB-DECISION']);
    const ROWS = [
      // [name, unit id, declared, expected linkState, expected link.id, expected via]
      ['declared roadmap_id names a record', 'U-NONE-1', { roadmapId: 'R-DECL' }, 'linked', 'R-DECL', 'declared roadmap_id'],
      ['declared roadmap_id names a task: linked to its feature', 'U-NONE-1', { roadmapId: 'T-9' }, 'linked', 'T-9', 'declared roadmap_id'],
      ['real example forge:COMP-STAGE-GRADING-2: declared feature is a Vision code', 'COMP-STAGE-GRADING-2', { features: ['COMP-MODEL-AB-DECISION'] }, 'linked', 'COMP-MODEL-AB-DECISION', 'declared feature'],
      ['declared beats the inferred id match', 'U-INFER-1', { roadmapId: 'R-DECL' }, 'linked', 'R-DECL', 'declared roadmap_id'],
      ['an unresolved declaration falls through to the inferred id match', 'U-INFER-1', { roadmapId: 'NOPE', features: ['NOPE-2'] }, 'linked', 'F-INFER', 'feature'],
      ['records of two features name the id: ambiguous', 'U-TWO-1', {}, 'ambiguous', 'U-TWO-1', 'task units'],
      ['negative control: nothing declared, nothing matches', 'U-NONE-1', {}, 'unlinked', undefined, undefined],
    ];
    for (const [name, id, declared, state, linkId, via] of ROWS) {
      it(name, () => {
        const r = resolveLink(id, LOOKUP, VISION, declared);
        expect(r.linkState).toBe(state);
        expect(r.link?.id).toBe(linkId);
        expect(r.link?.via).toBe(via);
      });
    }
    it('an unresolved declaration is kept on the unlinked result, and a Vision declaration links with the lookup unreadable', () => {
      expect(resolveLink('U-NONE-1', LOOKUP, VISION, { roadmapId: 'NOPE' }).declared).toEqual({ roadmapId: 'NOPE', features: [] });
      expect(resolveLink('X', { status: 'error' }, VISION, { features: ['COMP-MODEL-AB-DECISION'] }).linkState).toBe('linked');
    });
    it('the join reads the index row\'s roadmapId and features, and counts ambiguous apart from unlinked', () => {
      const index = { asOf: null, units: [
        { id: 'U-NONE-1', lane: 'forge', title: 'Declared', state: 'review', roadmapId: 'R-DECL', dispatchedAt: '2026-12-01T09:00:00+08:00' },
        { id: 'U-TWO-1', lane: 'main', title: 'Two features', state: 'review', dispatchedAt: '2026-12-01T09:00:00+08:00' },
        { id: 'U-BARE-1', lane: 'main', title: 'Bare', state: 'review', dispatchedAt: '2026-12-01T09:00:00+08:00' },
      ] };
      const d = buildLookData(index, { roadmap: LOOKUP, roadmapCodes: [], now: NOW, offsetMin: OFF });
      const today = itemsFor(d, '2026-12-01');
      expect(today.find((i) => i.id === 'U-NONE-1').link.via).toBe('declared roadmap_id');
      expect([d.unlinked, d.ambiguous]).toEqual([1, 1]);
    });
  });

  it('fix r1 (H1): an unreadable roadmap lookup marks blocks "unknown", never "unlinked"; Vision codes still resolve', () => {
    const d = data({ status: 'error', error: 'roadmap 500' });
    expect(d.unlinked).toBe(0);
    expect(d.roadmapStatus).toBe('error');
    expect([...itemsFor(d, 'week'), ...quietFor(d, 'week')].filter((i) => i.linkState === 'unknown')).toHaveLength(9);
    expect(resolveLink('COMP-OPEN-1', null, new Set(['COMP-OPEN-1'])).linkState).toBe('linked');
  });

  it('names a lane that failed to read and a lane that skipped rows; the index is marked incomplete; a null index stays null', () => {
    expect(data().warnings).toEqual(['main: 2 rows skipped (not an object)', 'broken: stamp file not found']);
    expect(data().incomplete).toBe(true);
    expect(buildLookData(null)).toBeNull();
  });

  it('current step reads waits before the lane state; an unknown lane state is unknown', () => {
    expect(currentStep({ state: 'author', waiting: 'owner' })).toBe('owner');
    expect(currentStep({ state: 'author', waiting: 'review' })).toBe('review');
    expect(currentStep({ state: 'queue' })).toBe('queued');
    for (const state of ['queue', 'queued', 'ready']) {
      expect(LOOK_STATES[stateOfKind(currentStep({ state }))].label).toBe('ready in lane');
    }
    expect(currentStep({ state: 'zzz' })).toBe('unknown');
  });

  it('stuck age counts from the owner wait to now', () => {
    const d = data();
    const b = itemsFor(d, '2026-12-01').find((i) => i.id === 'B-OWNER-1');
    expect(stuckAge(b, d)).toBe(560);
    // longest stuck first: the held unit, stuck since its last stamp yesterday 15:00 (fix r1: held stays on today)
    expect(stuckSorted(itemsFor(d, '2026-12-01'), d).map((x) => [x.item.id, x.age])).toEqual([['G-HELD-1', 1580], ['B-OWNER-1', 560]]);
  });

  it('land bands and skyline bins put items at their local hour; a block with no stamp that day has no hour', () => {
    const today = itemsFor(data(), '2026-12-01');
    expect(landBands(today.filter((i) => i.state === 'landed'), OFF)[1][1].map((i) => i.id)).toEqual(['A-LANDED-1']);
    const bins = skyBins(today, { startDate: '2026-12-01', hours: 24, offsetMin: OFF });
    expect(bins.up[10].map((i) => i.id)).toEqual(['A-LANDED-1']);
    expect(bins.up[9].map((i) => i.id)).toEqual(['H-TASK-1']);
    expect(bins.down[12].map((i) => i.id)).toEqual(['E-ODD-1']);
    expect(bins.noTime.map((i) => i.id)).toEqual(['COMP-OPEN-1']);
    expect(dayKey(NOW, OFF)).toBe('2026-12-01');
  });

  it('fix r1 (M5): Week skyline draws a carried block in the no-time box, never again at its old stamp hour', () => {
    const week = itemsFor(data(), 'week');
    const bins = skyBins(week, { startDate: '2026-11-25', hours: 168, offsetMin: OFF });
    const drawn = [...bins.up, ...bins.down].flat().filter((i) => i.id === 'COMP-OPEN-1').map((i) => i.date);
    expect(drawn).toEqual(['2026-11-29']);
    const carried = bins.noTime.find((i) => i.id === 'COMP-OPEN-1');
    expect(carried.date).toBe('2026-12-01');
    expect(carried.since).toBeNull();
    expect(carried.lastStamp.what).toBe('dispatched');
  });

  it('fix r2 (H2, H3): Open unit when the board has that lane row, an id shared with other lanes included; otherwise the reason', () => {
    expect(beltTarget(BELT, 'forge', 'COMP-OPEN-1')).toEqual({ open: true });
    expect(beltTarget(BELT, 'main', 'A-LANDED-1')).toEqual({ open: true });
    expect(beltTarget(BELT, 'hub', 'A-LANDED-1')).toEqual({ open: true });
    expect(beltTarget(BELT, 'main', 'F-STALE-1').why).toMatch(/^not on the Cadence board/);
    expect(beltTarget(BELT, 'ops', 'COMP-OPEN-1').why).toMatch(/only in lane forge/);
    expect(beltTarget({ status: 'error', error: 'belt 404' }, 'forge', 'COMP-OPEN-1').why).toBe('the Cadence board could not be read');
    expect(beltTarget({ status: 'error', error: 'Cadence was not found on the computer where Compose runs.' }, 'forge', 'COMP-OPEN-1').why).toBe('Cadence was not found on the computer where Compose runs.');
  });

  it('fix r1 (L11, L10): the step-state line reads the block field; the fragment sets the first look and day', () => {
    expect(stepStateText({ stepState: 'unknown' })).toBeNull(); // COMP-UNIT-RECORD-PANEL-1: no placeholder line
    expect(stepStateText({ stepState: 'running' })).toBe('step state: running');
    expect(fragmentView('#look=sky&day=2026-11-30')).toEqual({ look: 'sky', day: '2026-11-30' });
    expect(fragmentView('#look=nope&day=today')).toEqual({ day: null });
    expect(fragmentView('#ribbon')).toEqual({});
  });

  it('the saved look is read from ui.liveWork and falls back to flow', () => {
    expect(savedLook({ ui: { liveWork: { look: 'board' } } })).toBe('board');
    expect(savedLook({ ui: { liveWork: { look: 'nope' } } })).toBe('flow');
    expect(savedLook(null)).toBe('flow');
    expect(lookPatch('sky')).toEqual({ ui: { liveWork: { look: 'sky' } } });
  });
});

describe('LiveWork view', () => {
  afterEach(cleanup);
  const ok = { data: INDEX, error: null, loading: false, stale: false };
  const mount = (props = {}) => render(
    <LiveWork source={ok} roadmap={ROADMAP} belt={BELT} roadmapCodes={['COMP-OPEN-1']} now={NOW} reducedMotion settings={null} {...props} />,
  );

  it('N1/N3: three look buttons with Flow pressed; 7 day tabs plus Week, Today selected', () => {
    mount();
    expect(screen.getByTestId('look-btn-flow').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('look-btn-board').getAttribute('aria-pressed')).toBe('false');
    const days = within(screen.getByRole('group', { name: 'Day' })).getAllByRole('button');
    expect(days.map((b) => b.textContent)).toEqual(['Wed 11-25', 'Thu 11-26', 'Fri 11-27', 'Sat 11-28', 'Sun 11-29', 'Mon 11-30', 'Today', 'Week11-25 to 12-01']);
    expect(screen.getByTestId('live-work').dataset.day).toBe('2026-12-01');
  });

  it('N2: switching looks keeps the picked day; N15: each pick is saved', () => {
    const onSaveLook = vi.fn();
    mount({ onSaveLook });
    fireEvent.click(screen.getByTestId('look-day-2026-11-30'));
    fireEvent.click(screen.getByTestId('look-btn-sky'));
    expect(screen.getByTestId('live-work').dataset.look).toBe('sky');
    expect(screen.getByTestId('live-work').dataset.day).toBe('2026-11-30');
    fireEvent.click(screen.getByTestId('look-btn-board'));
    expect(screen.getByTestId('board-col-moving')).toBeTruthy();
    expect(screen.getByTestId('live-work').dataset.day).toBe('2026-11-30');
    expect(onSaveLook.mock.calls.map((c) => c[0])).toEqual(['sky', 'board']);
  });

  it('N15: the saved look from settings is the starting look', () => {
    mount({ settings: { ui: { liveWork: { look: 'board' } } } });
    expect(screen.getByTestId('live-work').dataset.look).toBe('board');
  });

  it('N4: Week in Flow shows 7 day columns', () => {
    mount();
    fireEvent.click(screen.getByTestId('look-day-week'));
    expect(screen.getAllByTestId('flow-week-day')).toHaveLength(7);
    const table = screen.getByTestId('look-foot').querySelector('tbody');
    expect(table.rows).toHaveLength(7);
    expect([...table.rows].slice(0,6).every(row => row.cells[3].textContent === 'Unknown')).toBe(true);
    const dayCounts = [...table.rows].map(row => Number(row.cells[1].textContent));
    expect(dayCounts.reduce((a,b) => a+b,0)).toBe(itemsFor(data(),'week').filter(i => i.stamps.length).length);
  });

  it('N6/N7: a block opens its panel with its record in place, the board link and its roadmap entry; an unlinked block says so', () => {
    const onOpenUnit = vi.fn();
    const onOpenRoadmap = vi.fn();
    mount({ onOpenUnit, onOpenRoadmap });
    fireEvent.click(screen.getByLabelText(/^In review, running \(review\), COMP-OPEN-1, lane forge$/));
    const panel = screen.getByTestId('look-panel');
    expect(within(panel).queryByText('Open unit')).toBeNull();
    expect(within(panel).getByText(/reading the record of COMP-OPEN-1/)).toBeTruthy();
    fireEvent.click(within(panel).getByText('Show on the Cadence board'));
    expect(onOpenUnit).toHaveBeenCalledWith({ id: 'COMP-OPEN-1', lane: 'forge' });
    fireEvent.click(within(panel).getByText('Roadmap entry COMP-OPEN-1'));
    expect(onOpenRoadmap).toHaveBeenCalledWith('COMP-OPEN-1');
    expect(panel.textContent).not.toContain('live step states come later');
    fireEvent.click(screen.getByLabelText(/B-OWNER-1, lane main, unlinked$/));
    expect(screen.getByTestId('look-unlinked').textContent).toBe('unlinked: no roadmap entry for B-OWNER-1');
    expect(screen.getByTestId('look-unlinked-count').textContent).toBe('6 unlinked');
  });

  it('fix r1 (H1): a block named by a roadmap task shows that record; no tracker button when the feature is not a tracker item', () => {
    mount();
    fireEvent.click(screen.getByLabelText(/^Named by a task, running \(author\), H-TASK-1, lane main$/));
    const rec = screen.getByTestId('look-roadmap-record');
    expect(rec.textContent).toContain('roadmap: task FEAT-H of feature FEAT-H · PLANNED · block 2');
    expect(rec.textContent).toContain('docs/ROADMAP.md:10');
    expect(within(rec).queryByText(/Roadmap entry/)).toBeNull();
  });

  it('fix r1 (H1): roadmap lookup unreadable: blocks say not checked, the count says so, Retry reloads the lookup', () => {
    const onRetryRoadmap = vi.fn();
    mount({ roadmap: { status: 'error', error: 'roadmap 500' }, onRetryRoadmap });
    expect(screen.getByTestId('look-unlinked-count').textContent).toBe('0 unlinked');
    expect(screen.getByTestId('look-unknown-count').textContent).toContain('7 not checked');
    fireEvent.click(screen.getByLabelText(/B-OWNER-1, lane main, roadmap not checked$/));
    expect(screen.getByTestId('look-roadmap-unknown')).toBeTruthy();
    expect(screen.getByTestId('look-notice-roadmap').textContent).toBe('The roadmap could not be read. Blocks say "not checked", not "unlinked".Retry');
    fireEvent.click(within(screen.getByTestId('look-notice-roadmap')).getByText('Retry'));
    expect(onRetryRoadmap).toHaveBeenCalledTimes(1);
    cleanup();
    mount({ roadmap: { status: 'error', error: 'This project has no roadmap yet. It starts with its first item.', absent: true }, onRetryRoadmap });
    expect(screen.getByTestId('look-notice-roadmap').textContent).toBe('This project has no roadmap yet. It starts with its first item. Blocks say "not checked", not "unlinked".'); // no Retry: it cannot help
  });

  it('the roadmap lookup says which failure is a roadmap that is not there', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let status = 404;
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: 'This project has no roadmap yet.' }), { status }))));
    const seen = {};
    function Probe() { Object.assign(seen, useRoadmapUnits()); return null; }
    render(<Probe />);
    await waitFor(() => expect([seen.status, seen.absent]).toEqual(['error', true]));
    status = 500;
    await act(async () => { seen.reload(); });
    await waitFor(() => expect([seen.status, seen.absent]).toEqual(['error', false]));
  });

  it('fix r2 (H2, H3): a shared id opens its own lane; an off-board unit gets no board link; a record read failure says so and keeps the index facts', async () => {
    const onOpenUnit = vi.fn();
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: 'unknown unit' }), { status: 404 }))));
    mount({ onOpenUnit });
    fireEvent.click(screen.getByLabelText(/^Landed today, landed, A-LANDED-1/));
    fireEvent.click(screen.getByTestId('look-open-board'));
    expect(onOpenUnit).toHaveBeenCalledWith({ id: 'A-LANDED-1', lane: 'main' });
    onOpenUnit.mockClear();
    fireEvent.click(screen.getByTestId('look-quiet-toggle'));
    fireEvent.click(screen.getByLabelText(/^Old review backlog, running \(review\), F-STALE-1/));
    expect(screen.queryByTestId('look-open-board')).toBeNull();
    expect((await screen.findByTestId('unit-record-error')).textContent).toContain('The record of F-STALE-1 was not found.');
    const rec = screen.getByTestId('look-unit-record');
    expect(rec.textContent).toContain('lane main · lane state review');
    expect(rec.textContent).toContain('author done 2026-10-01 10:00');
    expect(screen.getByTestId('look-unit-folder').textContent).toBe('unit folder: ~/u/F-STALE-1');
    expect(screen.getByTestId('look-panel').textContent).toContain('time: no stamp this day; last stamp author done 2026-10-01 10:00');
    expect(onOpenUnit).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('fix r2 (N33, N34): a declared link shows its entry and says it was declared; an ambiguous id lists its records and is counted apart', () => {
    const index = { ...INDEX, units: INDEX.units.map((u) => (u.id === 'B-OWNER-1' ? { ...u, features: ['COMP-OPEN-1'] } : u)) };
    const roadmap = { ...ROADMAP, records: {}, units: { ...ROADMAP.units,
      'D-FILED-1': { id: 'T-1', level: 'task', via: 'task units', feature: 'F-A', ambiguous: [{ id: 'T-1', level: 'task', feature: 'F-A', source: 'docs/ROADMAP.md:3' }, { id: 'T-2', level: 'task', feature: 'F-B', source: null }] } } };
    mount({ source: { ...ok, data: index }, roadmap });
    expect(screen.getByTestId('look-ambiguous-count').textContent).toBe(' · 1 ambiguous (several roadmap records)');
    fireEvent.click(screen.getByLabelText(/B-OWNER-1, lane main$/));
    expect(screen.getByTestId('look-roadmap-declared').textContent).toBe('declared on the stamp row (feature)');
    expect(screen.getByTestId('look-roadmap-record').textContent).toContain('Roadmap entry COMP-OPEN-1');
    fireEvent.click(screen.getByTestId('look-quiet-toggle'));
    fireEvent.click(screen.getByLabelText(/D-FILED-1, lane ops, roadmap ambiguous$/));
    const amb = screen.getByTestId('look-roadmap-ambiguous').textContent;
    expect(amb).toContain('ambiguous: 2 roadmap records name D-FILED-1');
    expect(amb).toContain('task T-2 of feature F-B');
  });

  it('A02-N5, fix r1 (M6): changing look keeps the panel and drops the tip; changing day closes it; Escape from the toggle closes it', () => {
    mount();
    const block = screen.getByLabelText(/^In review, running \(review\), COMP-OPEN-1, lane forge$/);
    fireEvent.focus(block);
    fireEvent.click(block);
    fireEvent.focus(block);
    fireEvent.click(screen.getByTestId('look-btn-board'));
    expect(screen.getByTestId('look-panel').getAttribute('aria-label')).toBe('Unit COMP-OPEN-1');
    expect(screen.queryByTestId('look-tip')).toBeNull();
    fireEvent.click(screen.getByTestId('look-day-week'));
    expect(screen.queryByTestId('look-panel')).toBeNull();
    fireEvent.click(screen.getAllByLabelText(/^In review, worked, not landed, COMP-OPEN-1, lane forge$/)[0]);
    const toggle = screen.getByTestId('look-btn-flow');
    toggle.focus();
    fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(screen.queryByTestId('look-panel')).toBeNull();
  });

  it('fix r1 (M6): when the opening block is gone, Close returns focus to the pressed look button', () => {
    const { rerender } = mount();
    fireEvent.click(screen.getByTestId('look-quiet-toggle'));
    fireEvent.click(screen.getByLabelText(/^Old review backlog, running \(review\), F-STALE-1/));
    const less = { ...ok, data: { ...INDEX, units: INDEX.units.filter((u) => u.id !== 'F-STALE-1') } };
    rerender(<LiveWork source={less} roadmap={ROADMAP} belt={BELT} roadmapCodes={['COMP-OPEN-1']} now={NOW} reducedMotion settings={null} />);
    fireEvent.click(screen.getByLabelText('Close'));
    expect(document.activeElement).toBe(screen.getByTestId('look-btn-flow'));
  });

  it('fix r1 (M7): a failed refresh keeps the picture and offers Retry; an incomplete index qualifies counts and offers Retry', () => {
    const onRetry = vi.fn();
    mount({ source: { ...ok, error: 'unit index route 500', stale: true }, onRetry });
    expect(screen.getAllByTestId('look-block').length).toBeGreaterThan(0);
    const stale = screen.getByTestId('look-notice-stale');
    expect(stale.textContent).toBe('The live work could not be read. Showing the last good read from 17:20.Retry');
    fireEvent.click(within(stale).getByText('Retry'));
    expect(screen.getByTestId('look-notice-partial').textContent).toBe('Not every lane was read, counts are a lower bound. The work of main could only be read in part. The work of broken was not found.Retry');
    fireEvent.click(within(screen.getByTestId('look-notice-partial')).getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('look-head').textContent).toMatch(/^at least 6 items/);
    cleanup();
    render(<LiveWork source={{ data: { units: [], coverage: { x: { error: 'x: not JSON' } } }, loading: false }} now={NOW} reducedMotion settings={null} onRetry={onRetry} />);
    expect(screen.getByTestId('look-empty-flow').textContent).toBe('Nothing touched on today in the lanes that were read.');
    expect(within(screen.getByTestId('look-notice-partial')).getByText('Retry')).toBeTruthy();
  });

  it('COMP-PLAN-LOOK-DAY-1 fix r1: Board marks unlinked cards with a notched full-colour dot (no fade, no dashed outline, no "unlinked" text) and labels a group of one with its day in the week', () => {
    mount({ settings: { ui: { liveWork: { look: 'board' } } } });
    const card = screen.getByLabelText(/B-OWNER-1, lane main, unlinked$/);
    expect(card.className).not.toContain('border-dashed');
    const dot = card.querySelector('[data-testid="board-dot"]');
    expect(dot.style.opacity).toBe('');
    expect(dot.style.clipPath).toContain('polygon');
    expect(card.textContent).not.toContain('unlinked');
    fireEvent.click(screen.getByTestId('look-day-week'));
    expect(screen.getByTestId('board-col-moving').textContent).toContain('Sun 11-29');
  });

  it('fix r1 (L10): an initial view from the URL fragment opens that look and day', () => {
    mount({ initialView: { look: 'sky', day: 'week' } });
    expect(screen.getByTestId('live-work').dataset.look).toBe('sky');
    expect(screen.getByTestId('live-work').dataset.day).toBe('week');
  });

  it('N13: Enter on a skyline block opens it; Escape closes and returns focus', () => {
    mount({ settings: { ui: { liveWork: { look: 'sky' } } } });
    const block = screen.getByLabelText(/^Landed today, landed/);
    block.focus(); fireEvent.focus(block);
    expect(screen.getByTestId('look-tip').textContent).not.toContain('step state: unknown'); // COMP-UNIT-RECORD-PANEL-1: no placeholder in the tip
    fireEvent.keyDown(block, { key: 'Enter' });
    const panel = screen.getByTestId('look-panel');
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByTestId('look-panel')).toBeNull();
    expect(document.activeElement).toBe(block);
  });

  it('N11: loading, empty and error with retry, in every look', () => {
    for (const look of ['flow', 'sky', 'board']) {
      const settings = { ui: { liveWork: { look } } };
      const onRetry = vi.fn();
      const { unmount } = render(<LiveWork source={{ data: null, loading: true }} settings={settings} reducedMotion />);
      expect(screen.getByTestId(`look-loading-${look}`).textContent).toBe('Loading live work...');
      unmount();
      const e = render(<LiveWork source={{ data: null, loading: false, error: 'unit index route 500' }} settings={settings} onRetry={onRetry} reducedMotion />);
      expect(screen.getByTestId(`look-error-${look}`).textContent).toBe('Could not load live work.Retry');
      fireEvent.click(screen.getByText('Retry'));
      expect(onRetry).toHaveBeenCalledTimes(1);
      e.unmount();
      const m = render(<LiveWork source={{ data: { units: [] }, loading: false }} settings={settings} now={NOW} reducedMotion />);
      expect(screen.getByTestId(`look-empty-${look}`).textContent).toBe('Nothing touched on today.');
      m.unmount();
    }
  });

  it('N14: reduced motion skips the fade; otherwise the stage fades in', async () => {
    mount();
    expect(screen.getByTestId('look-stage').dataset.motion).toBe('reduced');
    cleanup();
    mount({ reducedMotion: false });
    fireEvent.click(screen.getByTestId('look-btn-board'));
    expect(screen.getByTestId('look-stage').dataset.motion).toBe('fade');
    await waitFor(() => expect(screen.getByTestId('look-stage').className).toContain('opacity-100'));
  });

  it('N17/N19: the projects column lists All only while no project model is read (COMP-DAY-PROJECTS-LIST-1); the footnote names the source, the day notes and a lane that failed', () => {
    mount();
    expect(screen.getByTestId('look-projects')).toBeTruthy();
    expect(screen.queryByTestId('look-project-Unassigned')).toBeNull();
    const foot = screen.getByTestId('look-foot').textContent;
    expect(foot).toContain('From the lane stamp files, as of 17:20.');
    expect(foot).toContain('Today: 2 still open with no stamp today but moved this week');
    expect(foot).toContain('The work of main could only be read in part. The work of broken was not found.');
    fireEvent.click(screen.getByTestId('look-day-2026-11-30'));
    expect(screen.getByTestId('look-foot').textContent).toContain('Mon 11-30: running, queued and waits are only known for today');
    fireEvent.click(screen.getByTestId('look-day-week'));
    const week = screen.getByTestId('look-foot').textContent;
    expect(week).toContain('Today: 2 still open with no stamp today but moved this week');
    expect(week).toContain('Wed 11-25 to Mon 11-30: running, queued and waits');
  });

  // COMP-PLAN-LOOK-DAY-1 --------------------------------------------------------------------------------------------------
  it('DAY-1 N8/N9: the quiet open units are one folded group under the looks, counted in the header, never dropped', () => {
    mount();
    expect(screen.getByTestId('look-quiet-count').textContent).toBe(' · open, no stamp today 2');
    const toggle = screen.getByTestId('look-quiet-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain('open, no stamp today (2)');
    expect(toggle.textContent).toContain('running 1, waits on another step 1');
    expect(screen.queryByTestId('look-quiet-blocks')).toBeNull();
    expect(screen.queryByLabelText(/F-STALE-1/)).toBeNull();
    fireEvent.click(toggle);
    expect(within(screen.getByTestId('look-quiet-blocks')).getAllByTestId('look-block')).toHaveLength(2);
    // the columns hold the drawn items only: 6 drawn + 2 quiet = every open or touched unit of today
    expect(within(screen.getByTestId('look-stage')).getAllByTestId('look-block')).toHaveLength(6);
    // on a past day there is no quiet group
    fireEvent.click(screen.getByTestId('look-day-2026-11-30'));
    expect(screen.queryByTestId('look-quiet')).toBeNull();
    expect(screen.queryByTestId('look-quiet-count')).toBeNull();
  });

  it('DAY-1 N3/N10: blocks use the sketch colours and groups; no Cadence-step or lane sub-groups', () => {
    const sketch = { owner: '#f85149', held: '#d29922', running: '#58a6ff', queued: '#79c0ff', waiting: '#8b949e', worked: '#a371f7', unknown: '#6e7681', landed: '#3fb950', stopped: '#db6d28', failed: '#ff7b72', lost: '#ff7b72', unstarted: '#8b949e' };
    expect(Object.fromEntries(Object.entries(LOOK_STATES).map(([k, v]) => [k, v.color]))).toEqual(sketch);
    expect(['author', 'review', 'fix', 'gate'].map(stateOfKind)).toEqual(['running', 'running', 'running', 'running']);
    expect(['filed', 'blocked', 'queued', 'held', 'owner', 'zzz'].map(stateOfKind)).toEqual(['waiting', 'waiting', 'queued', 'held', 'owner', 'unknown']);
    mount();
    const moving = screen.getByTestId('flow-zone-moving').textContent;
    expect(moving).toContain('running');
    expect(moving).not.toMatch(/author|review|fix|gate|filed/);
    expect(screen.getByTestId('flow-zone-stuck').textContent).toContain('held on the owner');
    cleanup();
    mount({ settings: { ui: { liveWork: { look: 'board' } } } });
    expect(screen.getByTestId('look-board').textContent).not.toMatch(/\bmain\b|\bforge\b|\bops\b/);
  });

  it('fix r1 N21 (review MEDIUM 2): the view passes the records dictionary to the join, so a declared roadmap id that exists reads linked', () => {
    const idx = { ...INDEX, units: [...INDEX.units, { id: 'K-DECL-1', lane: 'main', title: 'Declared link', state: 'review', roadmapId: 'R-REAL-1', dispatchedAt: '2026-12-01T10:00:00+08:00' }] };
    const roadmap = { ...ROADMAP, records: { 'R-REAL-1': { id: 'R-REAL-1', level: 'feature', via: 'record', feature: 'R-REAL-1', status: 'PLANNED' } } };
    mount({ source: { data: idx, loading: false }, roadmap });
    const block = screen.getByLabelText(/Declared link, .*K-DECL-1, lane main$/);
    expect(block.dataset.linked).toBe('1');
  });

  it('fix r1 N19 (review MEDIUM 3): single-day Board shows the four landing-time bands; the week keeps day headings', () => {
    mount({ settings: { ui: { liveWork: { look: 'board' } } } });
    const bands = within(screen.getByTestId('board-col-landed')).getAllByTestId('board-land-band');
    expect(bands.map((b) => b.textContent.slice(0, 6))).toEqual(['00-06h', '06-12h', '12-18h', '18-24h']);
    fireEvent.click(screen.getByTestId('look-day-week'));
    expect(within(screen.getByTestId('board-col-landed')).queryAllByTestId('board-land-band')).toHaveLength(0);
  });

  it('DAY-1 N4/N17: no block has a dashed edge; unlinked is full colour with a cut corner, linked is solid and square', () => {
    mount();
    const blocks = within(screen.getByTestId('look-stage')).getAllByTestId('look-block');
    expect(blocks.some((b) => /dashed/.test(b.className))).toBe(false);
    const un = screen.getByLabelText(/B-OWNER-1, lane main, unlinked$/);
    expect(un.style.opacity).toBe('');
    expect(un.style.clipPath).toContain('calc(100% - 3px) 0');
    const linked = screen.getByLabelText(/COMP-OPEN-1, lane forge$/);
    expect(linked.style.opacity).toBe('');
    expect(linked.style.clipPath).toBe('');
    cleanup();
    mount({ settings: { ui: { liveWork: { look: 'sky' } } } });
    const bar = screen.getByLabelText(/^Landed today, landed, A-LANDED-1, lane main, unlinked$/);
    expect(bar.tagName.toLowerCase()).toBe('path');
    expect(bar.getAttribute('stroke-dasharray')).toBeNull();
    expect(bar.getAttribute('fill-opacity')).toBe('1');
    expect(screen.getByTestId('skyline-svg').getAttribute('shape-rendering')).toBe('crispEdges');
  });

  it('DAY-1 N11: lane chips filter the view to one lane and back; the tip names the step and the lane', () => {
    mount();
    expect(screen.getByTestId('look-lane-all').textContent).toBe('All lanes 8');
    fireEvent.click(screen.getByTestId('look-lane-main'));
    const stage = screen.getByTestId('look-stage');
    expect(within(stage).getAllByTestId('look-block').every((b) => /lane main/.test(b.getAttribute('aria-label')))).toBe(true);
    expect(screen.getByTestId('look-quiet-toggle').textContent).toContain('(1)');
    fireEvent.click(screen.getByTestId('look-lane-all'));
    expect(within(screen.getByTestId('look-stage')).getAllByTestId('look-block')).toHaveLength(6);
    const h = screen.getByLabelText(/^Named by a task, running \(author\)/);
    fireEvent.mouseEnter(h);
    expect(screen.getByTestId('look-tip').textContent).toContain('running (author)');
    expect(screen.getByTestId('look-tip').textContent).toContain('main');
  });
});

describe('Inspecting a unit across Day views', () => {
  afterEach(cleanup);
  it('keeps one exact mark through hour, list, board and refreshed readings', () => {
    const view = (units) => <LiveWork source={{data:{ ...INDEX, units }}} now={NOW} reducedMotion initialView={{look:'sky'}} />;
    const { rerender } = render(view(INDEX.units));
    const select = screen.getByLabelText('Inspect an hour');
    const hour = [...select.options].find(o => o.textContent.includes('10:00–11:00'));
    fireEvent.change(select, {target:{value:hour.value}});
    const row = within(screen.getByTestId('work-names')).getByText('Landed today').closest('button');
    fireEvent.click(row);
    const key = row.dataset.key;
    expect(screen.getByTestId('look-panel').dataset.key).toBe(key);
    fireEvent.click(screen.getByTestId('look-names'));
    fireEvent.change(screen.getByLabelText('Find live work'), { target: { value: 'A-LANDED' } });
    expect(within(screen.getByTestId('work-names')).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('look-btn-board'));
    const mark = screen.getAllByTestId('look-block').find(e => e.dataset.key === key);
    expect(mark.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(mark);
    rerender(view(INDEX.units.map(u => u.id === 'A-LANDED-1' ? {...u, title:'Updated evidence'} : u)));
    expect(screen.getByTestId('look-panel').textContent).toContain('Updated evidence');
    rerender(view(INDEX.units.filter(u => u.id !== 'A-LANDED-1')));
    expect(screen.getByTestId('look-panel').textContent).toContain('no longer in the current reading');
    expect(screen.queryByText('Updated evidence')).toBeNull();
    fireEvent.click(screen.getByLabelText('Close'));
    expect(screen.queryByTestId('look-panel')).toBeNull();
  });
});

it('restores the Fleet live view on Back without carrying its filters to another room', () => {
  const search = '?view=ops&liveDay=week&liveLook=sky&liveLane=web&liveList=1';
  expect(initialViewFrom(search,'')).toEqual({day:'week',look:'sky',lane:'web',names:true});
  expect(buildUrl({view:'ops',unit:'A'},search)).toContain('liveDay=week');
  expect(buildUrl({view:'stratum'},search)).not.toContain('live');
});
