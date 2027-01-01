import React from 'react';
import { afterEach, it, expect } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { catalog, dependencyPlan } from '../../src/components/roadmap/reader/model.js';
import { PlanCalendar } from '../../src/components/roadmap/reader/PlanningFactors.jsx';
import { Scenario } from '../../src/components/roadmap/reader/ChangesForm.jsx';
import { Target, Paths } from '../../src/components/roadmap/reader/Paths.jsx';
import { describe } from '../../src/components/roadmap/reader/historyModel.js';
afterEach(cleanup);
function example() {
  const item = (code, remainingMinutes, deps = []) => ({
    id: 'app:' + code,
    project: 'app',
    product: 'suite',
    title: code,
    code,
    status: 'PLANNED',
    priority: 'P1',
    depends_on: deps,
    planningFactors: {
      version: 1,
      remainingMinutes,
      people: ['Jules'],
      files: ['src/app.js'],
      start: '2027-02-03',
      end: '2027-02-04',
    },
  });
  const row = item('END', 30, ['app:A', 'app:B']);
  const features = [row, item('A', 100), item('B', 25, ['app:C']), item('C', 5)];
  return { row, index: catalog(features), data: { features, workspace: 'demo', writableProjects: ['app'] } };
}
it('compares effort while keeping recorded factors intact, validates dates and resets a local draft', () => {
  const props = example();
  render(<Scenario {...props} />);
  const field = (name) => screen.getByLabelText(name);
  const change = (name, value) => fireEvent.change(field(name), { target: { value } });
  const submit = screen.getByRole('button', { name: 'Preview change' });
  fireEvent.click(screen.getByText(/Planning factors ·/));
  change('Remaining work (min)', '45');
  change('Reason for change', 'Compare');
  expect(submit.disabled).toBe(false);
  expect(screen.getByText('145 min on the longest remaining path')).toBeTruthy();
  expect(props.row.planningFactors.remainingMinutes).toBe(30);
  change('Target date', '2027-02-02');
  expect(screen.getByRole('alert').textContent).toMatch(/precedes/);
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Reset scenario' }));
  expect(field('Remaining work (min)').value).toBe('30');
  expect(field('Target date').value).toBe('2027-02-04');
  expect(submit.disabled).toBe(true);
  expect(describe(props.row, ['planningFactors'])).toContain('30');
  // A prerequisite that closes a circle cannot be previewed, and the page names the circle.
  cleanup();
  render(<Scenario {...props} row={props.index.byId.get('app:C')} />);
  change('Find a prerequisite', 'END');
  fireEvent.click(screen.getByRole('button', { name: /END/ }));
  change('Reason for change', 'Circle');
  expect(screen.getByRole('button', { name: 'Preview change' }).disabled).toBe(true);
  expect(screen.getByText(/C waits for END, END waits for B, B waits for C\./)).toBeTruthy();
});
it('uses the same rows for time and step highlights and does not infer times', () => {
  const { row, index } = example();
  let patch;
  const draw = (measure) => {
    const ctx = {
      route: { measure, rows: 'yes' },
      index,
      target: row,
      graph: dependencyPlan(index, row.id),
      go: (value) => {
        patch = value;
      },
    };
    return (
      <>
        <Target {...ctx} />
        <Paths {...ctx} />
      </>
    );
  };
  const view = render(draw(''));
  const isLongest = (id) => screen.getByText(id).closest('button').textContent.includes('Longest');
  expect(isLongest('app:C')).toBe(true);
  expect(isLongest('app:A')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Remaining effort' }));
  expect(patch.measure).toBe('effort');
  view.rerender(draw(patch.measure));
  expect(screen.getByText('130 min')).toBeTruthy();
  expect(isLongest('app:C')).toBe(false);
  expect(isLongest('app:A')).toBe(true);
  delete row.planningFactors.remainingMinutes;
  view.rerender(draw('effort'));
  expect(screen.getByRole('button', { name: 'Remaining effort' }).disabled).toBe(true);
  expect(screen.queryByText('130 min')).toBeNull();
});
it('calendar includes both boundaries, indicates missing windows and opens a shared record', () => {
  const { data } = example();
  delete data.features[3].planningFactors.end;
  let id;
  render(
    <PlanCalendar
      rows={data.features}
      focus={(v) => {
        id = v;
      }}
    />,
  );
  fireEvent.click(screen.getByText(/Planning calendar · 3 windows · 1 incomplete/));
  const input = screen.getByLabelText('Show overlaps on');
  fireEvent.click(screen.getByRole('button', { name: '2027-02-04 · 3 items' }));
  expect(input.value).toBe('2027-02-04');
  fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
  expect(input.value).toBe('2027-02-11');
  fireEvent.change(input, { target: { value: '2027-02-04' } });
  expect(screen.getAllByText(/Shared · Person · jules/)).toHaveLength(3);
  fireEvent.click(screen.getByText('app:A · A'));
  expect(id).toBe('app:A');
  fireEvent.change(input, { target: { value: '2027-02-05' } });
  expect(screen.getByText('0 in scope')).toBeTruthy();
});

it('lists every unknown and opens its exact project record from the path', () => {
  const { row, index } = example();
  for (const item of index.byId.values()) delete item.planningFactors;
  let patch;
  const draw = (route) => (
    <Paths
      {...{
        index,
        route,
        target: row,
        graph: dependencyPlan(index, row.id),
        go: (value) => {
          patch = value;
        },
      }}
    />
  );
  const view = render(draw({ rows: 'yes' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review 4 missing or unverified estimates' }));
  view.rerender(draw({ rows: 'yes', ...patch }));
  const region = screen.getByRole('region', { name: 'Unverified effort' });
  const choices = region.querySelectorAll('button');
  expect(choices.length).toBe(4);
  fireEvent.click(choices[3]);
  expect(patch).toMatchObject({ project: 'app', tab: 'work', mode: 'plan', watch: 'app:C', item: 'app:C' });
});
