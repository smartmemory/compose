// COMP-PLAN-LOOK-1: the Live work view. Join rules first (lookData.js, lookParts.js), then the view (toggle, days, links,
// keyboard, states, saved look).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import {
  buildLookData, itemsFor, zoneCounts, currentStep, savedLook, lookPatch, stuckAge, dayKey,
} from '../../src/components/cockpit/ops/lookData.js';
import { landBands, skyBins, stuckSorted } from '../../src/components/cockpit/ops/looks/lookParts.js';
import { LiveWork } from '../../src/components/cockpit/ops/LiveWorkView.jsx';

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
    { id: 'F-STALE-1', lane: 'main', title: 'Old review backlog', state: 'review', waiting: 'review', authorDoneAt: '2026-10-01T10:00:00+08:00' },
  ],
  coverage: { main: {}, broken: { error: 'broken: stamp file not found' } },
};
const data = () => buildLookData(INDEX, { roadmapCodes: ['COMP-OPEN-1'], now: NOW, offsetMin: OFF });

describe('lookData join', () => {
  it('builds 7 days ending today, today labelled Today', () => {
    const d = data();
    expect(d.days.map((x) => x.date)).toEqual(['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01']);
    expect(d.days[6].label).toBe('Today');
    expect(d.days[5].label).toBe('Mon 11-30');
  });

  it('one item per unit per touched day; open units are on today; old and never-touched units are not drawn', () => {
    const d = data();
    const today = itemsFor(d, '2026-12-01').map((i) => `${i.id}:${i.state}`).sort();
    expect(today).toEqual(['A-LANDED-1:landed', 'B-OWNER-1:owner', 'COMP-OPEN-1:review', 'E-ODD-1:unknown']);
    expect(itemsFor(d, '2026-11-30').map((i) => `${i.id}:${i.state}`)).toEqual(['A-LANDED-1:worked']);
    expect(itemsFor(d, '2026-11-29').map((i) => `${i.id}:${i.state}`)).toEqual(['COMP-OPEN-1:worked']);
    expect(itemsFor(d, 'week')).toHaveLength(6);
    // an open unit whose last stamp is before the window is backlog, not live work: not drawn
    expect(itemsFor(d, 'week').some((i) => i.id === 'F-STALE-1')).toBe(false);
  });

  it('zones and counts follow the states', () => {
    expect(zoneCounts(itemsFor(data(), '2026-12-01'))).toEqual({ stuck: 1, moving: 2, landed: 1 });
  });

  it('every item carries the step-state seam as unknown and a link flag; unlinked is counted, not dropped', () => {
    const d = data();
    const all = itemsFor(d, 'week');
    expect(all.every((i) => i.stepState === 'unknown')).toBe(true);
    expect(all.filter((i) => i.linked).map((i) => i.id)).toEqual(['COMP-OPEN-1', 'COMP-OPEN-1']);
    expect(d.unlinked).toBe(4);
  });

  it('names a lane that failed to read; a null index stays null (loading, not empty)', () => {
    expect(data().warnings).toEqual(['broken: broken: stamp file not found']);
    expect(buildLookData(null)).toBeNull();
  });

  it('current step reads waits before the lane state; an unknown lane state is unknown', () => {
    expect(currentStep({ state: 'author', waiting: 'owner' })).toBe('owner');
    expect(currentStep({ state: 'author', waiting: 'review' })).toBe('review');
    expect(currentStep({ state: 'queue' })).toBe('queued');
    expect(currentStep({ state: 'zzz' })).toBe('unknown');
  });

  it('stuck age counts from the owner wait to now', () => {
    const d = data();
    const b = itemsFor(d, '2026-12-01').find((i) => i.id === 'B-OWNER-1');
    expect(stuckAge(b, d)).toBe(560);
    expect(stuckSorted(itemsFor(d, '2026-12-01'), d)[0].age).toBe(560);
  });

  it('land bands and skyline bins put items at their local hour', () => {
    const today = itemsFor(data(), '2026-12-01');
    expect(landBands(today.filter((i) => i.state === 'landed'), OFF)[1][1].map((i) => i.id)).toEqual(['A-LANDED-1']);
    const bins = skyBins(today, { startDate: '2026-12-01', hours: 24, offsetMin: OFF });
    expect(bins.up[10].map((i) => i.id)).toEqual(['A-LANDED-1']);
    expect(bins.down[12].map((i) => i.id)).toEqual(['E-ODD-1']);
    expect(bins.noTime.map((i) => i.id)).toEqual(['COMP-OPEN-1']); // its last stamp is before today
    expect(dayKey(NOW, OFF)).toBe('2026-12-01');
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
    <LiveWork source={ok} roadmapCodes={['COMP-OPEN-1']} now={NOW} reducedMotion settings={null} {...props} />,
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
  });

  it('N6/N7: a block opens its panel with Open unit and its roadmap entry; an unlinked block says so', () => {
    const onOpenUnit = vi.fn();
    const onOpenRoadmap = vi.fn();
    mount({ onOpenUnit, onOpenRoadmap });
    fireEvent.click(screen.getByLabelText(/^In review, review, COMP-OPEN-1$/));
    const panel = screen.getByTestId('look-panel');
    fireEvent.click(within(panel).getByText('Open unit'));
    expect(onOpenUnit).toHaveBeenCalledWith({ id: 'COMP-OPEN-1', lane: 'forge' });
    fireEvent.click(within(panel).getByText('Roadmap entry COMP-OPEN-1'));
    expect(onOpenRoadmap).toHaveBeenCalledWith('COMP-OPEN-1');
    expect(within(panel).getByText('step state: unknown (live step states come later)')).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/B-OWNER-1, unlinked$/));
    expect(screen.getByTestId('look-unlinked').textContent).toBe('unlinked: no roadmap entry for B-OWNER-1');
    expect(screen.getByTestId('look-unlinked-count').textContent).toBe('3 unlinked');
  });

  it('N13: Enter on a skyline block opens it; Escape closes and returns focus', () => {
    mount({ settings: { ui: { liveWork: { look: 'sky' } } } });
    const block = screen.getByLabelText(/^Landed today, landed/);
    block.focus(); fireEvent.focus(block);
    expect(screen.getByTestId('look-tip').textContent).toContain('step state: unknown');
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
      expect(screen.getByTestId(`look-error-${look}`).textContent).toContain('Could not load live work: unit index route 500');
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

  it('N17/N19: the projects column is reserved; the footnote names the source and a lane that failed', () => {
    mount();
    expect(screen.getByTestId('look-projects-slot').textContent).toContain('project focus comes next');
    expect(screen.getByTestId('look-foot').textContent).toContain('From the lane stamp files, as of 17:20.');
    expect(screen.getByTestId('look-foot').textContent).toContain('Not read: broken: broken: stamp file not found');
  });
});
