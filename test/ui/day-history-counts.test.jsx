// The same lane record can appear on several days. A short ID can belong to several lanes.
import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LiveWork } from '../../src/components/cockpit/ops/LiveWorkView.jsx';

const stamp = day => new Date(2026, 11, day, 11).toISOString();
const projects = { status: 'ok', order: ['Alpha', 'Beta'], laneIndex: {
  a: { project: 'Alpha', modules: ['Core'] }, b: { project: 'Beta', modules: ['Core'] },
} };
const records = [
  { lane: 'a', id: 'TEST-A', state: 'landed', dispatchedAt: stamp(27), reviewDoneAt: stamp(28), landedAt: stamp(30) },
  { lane: 'a', id: 'TEST-B', state: 'retired', dispatchedAt: stamp(29) },
  { lane: 'a', id: 'TEST-C', state: 'author', dispatchedAt: stamp(31) },
  { lane: 'b', id: 'TEST-A', state: 'landed', landedAt: stamp(30) },
];

function show({ units = records, coverage, narrow = false } = {}) {
  const source = { data: { units, coverage, asOf: stamp(31) } };
  render(<LiveWork source={source} projects={projects} roadmap={{ status: 'ok', units: {} }}
    initialView={{ day: 'week' }} now={Date.parse(stamp(31))} reducedMotion narrow={narrow} />);
}

const get = id => screen.getByTestId(id);
const pick = id => fireEvent.click(get(id));
const text = id => get(id).textContent.replace(/\s+/g, ' ').trim();
const header = () => text('look-head');
const marks = () => within(get('look-stage')).getAllByTestId('look-block').map(el => el.dataset.key).sort();
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

it('keeps repeated daily activity while counting distinct lane records and current work separately', () => {
  show();
  expect(header()).toContain('6 daily rows · 4 distinct units · 2 landed this week');
  expect(header()).toContain('Today · stuck 0 · moving 1');
  const keys = ['a:TEST-A:2026-12-27', 'a:TEST-A:2026-12-28', 'a:TEST-A:2026-12-30',
    'a:TEST-B:2026-12-29', 'a:TEST-C:2026-12-31', 'b:TEST-A:2026-12-30'];
  expect(marks()).toEqual(keys);
  const columns = screen.getAllByTestId('flow-week-day');
  expect(columns[2].textContent).toContain('worked 1');
  expect(columns[2].textContent).not.toMatch(/moving|stuck/i);
  expect(columns[6].textContent).toContain('moving 1');
  pick('look-btn-board');
  expect(marks()).toEqual(keys);
  expect(text('board-col-moving')).toMatch(/activity.*4/i);
  expect(text('board-col-stuck')).toMatch(/stuck today.*0/i);
  pick('look-btn-sky');
  expect(marks()).toEqual(keys);
  expect(text('skyline-stuck')).toMatch(/stuck today/i);
});

it('keeps both same-code landings separate through project and lane selection', () => {
  show();
  fireEvent.focus(get('look-project-Alpha'));
  expect(text('look-project-tip')).toContain('5 daily rows');
  expect(text('look-project-tip')).not.toContain('open 4');
  pick('look-project-Alpha');
  expect(header()).toContain('5 daily rows · 3 distinct units · 1 landed this week');
  expect(marks()).toHaveLength(5);
  pick('look-project-all');
  pick('look-lane-b');
  expect(header()).toContain('1 daily row · 1 distinct unit · 1 landed this week');
  expect(marks()).toEqual(['b:TEST-A:2026-12-30']);
  expect(get('look-project-Beta').dataset.count).toBe('1');
});

it('keeps the project name on same-name module tips for Week and earlier days', () => {
  show();
  fireEvent.focus(get('look-project-Alpha/Core'));
  expect(text('look-project-tip')).toContain('Alpha / Core · this week · 5 daily rows · 1 landed');
  pick('look-day-2026-12-30');
  fireEvent.focus(get('look-project-Beta/Core'));
  expect(text('look-project-tip')).toContain('Beta / Core · Wed 12-30 · 1 daily row · 1 landed');
});

it('shows historical activity without inventing a past queue state and restores Today', () => {
  show();
  pick('look-day-2026-12-29');
  expect(header()).toContain('1 daily row · 0 landed that day');
  expect(header()).toMatch(/queue state unknown/i);
  expect(header()).not.toMatch(/moving|stuck/i);
  expect(text('flow-zone-stuck')).toMatch(/unknown/i);
  expect(text('flow-zone-moving')).toMatch(/worked/i);
  fireEvent.focus(get('look-project-Alpha'));
  expect(text('look-project-tip')).not.toMatch(/open/i);
  pick('look-btn-board');
  expect(text('board-col-stuck')).toMatch(/unknown/i);
  expect(text('board-col-moving')).not.toMatch(/moving/i);
  pick('look-btn-sky');
  expect(text('skyline-stuck')).toMatch(/unknown/i);
  pick('look-day-2026-12-30');
  expect(header()).toContain('2 daily rows · 2 landed that day');
  pick('look-day-2026-12-31');
  expect(header()).toMatch(/^1 items? · stuck 0 · moving 1 · landed 0/);
});

it('includes folded quiet work in row totals and keeps partial coverage visible on a narrow panel', () => {
  show({ narrow: true, coverage: { offline: { error: 'offline' } }, units: [
    ...records,
    { lane: 'a', id: 'TEST-D', state: 'held', readyAt: stamp(12) },
    { lane: 'b', id: 'TEST-E', state: 'held', readyAt: stamp(30) },
  ] });
  expect(header()).toContain('Partial · 9 daily rows · 6 distinct units · 2 landed this week');
  expect(header()).toContain('Today · stuck 1 · moving 1');
  expect(text('look-quiet-count')).toContain('open, no stamp today 1');
  expect(marks()).toHaveLength(8);
  pick('look-quiet-toggle');
  expect(within(get('look-quiet-blocks')).getAllByTestId('look-block')).toHaveLength(1);
  pick('look-names');
  expect(within(get('work-names')).getAllByRole('button')).toHaveLength(9);
  fireEvent.change(get('look-projects-select'), { target: { value: 'Beta' } });
  expect(header()).toContain('Partial · 3 daily rows · 2 distinct units · 1 landed this week');
  expect(header()).toContain('Today · stuck 1 · moving 0');
});

it('does not count a later deployment as another landing or as current movement', () => {
  show({ units: [{ ...records[0], deployedAt: stamp(31) }] });
  expect(header()).toContain('4 daily rows · 1 distinct unit · 1 landed this week');
  expect(header()).toContain('Today · stuck 0 · moving 0');
  expect(marks()).toHaveLength(4);
  expect(screen.getAllByTestId('flow-week-day')[6].textContent).toContain('worked 1');
});
