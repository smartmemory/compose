import React, { useState } from 'react';
import { expect, it, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import { ParallelPaths } from '../../src/components/roadmap/reader/ParallelPaths.jsx';
import { catalog } from '../../src/components/roadmap/reader/model.js';
import { parallelAddress } from '../../src/components/roadmap/reader/navigation.js';

const row = (id, depends_on = [], parent = 'one', status = 'PLANNED') => ({
  id,
  depends_on,
  title: 'Build ' + id,
  parent,
  status,
});
const index = catalog([
  row('base', [], 'two'),
  row('a', ['base']),
  row('b', ['base']),
  row('short'),
  row('ship', ['a', 'b', 'short']),
  row('missing', ['unknown']),
  row('held', [], 'one', 'BLOCKED'),
]);
const data = {
  blocks: [
    { id: 'one', title: 'App' },
    { id: 'two', title: 'Foundation' },
  ],
};
function View() {
  const [route, set] = useState(parallelAddress('', 'one'));
  return <ParallelPaths {...{ index, data, route }} go={(changes) => set((old) => ({ ...old, ...changes }))} />;
}
afterEach(cleanup);
const button = (name) => screen.getByRole('button', { name });
it('keeps off-group inputs, differentiates parallel inputs and inspects independently of a target', () => {
  render(<View />);
  expect(screen.getByText('3 remaining steps')).toBeTruthy();
  expect(screen.getByText('1 outside scope')).toBeTruthy();
  expect(screen.getByText('Tied critical paths')).toBeTruthy();
  fireEvent.click(button('Critical only'));
  expect(screen.queryByRole('button', { name: /short ·/ })).toBeNull();
  fireEvent.click(button('Rows'));
  expect(button(/base Critical/)).toBeTruthy();
  fireEvent.click(button('Diagram'));
  fireEvent.click(button(/base · Build/));
  expect(screen.getByText('3 remaining steps')).toBeTruthy();
  fireEvent.click(button('Set as target'));
  expect(screen.getByText('1 remaining step')).toBeTruthy();
  fireEvent.click(button('Longest in scope'));
  expect(screen.getByText('3 remaining steps')).toBeTruthy();
});
it('lets a user investigate blocked and unknown records without presenting either as ready', () => {
  render(<View />);
  fireEvent.click(button(/Needs review/));
  fireEvent.click(button(/missing Build missing/));
  expect(screen.getByText(/Path unknown/)).toBeTruthy();
  expect(screen.queryByText(/remaining step/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Find path target'), { target: { value: 'held' } });
  fireEvent.click(button(/held Build held/));
  expect(screen.getByText('Blocked path')).toBeTruthy();
  expect(within(screen.getByLabelText('Selected step')).getByText('Blocked')).toBeTruthy();
});

it('shows independent starts including outside inputs but excludes blocked and uncertain picks', () => {
  const route = {
    ...parallelAddress('', '', '', 'picked'),
    picks: JSON.stringify(['a', 'short', 'held', 'missing', 'gone']),
  };
  function Draft() {
    const [view, set] = useState(route);
    return <ParallelPaths {...{ index, data }} route={view} go={(changes) => set((old) => ({ ...old, ...changes }))} />;
  }
  render(<Draft />);
  expect(screen.getByText('1 no longer open or available in this scope')).toBeTruthy();
  expect(button(/Blocked 1/)).toBeTruthy();
  expect(button(/Needs review 1/)).toBeTruthy();
  fireEvent.click(button('Parallel starts · 2'));
  expect(button('base Build base Outside selection')).toBeTruthy();
  expect(button('short Build short')).toBeTruthy();
  fireEvent.click(button('Close'));
  fireEvent.click(button('Critical only'));
  expect(screen.queryByRole('button', { name: /short ·/ })).toBeNull();
  expect(button(/base · Build base/)).toBeTruthy();
});

it('keeps a full backlog navigable without rendering every card or dropping later rows', () => {
  const items = Array.from({ length: 270 }, (_, n) => row('repo:' + String(n).padStart(3, '0')));
  const route = parallelAddress('', '', '', 'backlog');
  render(<ParallelPaths data={data} index={catalog(items)} route={route} />);
  expect(button('Parallel starts · 270')).toBeTruthy();
  expect(screen.getByText(/Large path shown as rows/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /repo:040/ })).toBeNull();
  fireEvent.click(button('Show more in stage 1'));
  expect(button(/repo:040/)).toBeTruthy();
});

it('separates one named path from the rest of the stage counts without losing either', () => {
  render(<View />);
  const search = screen.getByLabelText('Find path target');
  fireEvent.change(search, { target: { value: 'Build ship' } });
  expect(screen.getByText('Matches · 1 item')).toBeTruthy();
  fireEvent.click(button(/ship Build ship/));
  expect(screen.queryByLabelText('Browse open work by stage')).toBeNull();
  const target = screen.getByRole('heading', { name: 'Build ship' });
  expect(target).toBeTruthy();
  fireEvent.click(button('Browse all stages'));
  expect(screen.getByLabelText('Browse open work by stage')).toBeTruthy();
  fireEvent.click(button(/Needs review 1/));
  expect(button(/missing Build missing/)).toBeTruthy();
  fireEvent.click(button('Hide all stages'));
  expect(screen.queryByLabelText('Browse open work by stage')).toBeNull();
  expect(screen.queryByRole('button', { name: /missing Build missing/ })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Build ship' })).toBe(target);
});

it('uses the wave release holds when showing which of the first inputs are independent', () => {
  const held = { ...row('wait'), planningFactors: { version: 1, release: 'hold' } };
  const rows = [held, row('free'), row('merge', ['wait', 'free'])];
  const route = { ...parallelAddress('', '', '', 'picked'), picks: JSON.stringify(['merge']) };
  function Picked() {
    const [view, set] = useState(route);
    return <ParallelPaths data={data} index={catalog(rows)} route={view} go={changes => set(old => ({ ...old, ...changes }))} />;
  }
  render(<Picked />);
  expect(screen.queryByRole('button', { name: /Parallel starts/ })).toBeNull();
  expect(button(/wait · Build wait · On release hold/)).toBeTruthy();
  expect(button(/merge · Build merge · Waits for wait, which is on release hold/)).toBeTruthy();
  fireEvent.click(button('First step · 1'));
  expect(button('free Build free Outside selection')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'wait Build wait Outside selection' })).toBeNull();
  fireEvent.click(button('Rows'));
  expect(screen.getByText('On release hold')).toBeTruthy();
  expect(screen.getByText('Waits for wait, which is on release hold')).toBeTruthy();
});

it('does not suggest a first step if all first inputs have release holds', () => {
  const held = { ...row('wait'), planningFactors: { version: 1, release: 'hold' } };
  const route = { ...parallelAddress('', '', '', 'picked'), picks: JSON.stringify(['wait']) };
  render(<ParallelPaths data={data} index={catalog([held])} route={route} />);
  expect(screen.queryByRole('button', { name: /Parallel starts|First step/ })).toBeNull();
  expect(screen.getByText('1 on or behind a release hold')).toBeTruthy();
});
